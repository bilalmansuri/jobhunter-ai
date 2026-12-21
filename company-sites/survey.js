// Company-site applications, step 1 (read-only): where do "Apply on company site" jobs lead, and what kind of form is
// waiting there? Nothing is typed, clicked or submitted.
//
// Usage: node company-sites/survey.js [--probe] [--max N] [--new] [--site=Naukri|LinkedIn]
//   sources: every job in data/naukri-log.json with status EXTERNAL_SITE and an `extUrl`, plus the OK rows of
//            data/sites-extra.json (written by linkedin/collect-external.js).
//   without --probe: classify by the address only (no page is opened, no network).
//   with --probe:    also open each destination in its own tab (the company's public page; Naukri and LinkedIn pages are
//                    never opened here), read which form is there (fields, file upload, password box, captcha, embedded
//                    ATS), and close the tab.
//   --new            with --probe: only links no earlier probe has looked at
// Result: data/sites-survey.json + a table and counts on the console.
const fs = require('fs');
const { dataFile, readJson, writeJson } = require('../lib/config');

// Known application systems, by address, and whether they need an account to apply.
const ATS = [
  ['Greenhouse', /greenhouse\.io|grnh\.se/, 'no login'],
  ['Lever', /lever\.co\b/, 'no login'],
  ['Ashby', /ashbyhq\.com/, 'no login'],
  ['Workable', /workable\.com/, 'no login'],
  ['SmartRecruiters', /smartrecruiters\.com/, 'no login'],
  ['Recruitee', /recruitee\.com/, 'no login'],
  ['Teamtailor', /teamtailor\.com/, 'no login'],
  ['BambooHR', /bamboohr\.com/, 'no login'],
  ['Zoho Recruit', /zohorecruit\.(com|in|eu)|zoho\.(com|in)\/recruit/, 'no login'],
  ['Freshteam', /freshteam\.com/, 'no login'],
  ['Keka', /keka\.com/, 'no login'],
  ['Google Form', /docs\.google\.com\/forms|forms\.gle/, 'no login'],
  ['Darwinbox', /darwinbox\.(in|com)/, 'login'],
  ['Workday', /myworkdayjobs\.com|workday\.com/, 'login'],
  ['Taleo', /taleo\.net/, 'login'],
  ['iCIMS', /icims\.com/, 'login'],
  ['SuccessFactors', /successfactors\.(com|eu)|sapsf\.(com|eu)/, 'login'],
  ['Oracle Cloud', /oraclecloud\.com/, 'login'],
  ['PeopleStrong', /peoplestrong\.com/, 'login'],
  ['JobDiva', /jobdiva\.com/, 'unknown'],
  ['Ceipal', /ceipal\.com/, 'unknown'],
  ['Eightfold', /eightfold\.ai/, 'unknown'],
  ['Phenom', /phenompeople|phenom\.com/, 'unknown'],
  ['Jobvite', /jobvite\.com/, 'unknown'],
  ['Turbohire', /turbohire\.co\b/, 'unknown'],
  ['Naukri-hosted', /naukri\.com/, 'unknown'],
  ['LinkedIn', /linkedin\.com/, 'unknown'],
];
const byAddress = (u) => {
  if (!u) return { ats: '(no link captured)', login: 'unknown' };
  if (/^mailto:/i.test(u)) return { ats: 'Email', login: 'no login' };
  const hit = ATS.find(([, re]) => re.test(u));
  return hit ? { ats: hit[0], login: hit[2] } : { ats: 'Company site (own)', login: 'unknown' };
};
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\d?\./, ''); } catch (e) { return ''; } };

// Runs in the page: what kind of form is this? (reads only)
const signature = () => {
  const vis = (e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
  const q = (s) => [...document.querySelectorAll(s)].filter(vis).length;
  const frames = [...document.querySelectorAll('iframe')].map((f) => f.src || '').filter(Boolean);
  const scripts = [...document.querySelectorAll('script[src]')].map((s) => s.src);
  const all = frames.concat(scripts).join(' ');
  const txt = (document.body ? document.body.innerText : '').replace(/\s+/g, ' ');
  const btns = [...document.querySelectorAll('a, button, input[type="submit"]')].filter(vis).map((b) => (b.innerText || b.value || '').replace(/\s+/g, ' ').trim()).filter((t) => /^(apply|apply now|apply for this job|submit|submit application|login|log in|sign in|register|sign up|easy apply|i'm interested|upload resume)/i.test(t)).slice(0, 8);
  return {
    finalUrl: location.href, title: document.title.slice(0, 90),
    text: q('input[type="text"], input[type="email"], input[type="tel"], input:not([type])'), textarea: q('textarea'), select: q('select'),
    file: document.querySelectorAll('input[type="file"]').length, password: q('input[type="password"]'),
    captcha: /recaptcha|hcaptcha|turnstile|arkoselabs|funcaptcha/i.test(all) ? (all.match(/recaptcha|hcaptcha|turnstile|arkoselabs|funcaptcha/i) || [''])[0].toLowerCase() : '',
    embed: (all.match(/greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|zohorecruit|freshteam|keka\.com|darwinbox|myworkdayjobs|bamboohr/i) || [''])[0].toLowerCase(),
    loginWords: /sign in to apply|log ?in to apply|create (an )?account|already (a member|registered|have an account)|register to apply/i.test(txt),
    gone: /job (is )?(no longer|not) (available|active|accepting)|position (has been|is) (filled|closed)|page not found|404|no longer accepting/i.test(txt.slice(0, 3000)),
    buttons: [...new Set(btns)], chars: txt.length,
  };
};

module.exports = { ATS, byAddress, hostOf };

if (require.main === module) (async () => {
  const arg = (n, d) => { const i = process.argv.indexOf(n); return i > -1 && Number.isFinite(Number(process.argv[i + 1])) ? Number(process.argv[i + 1]) : d; };
  const PROBE = process.argv.includes('--probe');
  const MAX = arg('--max', 40);
  const SITE = (process.argv.find((a) => a.startsWith('--site=')) || '').slice(7).toLowerCase();
  const NAUKRI_LOG = dataFile('naukri-log.json');
  const EXTRA = dataFile('sites-extra.json');
  const OUT = dataFile('sites-survey.json');

  const log = readJson(NAUKRI_LOG, []);
  const rows = [];
  const seen = new Set();
  for (const l of log) {
    if (l.status !== 'EXTERNAL_SITE' || !l.extUrl) continue;
    const u = String(l.extUrl).replace(/\\\//g, '/');
    if (seen.has(u)) continue; seen.add(u);
    rows.push({ site: 'Naukri', company: l.company, title: l.title, jobUrl: l.url, url: u });
  }
  for (const x of readJson(EXTRA, [])) { if (x.status === 'OK' && x.url && !seen.has(x.url)) { seen.add(x.url); rows.push(x); } }
  if (!rows.length && !fs.existsSync(NAUKRI_LOG) && !fs.existsSync(EXTRA)) {
    console.log('No sources yet: run the Naukri apply script (it logs company-site jobs) or node linkedin/collect-external.js first.');
    return;
  }
  const noLink = log.filter((l) => l.status === 'EXTERNAL_SITE' && !l.extUrl).length;
  for (const r of rows) Object.assign(r, { host: hostOf(r.url) }, byAddress(r.url));
  // keep what earlier probes found for rows that are not probed again this time
  const prev = readJson(OUT, []);
  for (const r of rows) { const p = prev.find((x) => x.url === r.url); if (p && p.probe) Object.assign(r, { probe: p.probe, finalHost: p.finalHost, form: p.form, ats: p.ats, login: p.login }); }

  if (PROBE) {
    const { attach, sleep, rand } = require('../lib/browser');
    const { browser, ctx } = await attach();
    let n = 0;
    for (const r of rows) {
      if (n >= MAX) break;
      if (!/^https?:/i.test(r.url)) continue;
      if (/(^|\.)(linkedin|naukri)\.com$/i.test(r.host || '')) continue; // job-board pages are not probed here
      if (process.argv.includes('--new') && r.probe) continue;
      if (SITE && (r.site || '').toLowerCase() !== SITE) continue;
      n++;
      const tab = await ctx.newPage();
      try {
        const resp = await tab.goto(r.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
        if (resp && resp.status() === 403) {
          r.form = 'HTTP 403: the site refused the visit (left alone)';
        } else {
          await sleep(6500);
          const sig = await tab.evaluate(signature);
          const re = byAddress(sig.finalUrl);
          const emb = sig.embed ? byAddress('https://' + sig.embed) : null;
          r.probe = sig;
          r.finalHost = hostOf(sig.finalUrl);
          if (re.ats !== 'Company site (own)') { r.ats = re.ats; r.login = re.login; } else if (emb && emb.ats !== 'Company site (own)') { r.ats = emb.ats + ' (embedded)'; r.login = emb.login; }
          // what the page itself shows
          r.form = sig.gone ? 'job closed / page missing' : sig.password ? 'login box on the page' : (sig.file || sig.text >= 3) ? `form on the page (${sig.text} text, ${sig.textarea} long, ${sig.select} list, ${sig.file} file)` : sig.buttons.length ? `job page, button: ${sig.buttons[0]}` : 'no form seen';
          if (r.login === 'unknown') r.login = sig.password || sig.loginWords ? 'login' : (sig.file || sig.text >= 3) ? 'no login' : 'unknown';
        }
      } catch (e) {
        r.form = 'did not load: ' + e.message.split('\n')[0].slice(0, 70);
      }
      await tab.close().catch(() => {});
      console.log(`${String(n).padStart(2)}. ${(r.ats || '').padEnd(26)} ${(r.login || '').padEnd(9)} ${(r.finalHost || r.host).slice(0, 34).padEnd(34)} ${(r.probe && r.probe.captcha ? 'captcha:' + r.probe.captcha : '').padEnd(18)} ${r.form || ''}`);
      await sleep(rand(2500, 5000));
    }
    await browser.close();
  }

  writeJson(OUT, rows);
  const count = (key) => { const m = new Map(); for (const r of rows) m.set(r[key], (m.get(r[key]) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]); };
  console.log(`\nexternal jobs with a captured link: ${rows.length} | external jobs logged without a link: ${noLink}`);
  console.log('\nBY SITE TYPE');
  for (const [k, v] of count('ats')) console.log(`  ${String(v).padStart(3)}  ${k}`);
  console.log('\nBY LOGIN NEED');
  for (const [k, v] of count('login')) console.log(`  ${String(v).padStart(3)}  ${k}`);
  if (!PROBE) { console.log('\nLINKS'); for (const r of rows) console.log(`  ${String(r.ats).padEnd(22)} ${String(r.company || '').slice(0, 24).padEnd(24)} ${r.url.slice(0, 110)}`); }
  console.log(`\nSaved: ${OUT}`);
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
