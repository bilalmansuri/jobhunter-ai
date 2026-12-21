// Company-site applications, LinkedIn side (read-only). On LinkedIn search pages WITHOUT the Easy Apply filter, open
// matching non-Easy-Apply jobs one by one, check the description (your core stack, not an off-stack job, not more years
// than search.filter.maxYears) and read the outside link from the "Apply on company website" anchor
// (linkedin.com/safety/go/?url=...). The Apply button is never pressed. Found links go to data/sites-extra.json, which
// company-sites/survey.js reads.
// Usage: node linkedin/collect-external.js [--set N] [--max N]     (no --set = every search; --max default 10)
//
// Status of each row: OK (usable link), NO_STACK (description does not mention search.filter.coreStack), OFF_STACK
// (description centres on a stack in search.filter.offStack), TOO_SENIOR (N+ yrs), NO_LINK, NOT_SELECTED, ERROR.
const { dataFile, readJson, writeJson, loadProfile } = require('../lib/config');
const { attach, sleep, rand, pause } = require('../lib/browser');
const { setProfile, offStackJd } = require('../lib/answers');
const { cardsOnPage, cardBox, readPane, minYearsIn, profileSearches, searchUrl, filtersFor, placeCheck } = require('./apply');
const guard = require('./guard');

if (require.main === module) (async () => {
  const profile = loadProfile({ allowExample: true }); setProfile(profile);
  const arg = (n, d) => { const i = process.argv.indexOf(n); return i > -1 && Number.isFinite(Number(process.argv[i + 1])) ? Number(process.argv[i + 1]) : d; };
  const SET = arg('--set', 0);
  const MAX = arg('--max', 10);
  const OUT = dataFile('sites-extra.json');
  const F = filtersFor(profile);
  const SEARCHES = profileSearches(profile, SET);
  if (!SEARCHES.length) throw new Error(SET ? `No search in profile.search.linkedin has "set": ${SET}.` : 'profile.search.linkedin is empty: add your searches first.');
  guard.refuseIfStopped();

  const found = readJson(OUT, []);
  const seen = new Set(found.map((x) => x.cardId));
  const { browser, ctx } = await attach();
  const page = ctx.pages().find((p) => /linkedin\.com/.test(p.url())) || (await ctx.newPage());
  await page.bringToFront();
  let opened = 0, stop = '';
  outer: for (const s of SEARCHES) {
    const resp = await page.goto(searchUrl(s, { easyApply: false }), { waitUntil: 'domcontentloaded', timeout: 60000 });
    await pause(6000, 8000);
    stop = await guard.checkPage(page, resp);
    if (stop) break;
    for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, rand(400, 700)); await sleep(800); }
    const cards = (await cardsOnPage(page)).filter((c) => !c.easy && !c.applied && F.goodTitle.test(c.title) && !F.badTitle.test(c.title) && !seen.has(c.id) && !placeCheck(c.loc, profile));
    console.log(`\n[${s.label}] non-Easy-Apply matches: ${cards.length}`);
    for (const c of cards) {
      if (opened >= MAX) break outer;
      opened++; seen.add(c.id);
      const rec = { cardId: c.id, site: 'LinkedIn', company: c.company, title: c.title, loc: c.loc, at: new Date().toISOString() };
      try {
        let b = await cardBox(page, c.id); if (!b) throw new Error('card gone');
        await sleep(800); b = await cardBox(page, c.id);
        await page.mouse.move(b.x + 110, b.y + 22, { steps: rand(10, 18) });
        await page.mouse.click(b.x + 110, b.y + 22);
        await pause(2500, 4000);
        let info = null;
        for (let k = 0; k < 12; k++) {
          info = await readPane(page, c.title);
          if (info.about && info.titleShown && info.jobId) break;
          await sleep(1200);
        }
        rec.jobUrl = info.jobId ? `https://www.linkedin.com/jobs/view/${info.jobId}/` : '';
        if (!info.titleShown || !info.about) {
          stop = await guard.checkPage(page);
          rec.status = stop ? 'STOPPED' : 'NOT_SELECTED';
        } else {
          const stack = !F.coreStack || F.coreStack.test(info.about + ' ' + c.title);
          const off = offStackJd(info.about);
          rec.minYears = minYearsIn(info.about);
          let out = '';
          try { const u = new URL(info.href, 'https://www.linkedin.com'); out = u.searchParams.get('url') || (u.hostname.includes('linkedin.com') ? '' : u.href); } catch (e) { out = ''; }
          rec.url = out;
          if (off) rec.offStack = off.slice(0, 60);
          rec.status = !stack ? 'NO_STACK' : off ? 'OFF_STACK' : F.maxYears !== null && rec.minYears !== null && rec.minYears > F.maxYears ? `TOO_SENIOR (${rec.minYears}+ yrs)` : !out ? 'NO_LINK' : 'OK';
        }
      } catch (e) { rec.status = 'ERROR: ' + e.message.split('\n')[0].slice(0, 80); }
      if (rec.status !== 'STOPPED') found.push(rec);
      writeJson(OUT, found);
      console.log(`${String(opened).padStart(2)}. ${rec.status.padEnd(18)} ${c.title.slice(0, 38).padEnd(38)} | ${c.company.slice(0, 22).padEnd(22)} | ${(rec.url || '').replace(/^https?:\/\//, '').slice(0, 60)}`);
      if (stop) break outer;
      await pause(4000, 8000);
    }
  }
  const ok = found.filter((x) => x.status === 'OK');
  console.log(`\nopened ${opened} | usable links in ${OUT}: ${ok.length}${stop ? ` | stopped: ${stop}` : ''}`);
  if (ok.length) console.log('Next: node company-sites/survey.js   (add --probe to look at each form; nothing is filled)');
  await browser.close();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
