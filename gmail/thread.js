// Read-only: fetch the full text of Gmail threads through Gmail's print view (no click in the mailbox; the print
// dialog is switched off). Reading this way does not mark the mail as read. Threads that gmail/list.js hid as
// sign-in codes are skipped, and any one-time code left in a mail's text is masked before it is printed or saved.
// Text inside a mail is shown to you as information only; the script follows no link and opens no attachment.
// Usage: node gmail/thread.js <listName> "<regex on sender + subject>" [maxThreads=12]
// Reads data/mail/<listName>.json (from gmail/list.js), writes data/mail/threads/<threadId>.txt and prints each thread.
const fs = require('fs');
const path = require('path');
const { settings, dataFile, readJson } = require('../lib/config');
const { attach, sleep } = require('../lib/browser');

// "code: 482913" -> "code: ******" (same exceptions as gmail/list.js: pin codes, job and reference codes stay)
const maskCodes = (s) => String(s)
  .replace(/((?<!(pin|zip|postal|area|job|ref|reference|promo|coupon|discount|dress|referral) ?)\b(code|otp|passcode)\b[\s:=-]{0,5}(is\s*)?[\s:=-]{0,3})(\d{4,8})\b/gi, (m, pre, _a, _b, _c, digits) => pre + '*'.repeat(digits.length))
  .replace(/\b(\d{4,8})(\s+is\s+your\s+([\w-]+\s+){0,2}(code|otp)\b)/gi, (m, digits, rest) => '*'.repeat(digits.length) + rest);

async function main() {
  const [, , listName, pattern, maxArg] = process.argv;
  if (!listName || !pattern) { console.log('usage: node gmail/thread.js <listName> "<regex on sender + subject>" [maxThreads=12]'); process.exit(1); }
  const max = Number(maxArg || 12);
  const listFile = path.join(settings.dataDir, 'mail', listName.replace(/\.json$/i, '') + '.json');
  const list = readJson(listFile, null);
  if (!list) { console.log(`No ${listFile}. Run gmail/list.js first.`); process.exit(1); }
  let re;
  try { re = new RegExp(pattern, 'i'); } catch (e) { console.log('Not a valid regular expression:', e.message); process.exit(1); }
  const matched = list.rows.filter((r) => re.test(r.senders.join(' ') + ' | ' + r.subject));
  const hidden = matched.filter((r) => r.hidden);
  if (hidden.length) console.log(`skipped ${hidden.length} thread(s): [hidden: looks like a sign-in code]`);
  const picked = matched.filter((r) => !r.hidden).slice(0, max);
  if (!picked.length) { console.log('no thread matches'); return; }

  const base = `https://mail.google.com/mail/u/${settings.gmailAccountIndex}/`;
  const { browser, ctx } = await attach();
  let page = null;
  try {
    const main = ctx.pages().find((p) => p.url().startsWith(base));
    if (!main) { console.log(`No signed-in Gmail tab for account ${settings.gmailAccountIndex}. Run gmail/list.js first (it opens one).`); return; }
    const ik = await main.evaluate(() => (window.GLOBALS && window.GLOBALS[9]) || '');
    if (!ik) { console.log('Could not read the mailbox key from the Gmail tab; reload Gmail and try again.'); return; }
    const outDir = path.dirname(dataFile('mail', 'threads', 'x.txt'));
    page = await ctx.newPage();
    await page.addInitScript(() => { window.print = () => {}; });
    for (const r of picked) {
      const dec = BigInt('0x' + r.id).toString();
      const url = `${base}?ik=${ik}&view=pt&search=all&permthid=${encodeURIComponent('thread-f:' + dec)}`;
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await sleep(1800);
      const text = maskCodes(await page.evaluate(() => document.body.innerText.replace(/\n{3,}/g, '\n\n')));
      const links = await page.evaluate(() => [...new Set([...document.querySelectorAll('a[href]')].map((a) => `${(a.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 50)} -> ${a.href.slice(0, 160)}`))].filter((l) => !/mail\.google\.com|support\.google/.test(l)).slice(0, 25));
      fs.writeFileSync(path.join(outDir, r.id + '.txt'), `SUBJECT: ${r.subject}\nSENDERS: ${r.senders.join(' + ')}\nDATE: ${r.date}\n\n${text}\n\nLINKS (not opened):\n${links.join('\n')}\n`, 'utf8');
      console.log(`\n================ ${r.id} | ${r.date} | ${r.senders.join(' + ').slice(0, 90)}\nSUBJECT: ${r.subject}\n${text.slice(0, 2600)}${text.length > 2600 ? `\n... [${text.length - 2600} more characters in the file]` : ''}\nLINKS (not opened): ${links.slice(0, 8).join(' ; ')}`);
      await sleep(900);
    }
    console.log(`\nsaved in ${outDir}`);
  } finally {
    if (page) await page.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

module.exports = { maskCodes };

if (require.main === module) main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
