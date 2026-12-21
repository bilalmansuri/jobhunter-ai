// Read-only: list the Gmail threads that match a search, in your own signed-in Gmail tab. It opens no mail, so
// nothing is marked as read, and changes nothing. Rows that look like a sign-in / verification code are never shown
// or saved (their subject and snippet are replaced by "[hidden: looks like a sign-in code]").
// Usage: node gmail/list.js ["<gmail search>"] [maxPages=2] [outName=list]
//   Without a search (or with "") it lists recent job mail with the default search below.
// Writes data/mail/<outName>.json (read by gmail/thread.js) and prints one line per thread plus a sender count.
// The mailbox is https://mail.google.com/mail/u/<GMAIL_ACCOUNT_INDEX>/ (0 = the first account signed in to Chrome).
const { settings, dataFile, writeJson } = require('../lib/config');
const { attach, sleep } = require('../lib/browser');

const DEFAULT_QUERY = 'newer_than:14d -category:promotions -category:social '
  + '{interview application applied recruiter hiring opportunity opening position resume shortlisted assessment ctc} '
  + '-from:(jobalerts-noreply@linkedin.com OR jobs-noreply@linkedin.com OR newsletters-noreply@linkedin.com OR naukrialerts@naukri.com)';

const HIDDEN = '[hidden: looks like a sign-in code]';
// one-time codes, sign-in checks, password resets: never printed or stored
const CODE_WORDS = /\b(otp|one[- ]?time (pass ?(word|code)|code|pin)|verification code|security code|sign[- ]?in code|log[- ]?in code|access code|passcode|2-step|two[- ]step|2fa|verify your (e-?mail|account|identity|sign[- ]?in|login|device|new device)|confirm your (e-?mail|sign[- ]?in|login|account)|password reset|reset your password)\b/i;
// "code: 482913", "OTP is 482913", "482913 is your code" (a pin code, job code or reference code is not one of these)
const CODE_NEAR_DIGITS = /(?<!(pin|zip|postal|area|job|ref|reference|promo|coupon|discount|dress|referral) ?)\b(code|otp)\b[\s:=-]{0,5}(is\s*)?[\s:=-]{0,3}\d{4,8}\b|\b\d{4,8}\b\s+is\s+your\s+([\w-]+\s+){0,2}(code|otp)\b/i;
const looksLikeCode = (s) => CODE_WORDS.test(String(s || '')) || CODE_NEAR_DIGITS.test(String(s || ''));

const mailboxBase = () => `https://mail.google.com/mail/u/${settings.gmailAccountIndex}/`;

const readRows = (page) => page.evaluate(() => {
  const mains = [...document.querySelectorAll('div[role="main"]')].filter((m) => m.getBoundingClientRect().width > 0);
  const main = mains[mains.length - 1];
  if (!main) return null;
  return [...main.querySelectorAll('tr.zA')].map((tr) => {
    const senders = [...tr.querySelectorAll('.yW [email]')].map((e) => `${(e.getAttribute('name') || e.innerText || '').trim()} <${e.getAttribute('email')}>`);
    const subj = tr.querySelector('.bog');
    const snip = tr.querySelector('.y2');
    const date = tr.querySelector('td.xW span[title]') || tr.querySelector('td.xW span');
    const idEl = tr.querySelector('[data-legacy-thread-id]');
    const cnt = tr.querySelector('.yW .bx0');
    return {
      id: idEl ? idEl.getAttribute('data-legacy-thread-id') : '',
      senders: [...new Set(senders)],
      subject: subj ? subj.innerText.trim() : '',
      snippet: snip ? snip.innerText.replace(/^\s*-\s*/, '').replace(/\s+/g, ' ').trim() : '',
      date: date ? (date.getAttribute('title') || date.innerText) : '',
      unread: tr.classList.contains('zE'),
      count: cnt ? cnt.innerText.trim() : '1',
    };
  });
});

// Replace a code-like row's subject and snippet before anything is printed or saved.
const redact = (r) => (looksLikeCode(`${r.subject} ${r.snippet}`) ? { ...r, subject: HIDDEN, snippet: '', hidden: true } : r);

async function main() {
  const q = (process.argv[2] || '').trim() || DEFAULT_QUERY;
  const maxPages = Math.max(1, Number(process.argv[3] || 2) || 2);
  const outName = (process.argv[4] || 'list').replace(/[^\w.-]+/g, '-');
  const base = mailboxBase();
  const { browser, ctx } = await attach();
  try {
    let page = ctx.pages().find((p) => p.url().startsWith(base));
    if (!page) { page = await ctx.newPage(); await page.goto(base + '#inbox', { waitUntil: 'domcontentloaded', timeout: 60000 }); await sleep(6000); }
    await page.bringToFront();
    if (!page.url().startsWith(base)) { console.log(`NOT SIGNED IN to Gmail account ${settings.gmailAccountIndex}: sign in yourself in the Chrome window (or set GMAIL_ACCOUNT_INDEX in .env). Page: ${page.url().slice(0, 80)}`); return; }
    const all = [];
    const seen = new Set();
    for (let p = 1; p <= maxPages; p++) {
      const hash = '#search/' + encodeURIComponent(q) + (p > 1 ? '/p' + p : '');
      await page.evaluate((h) => { location.hash = h; }, hash);
      let rows = null;
      let last = -1;
      for (let i = 0; i < 14; i++) { // wait until the list has settled (same first id on two reads)
        await sleep(900);
        rows = await readRows(page);
        const key = rows && rows.length ? rows[0].id + ':' + rows.length : 'none';
        if (key === last && ((key !== 'none' && i > 2) || i > 11)) break;
        last = key;
      }
      const fresh = (rows || []).filter((r) => r.id && !seen.has(r.id));
      for (const r of fresh) { seen.add(r.id); all.push(redact(r)); }
      console.log(`page ${p}: ${rows ? rows.length : 0} rows, ${fresh.length} new`);
      if (!rows || rows.length < 20 || !fresh.length) break;
    }
    const out = dataFile('mail', outName + '.json');
    writeJson(out, { query: q, account: settings.gmailAccountIndex, at: new Date().toISOString(), rows: all });

    console.log(`\nthreads: ${all.length} | unread: ${all.filter((r) => r.unread).length} | hidden (sign-in codes): ${all.filter((r) => r.hidden).length}`);
    for (const r of all) {
      const from = (r.senders[r.senders.length - 1] || '?').slice(0, 50);
      const text = r.hidden ? HIDDEN : `${r.subject.slice(0, 70)}${r.snippet ? ' - ' + r.snippet.slice(0, 80) : ''}`;
      console.log(`${r.id} | ${String(r.date).slice(0, 24).padEnd(24)} | ${r.unread ? 'unread' : '      '} | ${from} | ${text}`);
    }
    const bySender = {};
    for (const r of all) { const s = (r.senders[r.senders.length - 1] || '?').replace(/^.*<|>$/g, ''); bySender[s] = (bySender[s] || 0) + 1; }
    console.log('\nSENDERS (last sender of each thread):');
    for (const [s, n] of Object.entries(bySender).sort((a, b) => b[1] - a[1])) console.log(`   ${String(n).padStart(3)}  ${s}`);
    console.log(`\nsaved: ${out}`);
    await page.evaluate(() => { location.hash = '#inbox'; });
  } finally {
    await browser.close().catch(() => {});
  }
}

module.exports = { looksLikeCode, redact, DEFAULT_QUERY, HIDDEN };

if (require.main === module) main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
