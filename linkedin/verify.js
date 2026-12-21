// Read-only: open LinkedIn's job tracker, switch to its "Applied" tab, and check every job logged as applied (or as
// submitted without a confirmation) against that list. LinkedIn's own Applied list is the proof that an application
// was sent: a logged job found there becomes APPLIED, one missing from a fully read list becomes NOT_ON_APPLIED_LIST.
// Nothing is clicked except the tab and the list's "Next" pages.
// Usage: node linkedin/verify.js
const fs = require('fs');
const { dataFile, readJson, writeJson } = require('../lib/config');
const { attach, sleep, rand, pause } = require('../lib/browser');
const guard = require('./guard');

if (require.main === module) (async () => {
  const LOG = dataFile('linkedin-log.json');
  if (!fs.existsSync(LOG)) { console.log('No LinkedIn log yet (data/linkedin-log.json): nothing to verify.'); return; }
  const log = readJson(LOG, []);
  const toCheck = log.filter((x) => /^(APPLIED|SUBMITTED_NO_CONFIRMATION|NOT_ON_APPLIED_LIST)/.test(x.status || ''));
  if (!toCheck.length) { console.log('No application in the log to verify.'); return; }
  guard.refuseIfStopped();
  const { browser, ctx } = await attach();
  let page = ctx.pages().find((p) => /linkedin\.com/.test(p.url()));
  if (!page) page = await ctx.newPage();
  await page.bringToFront();
  const resp = await page.goto('https://www.linkedin.com/my-items/saved-jobs/?cardType=APPLIED', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await pause(4500, 6000);
  const stop = await guard.checkPage(page, resp);
  if (stop) { console.log('Stopped:', stop); await browser.close(); return; }
  // the tab is plain text ("Applied · 5") inside an unlabelled clickable element
  const tab = page.getByText(/^\s*Applied\s*·\s*\d+\s*$/).first();
  console.log('applied tab found:', await tab.count(), '| label:', (await tab.count()) ? (await tab.innerText()).replace(/\s+/g, ' ') : '-');
  if (await tab.count()) { const bb = await tab.boundingBox(); if (bb) { await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2, { steps: 12 }); await page.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2); await pause(3000, 4500); } }
  for (let i = 0; i < 5; i++) { await page.mouse.wheel(0, rand(500, 800)); await sleep(700); }
  const grab = () => page.evaluate(() => (document.querySelector('main') || document.body).innerText);
  let text = await grab();
  // The list shows 10 jobs per page ("1 2 Next" below it): read every page, or older applications look missing.
  let lastPage = text, pagesRead = 1;
  for (let p = 2; p <= 8; p++) {
    const next = page.getByText(/^\s*Next\s*$/).last();
    if (!(await next.count())) break;
    await next.scrollIntoViewIfNeeded().catch(() => {});
    const nb = await next.boundingBox().catch(() => null);
    if (!nb) break;
    await page.mouse.move(nb.x + nb.width / 2, nb.y + nb.height / 2, { steps: 10 });
    await page.mouse.click(nb.x + nb.width / 2, nb.y + nb.height / 2);
    await pause(3000, 4500);
    for (let i = 0; i < 5; i++) { await page.mouse.wheel(0, rand(500, 800)); await sleep(700); }
    const more = await grab();
    if (more === lastPage) break; // the click changed nothing: that was the last page
    text += '\n' + more; lastPage = more; pagesRead = p;
  }
  const total = Number((text.match(/Applied\s*·\s*(\d+)/) || [])[1] || 0);
  const rows = (text.match(/^\s*Applied .{1,24} ago\s*$/gim) || []).length;
  const complete = total > 0 && rows >= total; // every applied job was read; otherwise "not on the list" proves nothing
  console.log(`pages read: ${pagesRead} | rows read: ${rows} of ${total}${complete ? '' : ' | INCOMPLETE: nothing will be downgraded'}`);
  fs.writeFileSync(dataFile('linkedin-applied-page.txt'), text, 'utf8');
  const flat = text.toLowerCase().replace(/\s+/g, ' ');
  for (const e of toCheck) {
    // `listedAs` (optional, set by hand in the log): the tracker can show a company under another name than the card did
    const onList = (flat.includes(String(e.company || '').toLowerCase().slice(0, 16)) || (e.listedAs && flat.includes(String(e.listedAs).toLowerCase()))) && flat.includes(String(e.title || '').toLowerCase().slice(0, 16));
    const was = e.status;
    if (!onList && !complete) { console.log(`${was.padEnd(26)} -> (kept, list not fully read) ${String(e.title).slice(0, 40)} | ${e.company}`); continue; }
    e.status = onList ? 'APPLIED' : 'NOT_ON_APPLIED_LIST';
    e.verifiedOnAppliedList = onList;
    console.log(`${was.padEnd(26)} -> ${e.status.padEnd(20)} ${String(e.title).slice(0, 40)} | ${e.company}`);
  }
  writeJson(LOG, log);
  console.log(`\nThe text of the Applied list was saved to ${dataFile('linkedin-applied-page.txt')}`);
  await browser.close();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
