// Read-only: collect job listings from Naukri search pages into data/naukri-candidates.json.
// It opens no job page and applies to nothing. The searches come from profile.json -> search.naukri:
//   [{ "keywords": "node js developer", "location": "bangalore", "pages": 2 }, { "keywords": "nestjs", "remote": true }]
// Stops at the first HTTP 403 from the site.
// Usage: node naukri/search.js
const { dataFile, writeJson, loadProfile } = require('../lib/config');
const { attach, sleep, pause } = require('../lib/browser');

const DEFAULT_PAGES = 2;
const slugify = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// Naukri's own URL shape: /<keywords>-jobs-in-<location> for a city, /<keywords>-jobs plus wfhType=2 for remote jobs.
function buildQueries(profile) {
  const list = (profile.search && profile.search.naukri) || [];
  const total = Number((profile.work || {}).totalExperienceYears);
  const experience = Number.isFinite(total) && total >= 0 ? Math.floor(total) : null;
  return list.filter((q) => q && String(q.keywords || '').trim()).map((q) => {
    const remote = !!q.remote;
    const loc = remote ? '' : String(q.location || '').trim().toLowerCase();
    return {
      slug: `${slugify(q.keywords)}-jobs${loc ? '-in-' + slugify(loc) : ''}`,
      k: String(q.keywords).trim(),
      l: loc,
      remote,
      pages: Number(q.pages) > 0 ? Math.floor(Number(q.pages)) : DEFAULT_PAGES,
      experience,
    };
  });
}

function searchUrl(q, page) {
  const base = `https://www.naukri.com/${q.slug}${page > 1 ? '-' + page : ''}`;
  const p = new URLSearchParams({ k: q.k });
  if (q.experience !== null && q.experience !== undefined) p.set('experience', String(q.experience));
  p.set('jobAge', '7'); // posted in the last 7 days
  if (q.l) p.set('l', q.l);
  if (q.remote) p.set('wfhType', '2');
  return `${base}?${p.toString()}`;
}

const label = (q) => `${q.k}${q.remote ? ' [remote]' : q.l ? ' [' + q.l + ']' : ''}`;

async function main() {
  const profile = loadProfile({ allowExample: true });
  if (profile._example) console.log('NOTE: profile.json is missing or still the example; searching with the example values.');
  const queries = buildQueries(profile);
  if (!queries.length) { console.log('No Naukri searches in profile.json (search.naukri is empty).'); return; }

  const { browser, ctx } = await attach();
  const all = new Map();
  let stop = '';
  try {
    let page = ctx.pages().find((p) => /naukri\.com\/.*jobs/.test(p.url()));
    if (!page) page = await ctx.newPage();
    await page.bringToFront();
    for (const q of queries) {
      for (let n = 1; n <= q.pages; n++) {
        const u = searchUrl(q, n);
        try {
          const resp = await page.goto(u, { waitUntil: 'domcontentloaded', timeout: 45000 });
          if (resp && resp.status() === 403) { stop = `HTTP 403 on ${u}: Naukri refused the request. Stopped; try again another day.`; break; }
          await page.waitForSelector('.srp-jobtuple-wrapper, .cust-job-tuple, [class*="noResult"], [class*="no-result"]', { timeout: 20000 }).catch(() => {});
          await pause(1800, 3200);
          for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 1100); await sleep(350); }
          const rows = await page.evaluate(() => {
            const t = (el, sel) => (el.querySelector(sel)?.innerText || '').trim().replace(/\s+/g, ' ');
            return [...document.querySelectorAll('.srp-jobtuple-wrapper, .cust-job-tuple')].map((c) => {
              const a = c.querySelector('a.title');
              return a ? {
                id: c.getAttribute('data-job-id') || (a.href.match(/-(\d{9,})(\?|$)/) || [])[1] || a.href,
                title: a.innerText.trim(), href: a.href.split('?')[0],
                company: t(c, '.comp-name'), exp: t(c, '.exp-wrap, .expwdth'), loc: t(c, '.loc-wrap, .locWdth'),
                sal: t(c, '.sal-wrap, .sal'), tags: [...c.querySelectorAll('.tags-gt li, .tag-li')].map((x) => x.innerText.trim()).join(', '),
                posted: t(c, '.job-post-day'), desc: t(c, '.job-desc').slice(0, 160),
              } : null;
            }).filter(Boolean);
          });
          let fresh = 0;
          for (const r of rows) { if (!all.has(r.id)) { all.set(r.id, { ...r, q: q.k + (q.remote ? ' (remote)' : q.l ? ' ' + q.l : '') }); fresh++; } }
          console.log(`${label(q)} p${n}: ${rows.length} rows, ${fresh} new`);
          if (!rows.length) break;
        } catch (e) {
          console.log('page failed:', u, e.message.split('\n')[0]);
        }
        await pause(2500, 4500);
      }
      if (stop) break;
    }
  } finally {
    const list = [...all.values()];
    if (list.length || !stop) writeJson(dataFile('naukri-candidates.json'), list);
    console.log('TOTAL unique:', list.length, '-> data/naukri-candidates.json');
    if (stop) console.log('STOPPED:', stop);
    await browser.close().catch(() => {});
  }
}

module.exports = { buildQueries, searchUrl, slugify };

if (require.main === module) main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
