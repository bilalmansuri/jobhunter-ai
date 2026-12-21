// Send a NEW Gmail message (not a reply) from your own signed-in Gmail tab. Use it when replying in the thread would
// go to the wrong place (for example an invite sent from a no-reply address). Nothing is sent unless --send is given
// AND the recipient, subject and text read back from the compose window are exactly what you expected; otherwise
// the draft is discarded.
// Usage: node gmail/compose.js <bodyFile> --to=<address> "--subject=<subject>" [--attach=<file>] --dry | --send
//   --dry     fill the compose window, print what it holds, take a screenshot, discard the draft (nothing sent)
//   --attach  attach one file; nothing is sent unless it shows in the compose window
const fs = require('fs');
const path = require('path');
const { settings, dataFile, loadProfile } = require('../lib/config');
const { attach, sleep } = require('../lib/browser');

const arg = (name) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3).trim() : ''; };
const flag = (name) => process.argv.includes(`--${name}`);
const USAGE = 'usage: node gmail/compose.js <bodyFile> --to=<address> "--subject=<subject>" [--attach=<file>] --dry|--send';

async function main() {
  const profile = loadProfile();
  const bodyFile = process.argv[2];
  const wantTo = arg('to').toLowerCase();
  const subject = arg('subject');
  const SEND = flag('send');
  const ATTACH = arg('attach');
  if (!bodyFile || bodyFile.startsWith('--') || !wantTo || !subject || (!SEND && !flag('dry'))) { console.log(USAGE); process.exit(1); }
  if (wantTo.includes(',')) { console.log('compose sends to exactly one address; use gmail/reply.js for several'); process.exit(1); }
  if (ATTACH && !fs.existsSync(ATTACH)) { console.log('ATTACHMENT NOT FOUND:', ATTACH); process.exit(1); }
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
    await page.evaluate(() => { location.hash = '#inbox?compose=new'; });
    const box = page.locator('div[aria-label="Message Body"][contenteditable="true"]').filter({ visible: true }).last();
    await box.waitFor({ state: 'visible', timeout: 20000 });
    await sleep(1500);
    const discard = async () => { await page.locator('div[role="button"][aria-label^="Discard draft"]').filter({ visible: true }).last().click().catch(() => {}); await sleep(1200); };

    // recipient: the To box of the new compose window (Gmail has used several markups over time)
    const toBox = page.locator('input[aria-label="To recipients"], input[aria-label^="To"], textarea[name="to"], input[name="to"]').filter({ visible: true }).last();
    if (!(await toBox.count())) { await discard(); console.log('TO FIELD NOT FOUND; draft discarded, nothing sent'); process.exitCode = 2; return; }
    await toBox.click();
    await page.keyboard.insertText(wantTo);
    await sleep(1200);
    await page.keyboard.press('Tab');
    await sleep(1000);

    const subj = page.locator('input[name="subjectbox"]').filter({ visible: true }).last();
    await subj.click();
    await subj.fill(subject);
    await sleep(500);

    await box.click();
    await page.keyboard.press('Control+Home');
    const lines = body.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]) await page.keyboard.insertText(lines[i]);
      if (i < lines.length - 1) await page.keyboard.press('Enter');
      await sleep(40);
    }
    await sleep(1000);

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
      console.log(`attachment ${fileName}: ${attachOk ? 'shown in the compose window' : 'NOT SHOWN'}`);
    }

    const f = await page.evaluate((me) => {
      const bodies = [...document.querySelectorAll('div[aria-label="Message Body"][contenteditable="true"]')].filter((e) => e.getBoundingClientRect().width > 0);
      const b = bodies[bodies.length - 1];
      let form = b;
      while (form && !(form.querySelector && form.querySelector('div[role="button"][aria-label^="Send"]') && form.querySelector('input[name="subjectbox"]'))) form = form.parentElement;
      if (!form) return null;
      const emails = (s) => (String(s).match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || []).map((x) => x.toLowerCase());
      // every address shown as a chip anywhere in the window (To, Cc, Bcc), minus your own From address
      const chips = [...form.querySelectorAll('[data-hovercard-id], [email]')].flatMap((e) => emails(`${e.getAttribute('data-hovercard-id') || ''} ${e.getAttribute('email') || ''}`));
      const leftInBoxes = [...form.querySelectorAll('input, textarea')].filter((i) => i.name !== 'subjectbox' && i.type !== 'hidden' && i.getBoundingClientRect().width > 0).flatMap((i) => emails(i.value));
      const all = [...new Set([...chips, ...leftInBoxes])].filter((x) => x !== me);
      return { recipients: all, subject: (form.querySelector('input[name="subjectbox"]') || {}).value || '', text: b.innerText.slice(0, 20000) };
    }, self);
    if (!f) { await discard(); console.log('COULD NOT READ THE COMPOSE WINDOW; draft discarded, nothing sent'); process.exitCode = 2; return; }
    console.log('RECIPIENTS:', JSON.stringify(f.recipients));
    console.log('SUBJECT   :', f.subject);
    console.log('TEXT IN THE FORM:\n' + f.text.split('\n').map((l) => '   | ' + l).join('\n'));
    const toOk = f.recipients.length === 1 && f.recipients[0] === wantTo;
    const subjOk = f.subject === subject;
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
    console.log(`recipient as expected: ${toOk} | subject as expected: ${subjOk} | text as written: ${textOk}`);
    const slug = wantTo.replace(/[^a-z0-9]+/g, '-');
    const shot = dataFile('mail', `compose-${slug}-${SEND ? 'send' : 'dry'}.png`);
    await page.screenshot({ path: shot });
    console.log('screenshot:', shot);
    if (!SEND) { await discard(); console.log('DRY RUN: draft discarded, nothing sent'); await page.evaluate(() => { location.hash = '#inbox'; }); return; }
    if (!toOk || !subjOk || !textOk || !attachOk) { await discard(); console.log('NOT SENT: the compose window did not match; draft discarded'); await page.evaluate(() => { location.hash = '#inbox'; }); process.exitCode = 3; return; }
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
