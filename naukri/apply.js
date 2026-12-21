// Apply on Naukri to the jobs in data/naukri-shortlist.json, answering the recruiter's screening questions ONLY from
// profile.json (through lib/answers.js). A question with no answer there leaves the job unapplied and records the
// question in data/naukri-log.json (see "npm run pending"). Nothing is guessed.
// Stops the run at the first HTTP 403, at a sign-in page and at a captcha (the tool never solves one).
// A job counts as applied only when its page shows Naukri's own "Applied" badge after a reload.
// Usage: node naukri/apply.js [--max-apply=N] [--max-open=M] [--only=<job id>]
const { settings, dataFile, readJson, writeJson, loadProfile } = require('../lib/config');
const { attach, sleep, rand, pause } = require('../lib/browser');
const { decide, setCompany, setProfile, offStackJd } = require('../lib/answers');

// --name=value or --name value
function argValue(name, def) {
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3).trim();
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1].trim() : def;
}
const numArg = (name, def) => { const v = argValue(name, ''); const n = Number(v); return v !== '' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : def; };

// A closing status: the job is not opened again unless it is flagged retry:true (see naukri/reopen.js).
const FINAL = /^(APPLIED|ALREADY_APPLIED|EXTERNAL_SITE|EXPIRED|NO_APPLY_BUTTON|SKIPPED|NOT_FIT)/;

// The recruiter questionnaire drawer: the last question, its options and the state of the input.
async function readChat(page) {
  return page.evaluate(() => {
    const root = document.querySelector('[class*="chatbot_Drawer"]');
    if (!root) return null;
    const vis = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
    // a blank bubble is the "typing" placeholder; the greeting is not a question
    const raw = [...root.querySelectorAll('.botMsg')].map((b) => b.innerText.trim().replace(/\s+/g, ' '));
    const typing = raw.some((t) => !t);
    const bots = raw.filter((t) => t && !/thank you for showing interest/i.test(t));
    const done = raw.some((t) => /thank you for (your )?(response|responses|applying|answers)|successfully applied|application (is|has been) (sent|submitted)/i.test(t));
    const labels = [...root.querySelectorAll('.ssrc__label, .mcc__label, [class*="chipItem"], .chatbot_Chip, [class*="chip"] label')].filter(vis).map((l) => l.innerText.trim()).filter(Boolean);
    const ta = root.querySelector('div.textArea[contenteditable="true"]');
    const send = root.querySelector('.sendMsg');
    const err = [...root.querySelectorAll('[class*="error"], [class*="Error"], .validation')].filter(vis).map((e) => e.innerText.trim()).filter(Boolean)[0] || '';
    const dobBox = root.querySelector('.dob__container');
    return { dob: !!(dobBox && vis(dobBox)), typing, done, count: bots.length, last: bots[bots.length - 1] || '', labels: [...new Set(labels)], textOpen: !!(ta && vis(ta)), sendDisabled: send ? /disabled/.test(send.parentElement?.className + ' ' + send.className) : null, err };
  });
}

// Success is only what the page itself states: the Applied badge, or the confirmation page's own wording.
// A saveApply URL alone proves nothing (closing an unanswered questionnaire also lands there).
const isApplied = (page) => page.evaluate(() => /applied/i.test(document.querySelector('#already-applied, .already-applied')?.innerText || '') || /you have successfully applied|successfully applied to/i.test(document.body.innerText.slice(0, 6000))).catch(() => false);
const badgeAfterReload = async (page, url) => {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await sleep(4500);
  return page.evaluate(() => /applied/i.test(document.querySelector('#already-applied, .already-applied')?.innerText || ''));
};

// "Just now" / "Today" = 0, "3 days ago" = 3, "2 weeks ago" = 14, anything else = 30
function recencyRank(p) {
  const s = (p || '').toLowerCase();
  if (/just now|few hours|today/.test(s)) return 0;
  const d = s.match(/(\d+)\s*day/); if (d) return Number(d[1]);
  const w = s.match(/(\d+)\+?\s*week/); if (w) return Number(w[1]) * 7 + (s.includes('+') ? 5 : 0);
  return 30;
}

const fromLogRow = (l) => ({ id: String(l.id), title: l.title, company: l.company, exp: l.exp || '', loc: l.loc || '', posted: l.posted || '', href: l.url, score: 0 });

// The jobs to open, in order: reopened ones first, then best score, newer postings breaking ties.
function pickJobs(shortlist, log, only) {
  const all = shortlist.map((c) => ({ ...c, id: String(c.id) }));
  const latest = new Map();
  for (const l of log) latest.set(String(l.id), l);
  if (only) {
    const last = latest.get(only);
    if (last && /^(APPLIED|ALREADY_APPLIED)/.test(last.status || '')) return { list: [], note: `${only}: already applied (${last.status}); not opened again` };
    const c = all.find((x) => x.id === only) || (last && last.url ? fromLogRow(last) : null);
    return c ? { list: [c] } : { list: [], note: `${only}: not in data/naukri-shortlist.json or data/naukri-log.json` };
  }
  // A job flagged retry:true is reopened even when today's search no longer lists it: take it from its log row.
  for (const l of log) if (l.retry && l.url && !all.some((c) => c.id === String(l.id))) all.push(fromLogRow(l));
  // A job is final once it has a closing status. A row flagged retry:true (you have since answered the question that
  // stopped it) opens it again until a later attempt is logged for the same id.
  const final = new Set(); const reopened = new Set();
  for (const l of log) {
    const id = String(l.id);
    if (l.retry) { final.delete(id); reopened.add(id); continue; }
    if (FINAL.test(l.status || '') || (l.status === 'UNANSWERED' && l.round === 2)) final.add(id);
    reopened.delete(id);
  }
  const list = all.filter((c) => !final.has(c.id)).sort((a, b) => (reopened.has(b.id) - reopened.has(a.id)) || ((b.score || 0) - (a.score || 0)) || (recencyRank(a.posted) - recencyRank(b.posted)));
  return { list };
}

async function main() {
  const profile = loadProfile();
  setProfile(profile);
  const MAX_APPLY = numArg('max-apply', settings.limits.naukriApply);
  const MAX_OPEN = numArg('max-open', settings.limits.naukriOpen);
  const ONLY = String(argValue('only', '') || '');
  const LOG = dataFile('naukri-log.json');
  const shortlist = readJson(dataFile('naukri-shortlist.json'), null);
  if (!shortlist && !ONLY) { console.log('No data/naukri-shortlist.json yet. Run "npm run naukri:search" and "npm run naukri:filter" first.'); return; }
  const log = readJson(LOG, []);
  const { list, note } = pickJobs(shortlist || [], log, ONLY);
  if (note) console.log(note);
  console.log(`candidates to try: ${list.length} | caps: apply ${MAX_APPLY}, open ${MAX_OPEN}`);
  if (!list.length) return;

  const { browser, ctx } = await attach();
  let applied = 0, opened = 0, stop = '';
  try {
    let page = ctx.pages().find((p) => /naukri\.com/.test(p.url()) && !/mnjuser\/profile/.test(p.url()));
    if (!page) page = await ctx.newPage();
    await page.bringToFront();
    // any refused (403) request the site makes while applying stops the run
    const bad = [];
    page.on('response', (r) => { const req = r.request(); if (req.method() !== 'GET' && /naukri\.com/.test(r.url()) && r.status() === 403) bad.push(new URL(r.url()).pathname.slice(0, 80)); });

    let onResp = null;
    for (const c of list) {
      if (applied >= MAX_APPLY) { stop = 'apply cap reached'; break; }
      if (opened >= MAX_OPEN) { stop = 'open cap reached'; break; }
      opened++;
      const entry = { id: c.id, title: c.title, company: c.company, exp: c.exp, loc: c.loc, posted: c.posted, url: c.href, at: new Date().toISOString(), round: 2, qa: [] };
      setCompany(c.company, c.title);
      // The job page loads its details from /jobapi/v4/job/<id>; for an "Apply on company site" job that answer holds
      // the company's own link (applyRedirectUrl). It is only read here (no extra request, no click) and kept in the log.
      let extUrl = '';
      if (onResp) page.off('response', onResp);
      onResp = async (r) => {
        try {
          if (!r.url().includes(`/jobapi/v4/job/${c.id}`)) return;
          const walk = (o) => { if (!o || typeof o !== 'object') return; for (const [k, v] of Object.entries(o)) { if (k === 'applyRedirectUrl' && typeof v === 'string' && v) extUrl = v; else walk(v); } };
          walk(JSON.parse(await r.text()));
        } catch (e) { /* not JSON, or the page had moved on */ }
      };
      page.on('response', onResp);
      try {
        const resp = await page.goto(c.href, { waitUntil: 'domcontentloaded', timeout: 45000 });
        if (resp && resp.status() === 403) {
          entry.status = 'BLOCKED_403';
        } else {
          await pause(2500, 4500);
          await page.mouse.move(rand(300, 900), rand(200, 500), { steps: rand(8, 18) });
          await page.mouse.wheel(0, rand(250, 600));
          await pause(900, 1800);
          const state = await page.evaluate(() => {
            const big = (f) => { const r = f.getBoundingClientRect(); return r.width > 100 && r.height > 100; };
            return {
              already: !!document.querySelector('#already-applied, .already-applied'),
              apply: (document.querySelector('#apply-button')?.innerText || '').trim(),
              external: !!document.querySelector('#company-site-button') || [...document.querySelectorAll('button, a')].some((b) => /apply on company site/i.test(b.innerText || '')),
              gone: /job (has )?expired|no longer (available|accepting)/i.test(document.body.innerText.slice(0, 4000)),
              login: /nlogin/.test(location.href),
              captcha: [...document.querySelectorAll('iframe[src*="recaptcha/api2/bframe"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare"]')].some(big) || /verify you are (a )?human|are you a robot/i.test(document.body.innerText.slice(0, 3000)),
              // job highlights + description only (the page body also lists other, similar jobs)
              jd: (document.querySelector('[class*="job-desc"]')?.innerText || '').slice(0, 6000),
            };
          });
          const off = offStackJd(state.jd);
          if (state.login) { entry.status = 'LOGIN_REQUIRED'; stop = 'signed out of Naukri: sign in yourself in the Chrome window, then run again'; }
          else if (state.captcha) { entry.status = 'CAPTCHA'; stop = 'a captcha is showing: the tool never solves one; deal with it yourself in Chrome'; }
          else if (state.already) entry.status = 'ALREADY_APPLIED';
          else if (state.gone) entry.status = 'EXPIRED';
          else if (off) { entry.status = 'NOT_FIT'; entry.blocker = { question: '(job description)', options: [], why: `the description asks for ${off}` }; }
          else if (state.external) { entry.status = 'EXTERNAL_SITE'; entry.extUrl = extUrl; }
          else if (!state.apply) entry.status = 'NO_APPLY_BUTTON';
          else {
            await page.mouse.wheel(0, -2000);
            await pause(500, 1000);
            const btn = page.locator('#apply-button').first();
            const bb = await btn.boundingBox();
            if (bb) await page.mouse.move(bb.x + bb.width / 2 + rand(-8, 8), bb.y + bb.height / 2 + rand(-4, 4), { steps: rand(10, 20) });
            await pause(300, 700);
            await btn.click();
            entry.status = 'UNKNOWN';
            let lastCount = 0;
            for (let step = 0; step < 16; step++) {
              let chat = null;
              for (let i = 0; i < 12; i++) { // wait for success or the next question
                await sleep(900);
                if (bad.length) break;
                if (await isApplied(page)) { entry.status = 'APPLIED'; break; }
                const c1 = await readChat(page);
                if (c1 && c1.done) { entry.status = 'SUBMITTED'; break; }
                // a real question = non-empty, new, not being typed, and unchanged across two reads
                if (c1 && !c1.typing && c1.count > lastCount && c1.last && (c1.textOpen || c1.labels.length || c1.dob)) {
                  await sleep(1300);
                  const c2 = await readChat(page);
                  if (c2 && !c2.typing && c2.last === c1.last && c2.count === c1.count) { chat = c2; break; }
                }
                chat = null;
              }
              if (bad.length) { entry.status = 'BLOCKED_403'; break; }
              if (entry.status === 'APPLIED' || entry.status === 'SUBMITTED') break;
              if (!chat) { entry.status = entry.qa.length ? 'NO_CONFIRMATION' : 'UNKNOWN'; break; }
              lastCount = chat.count;
              const q = chat.last;
              // a lone "Skip this question" chip is not an answer option: such a question is answered as free text
              chat.labels = chat.labels.filter((l) => !/^skip( this)?( question)?$/i.test(l.trim()));
              const d = decide(q, chat.labels);
              if (!d || d.abandon || (chat.labels.length && !d.pick && !d.text)) {
                entry.status = 'UNANSWERED';
                entry.blocker = { question: q, options: chat.labels, why: d && d.abandon ? d.abandon : 'no confirmed answer for this question' };
                break;
              }
              if (chat.dob && d.dob) { // three number boxes: DD / MM / YYYY
                const box = '[class*="chatbot_Drawer"] .dob__container';
                for (const [sel, val] of [['.dob__input.day', d.dob[0]], ['.dob__input.month', d.dob[1]], ['.dob__input.year', d.dob[2]]]) {
                  const inp = page.locator(`${box} ${sel}`).first();
                  await inp.click();
                  await page.keyboard.type(String(val), { delay: rand(70, 120) });
                  await pause(200, 400);
                }
                entry.qa.push({ q, a: d.dob.join('/') });
              } else if (chat.dob) {
                entry.status = 'UNANSWERED';
                entry.blocker = { question: q, options: [], why: 'date widget shown for a question with no confirmed date' };
                break;
              } else if (chat.labels.length && d.pick) {
                await page.locator('[class*="chatbot_Drawer"] .ssrc__label, [class*="chatbot_Drawer"] .mcc__label, [class*="chatbot_Drawer"] [class*="chipItem"], [class*="chatbot_Drawer"] .chatbot_Chip').filter({ hasText: d.pick }).first().click();
                entry.qa.push({ q, a: d.pick });
              } else if (chat.textOpen && d.text) {
                const ta = page.locator('[class*="chatbot_Drawer"] div.textArea[contenteditable="true"]').first();
                await ta.click();
                await page.keyboard.type(d.text, { delay: rand(60, 110) });
                entry.qa.push({ q, a: d.text });
              } else {
                entry.status = 'UNANSWERED';
                entry.blocker = { question: q, options: chat.labels, why: 'answer type does not fit the input shown' };
                break;
              }
              await pause(600, 1200);
              // A one-option chip (a consent "Yes") can send itself and leave no Save button. If Save cannot be pressed,
              // go on only when the chat has moved to the next question.
              try {
                await page.locator('[class*="chatbot_Drawer"] .sendMsg').first().click({ timeout: 8000 });
              } catch (e) {
                await pause(1500, 2500);
                const moved = await readChat(page);
                if (!moved || moved.count === lastCount) throw e;
              }
              await pause(1800, 3000);
              const after = await readChat(page);
              if (after && after.err && after.count === lastCount) { // rejected input (e.g. a number was required)
                if (d.alt) {
                  const ta = page.locator('[class*="chatbot_Drawer"] div.textArea[contenteditable="true"]').first();
                  await ta.click(); await page.keyboard.press('Control+A'); await page.keyboard.type(d.alt, { delay: 70 });
                  await page.locator('[class*="chatbot_Drawer"] .sendMsg').first().click();
                  await pause(1800, 2800);
                } else {
                  entry.status = 'UNANSWERED';
                  entry.blocker = { question: q, options: chat.labels, why: `the form rejected "${d.text}": ${after.err}${d.noteIfRejected ? ' (' + d.noteIfRejected + ')' : ''}` };
                  break;
                }
              }
            }
            // The questionnaire's close icon leaves without applying, so it is never pressed: an unanswered job is simply
            // left behind. Anything that looks submitted is confirmed by reopening the job page and reading the Applied
            // badge. UNKNOWN is included: a one-click apply often shows nothing recognisable, yet the badge is there.
            if (['APPLIED', 'SUBMITTED', 'NO_CONFIRMATION', 'UNKNOWN'].includes(entry.status)) {
              const was = entry.status;
              await sleep(2500);
              entry.status = (await badgeAfterReload(page, c.href)) ? 'APPLIED' : (was === 'UNKNOWN' ? 'UNKNOWN' : 'NOT_CONFIRMED');
            }
            if (entry.status === 'APPLIED') applied++;
          }
        }
        if (entry.status === 'BLOCKED_403') stop = 'Naukri refused a request (HTTP 403): stopped for today';
      } catch (e) {
        entry.status = 'ERROR: ' + e.message.split('\n')[0].slice(0, 110);
        // An error right after the last answer can mean the page moved on because the application went through.
        // Read the badge before going on, so the job is counted (and the cap respected).
        const badge = await badgeAfterReload(page, c.href).catch(() => false);
        if (badge) { entry.errorBeforeBadge = entry.status; entry.status = 'APPLIED'; applied++; }
      }
      log.push(entry);
      writeJson(LOG, log);
      const extra = entry.status === 'UNANSWERED' ? ` | blocked on: ${entry.blocker.question.slice(0, 80)}${entry.blocker.options.length ? ' [' + entry.blocker.options.slice(0, 5).join(' / ') + ']' : ''}` : entry.qa.length ? ` | answered ${entry.qa.length}` : '';
      console.log(`${String(opened).padStart(2)}. ${entry.status.padEnd(15)} ${String(c.title || '').slice(0, 44)} | ${String(c.company || '').slice(0, 24)} | ${c.exp || ''}${extra}`);
      if (stop) break;
      await pause(8000, 16000);
    }
  } finally {
    console.log(`\nopened ${opened} | applied ${applied} | stopped: ${stop || 'list finished'}`);
    console.log('Questions it could not answer: "npm run pending" lists them with a hint for profile.json.');
    await browser.close().catch(() => {});
  }
}

module.exports = { pickJobs, recencyRank };

if (require.main === module) main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
