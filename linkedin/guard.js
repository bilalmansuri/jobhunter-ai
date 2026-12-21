// Stop rules shared by the LinkedIn scripts.
// An HTTP 403 / 429, a security check (captcha, checkpoint) or a LinkedIn warning about limits or unusual activity stops
// LinkedIn for the rest of the day: the reason is written to data/linkedin-stop.json and every LinkedIn script refuses
// to start again until tomorrow. Nothing here tries to get past such a page; you look at it yourself.
// (If a stop was a false alarm, delete data/linkedin-stop.json.)
const { dataFile, readJson, writeJson } = require('../lib/config');

const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const stopFile = () => dataFile('linkedin-stop.json');

// The stop record of today, or null.
function stoppedToday() {
  const s = readJson(stopFile(), null);
  return s && s.date === localDate() ? s : null;
}

function stopForToday(reason, url = '') {
  writeJson(stopFile(), { date: localDate(), at: new Date().toISOString(), reason, url: String(url || '').slice(0, 200) });
}

// Refuse to start when LinkedIn was stopped earlier today. Call at the top of every LinkedIn runner.
function refuseIfStopped() {
  const s = stoppedToday();
  if (!s) return;
  console.log(`LinkedIn was stopped earlier today (${s.at}): ${s.reason}\nNothing is opened again today. If that stop was a false alarm, delete ${stopFile()}.`);
  process.exit(2);
}

// Wording LinkedIn uses for limits, restrictions and checks. Searched only in dialogs, alerts and toasts, because a job
// description can contain words like "unusual activity".
const WARNING = /unusual activity|temporarily (restricted|limited|blocked)|restricted (your|this) account|account (has been |is )?restricted|reached (the|your|today['’]s) (daily |weekly |monthly )?(application |easy apply |job application )?limit|easy apply limit|too many requests|(applying|going) too fast|quick security check|complete (this|a|the) security check|verify (that )?you['’]?re (a )?human|not a robot/i;
// The same idea, specific enough to be searched in the whole page.
const WARNING_PAGE = /easy apply limit|reached (the|your|today['’]s) (daily |weekly )?(easy apply |application )?limit|we['’]ve restricted your account|your account (has been |is )(temporarily )?restricted|let['’]s do a quick security check/i;

// Is something on this page a reason to stop? Returns null, or { reason, day } where day = true means "stop LinkedIn
// for today" and day = false means "stop this run" (for example: you are signed out).
async function problemOn(page, resp) {
  const status = resp && typeof resp.status === 'function' ? resp.status() : 0;
  if (status === 403) return { reason: 'HTTP 403 from LinkedIn', day: true };
  if (status === 429) return { reason: 'HTTP 429 (too many requests) from LinkedIn', day: true };
  const url = page.url();
  if (/\/checkpoint\/|\/challenge|captcha/i.test(url)) return { reason: 'LinkedIn shows a security check', day: true };
  if (/linkedin\.com\/(login|authwall|uas\/|signup)/i.test(url)) return { reason: "LinkedIn asks you to sign in. Sign in yourself in the tool's Chrome window, then run again", day: false };
  const seen = await page.evaluate(() => {
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const boxes = [...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [role="alert"], .artdeco-toast-item')].filter(vis).map((e) => e.innerText || '').join(' \n ');
    const frames = [...document.querySelectorAll('iframe')].filter((f) => vis(f) && f.getBoundingClientRect().height > 40).map((f) => f.src || '').join(' ');
    return {
      boxes: boxes.replace(/\s+/g, ' ').slice(0, 20000),
      page: (document.body ? document.body.innerText : '').replace(/\s+/g, ' ').slice(0, 60000),
      captcha: /arkoselabs|funcaptcha|recaptcha\/api2\/anchor|hcaptcha|challenges\.cloudflare/i.test(frames),
    };
  }).catch(() => null);
  if (!seen) return null;
  if (seen.captcha) return { reason: 'a captcha is on the LinkedIn page (left for you, never solved by the tool)', day: true };
  const m = seen.boxes.match(WARNING) || seen.page.match(WARNING_PAGE);
  if (m) return { reason: `LinkedIn warning on the page: "${m[0]}"`, day: true };
  return null;
}

// problemOn + record it. Returns the reason text (the caller stops), or '' when all is well.
async function checkPage(page, resp) {
  const p = await problemOn(page, resp);
  if (!p) return '';
  if (p.day) stopForToday(p.reason, page.url());
  return p.day ? `${p.reason}. LinkedIn is stopped for today.` : p.reason;
}

module.exports = { stoppedToday, stopForToday, refuseIfStopped, problemOn, checkPage, localDate };
