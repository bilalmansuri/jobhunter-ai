// Reply inside a Gmail thread from your own signed-in Gmail tab. One attempt. Nothing is sent unless --send is given
// AND the recipients and the text read back from the reply form are exactly what you expected; otherwise the draft is
// discarded.
// Usage: node gmail/reply.js <threadId> <bodyFile> --to=<address>[,<address>...] [--cc=<address>] [--all] [--attach=<file>] --dry | --draft | --send
//   --dry      fill the form, print recipients and text, take a screenshot, discard the draft (nothing sent)
//   --draft    fill and check like --send, then leave the reply in Gmail Drafts (nothing sent)
//   --send     send, only when every check passes
//   --all      use "Reply all" (when a copied address must stay in)
//   --attach   attach one file; nothing is sent unless it shows in the form
// <threadId> is the id gmail/list.js prints; <bodyFile> is a plain text file with your reply.
const fs = require('fs');
const path = require('path');
const { settings, dataFile, loadProfile } = require('../lib/config');
const { attach, sleep } = require('../lib/browser');

const arg = (name) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3).trim().toLowerCase() : ''; };
const flag = (name) => process.argv.includes(`--${name}`);
const USAGE = 'usage: node gmail/reply.js <threadId> <bodyFile> --to=<address> [--cc=<address>] [--all] [--attach=<file>] --dry|--draft|--send';

async function main() {
  const profile = loadProfile();
  const [, , threadId, bodyFile] = process.argv;
  const wantTo = arg('to');
  const wantCc = arg('cc');
  const SEND = flag('send');
  const DRAFT = flag('draft');
  // read raw (not through arg(), which lower-cases) so the path keeps its case
  const ATTACH = (process.argv.find((x) => x.startsWith('--attach=')) || '').slice(9).trim();
  if (ATTACH && !fs.existsSync(ATTACH)) { console.log('ATTACHMENT NOT FOUND:', ATTACH); process.exit(1); }
  if (SEND && DRAFT) { console.log('use either --send or --draft'); process.exit(1); }
  if (!threadId || threadId.startsWith('--') || !bodyFile || !wantTo || (!SEND && !DRAFT && !flag('dry'))) { console.log(USAGE); process.exit(1); }
  if (!fs.existsSync(bodyFile)) { console.log('BODY FILE NOT FOUND:', bodyFile); process.exit(1); }
  const body = fs.readFileSync(bodyFile, 'utf8').replace(/\r/g, '').trim();
  if (!body) { console.log('the body file is empty'); process.exit(1); }

  const base = `https://mail.google.com/mail/u/${settings.gmailAccountIndex}/`;
  const { browser, ctx } = await attach();
  try {
    const page = ctx.pages().find((p) => p.url().startsWith(base));
    if (!page) { console.log(`NO SIGNED-IN GMAIL TAB for account ${settings.gmailAccountIndex} (run gmail/list.js first, it opens one)`); process.exitCode = 2; return; }
    await page.bringToFront();
    const self = await page.evaluate(() => ((document.title.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/) || [''])[0]).toLowerCase());
    console.log('mailbox:', self || '(not read from the title)');
    const mine = String((profile.contact || {}).email || '').toLowerCase();
    if (self && mine && self !== mine) console.log(`NOTE: this mailbox is not the email in profile.json (${mine}); check GMAIL_ACCOUNT_INDEX in .env`);
    await page.evaluate((h) => { location.hash = h; }, '#all/' + threadId);
    let subject = '';
    for (let i = 0; i < 20; i++) { await sleep(700); subject = await page.evaluate(() => { const h = [...document.querySelectorAll('h2.hP')].find((e) => e.getBoundingClientRect().width > 0); return h ? h.innerText.trim() : ''; }); if (subject) break; }
    if (!subject) { console.log('THREAD DID NOT OPEN'); process.exitCode = 2; return; }
    const lastFrom = await page.evaluate(() => { const g = [...document.querySelectorAll('.gD[email]')].filter((e) => e.getBoundingClientRect().width > 0); const l = g[g.length - 1]; return l ? `${l.getAttribute('name')} <${l.getAttribute('email')}>` : ''; });
    console.log('THREAD :', subject);
    console.log('LAST MESSAGE FROM:', lastFrom);

    // the Reply / Reply all links under the last message
    const pick = flag('all') ? ['span.ams.bkI', 'span.ams.bkH'] : ['span.ams.bkH'];
    let clicked = '';
    for (const sel of pick) {
      const el = page.locator(sel).filter({ visible: true }).last();
      if (await el.count()) { await el.scrollIntoViewIfNeeded(); await sleep(400); await el.click(); clicked = sel; break; }
    }
    if (!clicked) { console.log('REPLY LINK NOT FOUND'); process.exitCode = 2; return; }
    console.log('clicked:', clicked === 'span.ams.bkI' ? 'Reply all' : 'Reply');
    const box = page.locator('div[aria-label="Message Body"][contenteditable="true"]').filter({ visible: true }).last();
    await box.waitFor({ state: 'visible', timeout: 15000 });
    await sleep(1200);

    const readForm = () => page.evaluate(() => {
      const bodies = [...document.querySelectorAll('div[aria-label="Message Body"][contenteditable="true"]')].filter((e) => e.getBoundingClientRect().width > 0);
      const b = bodies[bodies.length - 1];
      let form = b;
      // the reply container is the first ancestor that holds both the Send button and the recipient fields
      while (form && !(form.querySelector && form.querySelector('div[role="button"][aria-label^="Send"]') && form.querySelector('[name="to"]'))) form = form.parentElement;
      if (!form) return null;
      // Gmail keeps reply recipients in div[name=to|cc|bcc] (address spans inside), not in inputs
      const vals = (name) => [...form.querySelectorAll(`[name="${name}"]`)].flatMap((i) => [i.value || '', i.innerText || '', ...[...i.querySelectorAll('[email]')].map((s) => s.getAttribute('email'))]).filter(Boolean);
      const emails = (s) => (String(s).match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || []).map((x) => x.toLowerCase());
      const chips = [...form.querySelectorAll('[data-hovercard-id], [email]')].map((e) => (e.getAttribute('data-hovercard-id') || e.getAttribute('email') || '').toLowerCase()).filter((x) => x.includes('@'));
      return { to: [...new Set(vals('to').flatMap(emails))], cc: [...new Set(vals('cc').flatMap(emails))], bcc: [...new Set(vals('bcc').flatMap(emails))], chips: [...new Set(chips)], text: b.innerText.slice(0, 20000) };
    });

    await box.click();
    await page.keyboard.press('Control+Home');
    const lines = body.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]) await page.keyboard.insertText(lines[i]);
      if (i < lines.length - 1) await page.keyboard.press('Enter');
      await sleep(40);
    }
    await sleep(900);
    // attachment: Gmail keeps a hidden <input type=file name=Filedata> in the compose box; the file shows as a chip with its name
    let attachOk = !ATTACH;
    if (ATTACH) {
      const fileName = path.basename(ATTACH);
      const input = page.locator('input[type="file"][name="Filedata"]').last();
      if (await input.count()) {
        await input.setInputFiles(ATTACH);
        for (let i = 0; i < 40 && !attachOk; i++) {
          await sleep(750);
          attachOk = await page.evaluate((name) => {
            const bodies = [...document.querySelectorAll('div[aria-label="Message Body"][contenteditable="true"]')].filter((e) => e.getBoundingClientRect().width > 0);
            let form = bodies[bodies.length - 1];
            while (form && !(form.querySelector && form.querySelector('div[role="button"][aria-label^="Send"]'))) form = form.parentElement;
            if (!form) return false;
            const shown = (form.innerText || '').includes(name) || [...form.querySelectorAll('[aria-label]')].some((e) => (e.getAttribute('aria-label') || '').includes(name));
            const uploading = [...form.querySelectorAll('[role="progressbar"]')].some((e) => e.getBoundingClientRect().width > 0);
            return shown && !uploading;
          }, fileName);
        }
      }
      console.log(`attachment ${fileName}: ${attachOk ? 'shown in the reply' : 'NOT SHOWN'}`);
    }
    const f = await readForm();
    const discard = async () => { await page.locator('div[role="button"][aria-label^="Discard draft"]').filter({ visible: true }).last().click().catch(() => {}); await sleep(1200); };
    if (!f) { await discard(); console.log('COULD NOT READ THE REPLY FORM; draft discarded, nothing sent'); process.exitCode = 2; return; }
    console.log('TO  :', JSON.stringify(f.to), '| CC:', JSON.stringify(f.cc), '| BCC:', JSON.stringify(f.bcc), '| chips:', JSON.stringify(f.chips));
    console.log('TEXT IN THE FORM:\n' + f.text.split('\n').map((l) => '   | ' + l).join('\n'));
    // a plain Reply to one sender leaves the to-field text empty until it is expanded; the address chips in the
    // header then are the full recipient list, so they stand in for "to" when no cc / bcc is set
    if (!f.to.length && !f.cc.length && !f.bcc.length) f.to = f.chips;
    // --to may list several addresses separated by commas (Reply all): the form's To set must equal that list exactly
    const wantToList = wantTo.split(',').map((x) => x.trim()).filter(Boolean).sort();
    const toOk = f.to.length === wantToList.length && [...f.to].sort().every((x, i) => x === wantToList[i]);
    const ccOk = wantCc ? (f.cc.length === 1 && f.cc[0] === wantCc) : f.cc.length === 0;
    // every non-empty line of the body must be in the form, in order
    const formFlat = f.text.replace(/\s+/g, ' ');
    let pos = 0;
    const missingLines = [];
    for (const line of body.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
      const at = formFlat.indexOf(line, pos);
      if (at < 0) missingLines.push(line); else pos = at + line.length;
    }
    const textOk = missingLines.length === 0;
    if (!textOk) console.log('LINES NOT FOUND IN THE FORM:\n' + missingLines.map((l) => '   ! ' + l).join('\n'));
    console.log(`recipients as expected: to=${toOk} cc=${ccOk} bcc-empty=${f.bcc.length === 0} | text as written: ${textOk}`);
    const shot = dataFile('mail', `reply-${threadId}-${SEND ? 'send' : DRAFT ? 'draft' : 'dry'}.png`);
    await page.screenshot({ path: shot });
    console.log('screenshot:', shot);
    if (!SEND && !DRAFT) { await discard(); console.log('DRY RUN: draft discarded, nothing sent'); await page.evaluate(() => { location.hash = '#inbox'; }); return; }
    if (!toOk || !ccOk || f.bcc.length || !textOk || !attachOk) { await discard(); console.log(`NOT ${DRAFT ? 'SAVED' : 'SENT'}: the form did not match; draft discarded`); await page.evaluate(() => { location.hash = '#inbox'; }); process.exitCode = 3; return; }
    if (DRAFT) {
      // Gmail autosaves an open reply; wait for its "Draft saved" / "Saved" note, then leave the thread (the draft stays)
      let saved = false;
      for (let i = 0; i < 30 && !saved; i++) { await sleep(700); saved = await page.evaluate(() => /draft saved|^saved$|\bsaved\b/i.test([...document.querySelectorAll('[role="alert"], .aDg, .oG, .aWQ, span')].filter((e) => e.getBoundingClientRect().width > 0 && (e.innerText || '').length < 40).map((e) => e.innerText.trim()).join(' | '))); }
      await page.screenshot({ path: shot });
      await page.evaluate(() => { location.hash = '#inbox'; });
      await sleep(2500);
      console.log(saved ? 'DRAFT SAVED: Gmail showed "saved"; the reply is in Drafts, nothing sent' : 'LEFT AS DRAFT (no "saved" note seen; check Drafts); nothing sent');
      return;
    }
    await page.locator('div[role="button"][aria-label^="Send"]').filter({ visible: true }).last().click();
    let toast = '';
    for (let i = 0; i < 20; i++) { await sleep(600); toast = await page.evaluate(() => [...document.querySelectorAll('[role="alert"], .bAq, .vh')].map((e) => (e.innerText || '').trim()).filter(Boolean).join(' | ')); if (/message sent/i.test(toast)) break; }
    console.log(/message sent/i.test(toast) ? 'SENT: Gmail says "Message sent"' : `SEND PRESSED, no "Message sent" notice seen (notices: ${toast.slice(0, 120)})`);
    await sleep(1500);
    await page.screenshot({ path: shot.replace('-send.png', '-after-send.png') });
    await page.evaluate(() => { location.hash = '#inbox'; });
  } finally {
    await browser.close().catch(() => {});
  }
}

if (require.main === module) main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
