// Read-only on the site: open the given Naukri job ids (the latest log row of each) and read the page's own state:
// the Applied badge, the Apply button, and whether a recruiter questionnaire is open. The result is stored in the log
// row as `verified`; a row whose page shows the Applied badge becomes APPLIED. Stops at the first HTTP 403.
// Usage: node naukri/badge-check.js <job id> [<job id> ...]
const { dataFile, readJson, writeJson } = require('../lib/config');
const { attach, sleep, pause } = require('../lib/browser');

async function main() {
  const ids = process.argv.slice(2).map(String);
  if (!ids.length) { console.log('usage: node naukri/badge-check.js <job id> [<job id> ...]'); process.exit(1); }
  const LOG = dataFile('naukri-log.json');
  const log = readJson(LOG, []);
  const latest = new Map();
  for (const l of log) latest.set(String(l.id), l);
  const { browser, ctx } = await attach();
  try {
    let page = ctx.pages().find((p) => /naukri\.com/.test(p.url()) && !/mnjuser\/profile/.test(p.url()));
    if (!page) page = await ctx.newPage();
    await page.bringToFront();
    for (const id of ids) {
      const j = latest.get(id);
      if (!j || !j.url) { console.log(`${id}: not in data/naukri-log.json`); continue; }
      const resp = await page.goto(j.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      const code = resp ? resp.status() : 0;
      if (code === 403) { console.log(`${id}: HTTP 403 - stopping`); break; }
      if (/nlogin/.test(page.url())) { console.log(`${id}: Naukri shows its sign-in page - stopping (sign in yourself, then run again)`); break; }
      await pause(3500, 5000);
      const s = await page.evaluate(() => ({
        badge: (document.querySelector('#already-applied, .already-applied')?.innerText || '').trim(),
        applyBtn: (document.querySelector('#apply-button')?.innerText || '').trim(),
        external: !!document.querySelector('#company-site-button'),
        drawer: !!document.querySelector('[class*="chatbot_Drawer"]'),
      }));
      const was = String(j.status || '');
      if (/applied/i.test(s.badge)) j.status = 'APPLIED';
      j.verified = { badge: s.badge, applyBtn: s.applyBtn, at: new Date().toISOString() };
      console.log(`${id} http=${code} | ${String(j.title || '').slice(0, 44)} | ${String(j.company || '').slice(0, 22)} | was="${was.slice(0, 40)}" now="${String(j.status).slice(0, 40)}" | badge="${s.badge}" apply="${s.applyBtn}" external=${s.external} questionnaire=${s.drawer}`);
      await sleep(2500);
    }
  } finally {
    writeJson(LOG, log);
    await browser.close().catch(() => {});
  }
}

if (require.main === module) main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
