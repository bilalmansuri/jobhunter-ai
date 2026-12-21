// LinkedIn Easy Apply at a human pace, answering only from the facts in your profile.json.
// For each matching card of a search: open it, read "About the job", skip it unless it fits your filters (title, core
// stack, years asked, location), open Easy Apply and walk the steps. A question your profile cannot answer ->
// Dismiss + Discard: the job is left unapplied and the question is logged, so you can add the answer and run again.
// An application counts as sent only when LinkedIn itself says so ("application sent"); linkedin/verify.js later checks
// every one against LinkedIn's own Applied list.
//
// Usage: node linkedin/apply.js [--dry] [--set N] [--max-apply N] [--max-view M] [--upload-resume]
//        node linkedin/apply.js --kw="<keywords>" --only="<part of title|company>" [--job=<LinkedIn job id>]
//   --dry            walk every step but never press "Submit application" (the form is discarded at the end)
//   --set N          only the searches of profile.search.linkedin that have "set": N (no flag = every search)
//   --kw=<keywords>  one custom search across India instead of the profile searches
//   --only=<text>    only cards whose "title|company" contains this text (such a card is tried even if logged before)
//   --job=<id>       with --only: open exactly this LinkedIn job id in the detail pane (a reopened job that is no longer
//                    in the result list); title and company come from its latest row in data/linkedin-log.json
//   --max-apply N    stop after N submitted applications (default MAX_LINKEDIN_APPLY in .env)
//   --max-view M     stop after opening M jobs (default MAX_LINKEDIN_VIEW in .env)
//   --upload-resume  upload your resume PDF even when LinkedIn already lists a file of that name (after you changed it)
const path = require('path');
const fs = require('fs');
const { settings, dataFile, readJson, writeJson, loadProfile, resumePath } = require('../lib/config');
const { attach, sleep, rand, pause } = require('../lib/browser');
const { liDecide, setCompany, setProfile, offStackJd } = require('../lib/answers');
const { setChecked } = require('./setchecked');
const guard = require('./guard');

// LinkedIn place ids: the number after "geoId=" in a LinkedIn job-search address. To search another place, open a
// LinkedIn job search for it in Chrome, copy the geoId value from the address bar and add a line here (or put
// "geoId": "<number>" into that search entry of profile.search.linkedin).
const GEO = {
  India: '102713980',
  Bengaluru: '105214831',
  Hyderabad: '105556991',
  Pune: '114806696',
};
const GEO_ALIASES = { bangalore: 'Bengaluru' };

function geoIdFor(location) {
  const want = String(location || 'India').trim();
  if (/^\d+$/.test(want)) return want; // a geoId number written directly
  const find = (s) => { const k = Object.keys(GEO).find((x) => x.toLowerCase() === s.toLowerCase()); return k ? GEO[k] : null; };
  const first = want.split(',')[0].trim(); // "Bengaluru, Karnataka, India" -> "Bengaluru"
  const alias = GEO_ALIASES[first.toLowerCase()];
  return find(want) || find(first) || (alias ? GEO[alias] : null);
}

// The searches of profile.search.linkedin ([{ set, keywords, location, remote, geoId? }]), filtered by set (0 = all).
// An unknown location stops with a message saying how to add it.
function profileSearches(p, set = 0) {
  const list = (((p && p.search) || {}).linkedin || []).filter((s) => s && s.keywords);
  return list.filter((s) => !set || Number(s.set) === set).map((s) => {
    const location = s.location || 'India';
    const geoId = s.geoId ? String(s.geoId) : geoIdFor(location);
    if (!geoId) {
      throw new Error(`Unknown LinkedIn location "${location}" in profile.search.linkedin. Known places: ${Object.keys(GEO).join(', ')}. `
        + 'To add one: open a LinkedIn job search for that place in Chrome, copy the number after "geoId=" in the address bar, '
        + 'and either add it to GEO at the top of linkedin/apply.js or put "geoId": "<that number>" into this search entry.');
    }
    return { set: s.set, label: `${s.keywords}, ${s.remote ? 'remote, ' : ''}${location}`, keywords: s.keywords, location, geoId, remote: !!s.remote };
  });
}

// Search results of the last 7 days, newest first; Easy Apply only unless easyApply is false.
const searchUrl = (s, { easyApply = true, jobId = '' } = {}) => {
  const q = new URLSearchParams({ keywords: s.keywords, geoId: s.geoId || GEO.India });
  if (easyApply) q.set('f_AL', 'true');
  q.set('f_TPR', 'r604800');
  q.set('sortBy', 'DD');
  if (s.remote) q.set('f_WT', '2');
  if (jobId) q.set('currentJobId', jobId);
  return 'https://www.linkedin.com/jobs/search-results/?' + q.toString();
};

// ---- filters from profile.search.filter ----
const toRe = (s, def, name) => {
  if (s === undefined || s === null || s === '') return def;
  try { return new RegExp(s, 'i'); } catch (e) { throw new Error(`profile.search.filter.${name} is not a valid pattern: ${e.message}`); }
};
function filtersFor(p) {
  const f = ((p && p.search) || {}).filter || {};
  const n = (v) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    goodTitle: toRe(f.goodTitle, /./, 'goodTitle'),
    badTitle: toRe(f.badTitle, /(?!)/, 'badTitle'),
    coreStack: toRe(f.coreStack, null, 'coreStack'),
    maxYears: n(f.maxYears),
  };
}
// For other scripts that only need the title filters (read-only use, so the example profile is accepted here; the
// runner below loads your profile strictly).
const F0 = filtersFor(loadProfile({ allowExample: true }));
const GOOD_TITLE = F0.goodTitle;
const BAD_TITLE = F0.badTitle;

// ---- place filter ----
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordIn = (w, text) => new RegExp(`(?<![a-z])${esc(w)}(?![a-z])`, 'i').test(text);
// Spellings of one city, so "Bangalore" on a card matches "Bengaluru" in your profile.
const CITY_ALIASES = [['bengaluru', 'bangalore'], ['gurugram', 'gurgaon'], ['hyderabad', 'secunderabad'], ['mumbai', 'bombay'], ['chennai', 'madras'], ['kochi', 'cochin'], ['mysuru', 'mysore'], ['mangaluru', 'mangalore'], ['thiruvananthapuram', 'trivandrum'], ['visakhapatnam', 'vizag'], ['delhi', 'new delhi'], ['kolkata', 'calcutta'], ['vadodara', 'baroda'], ['puducherry', 'pondicherry']];
const cityWords = (...names) => {
  const out = new Set();
  for (const n of names.flat().filter(Boolean)) {
    const w = String(n).toLowerCase().split(',')[0].trim();
    if (!w) continue;
    out.add(w);
    for (const g of CITY_ALIASES) if (g.includes(w)) g.forEach((x) => out.add(x));
  }
  return [...out];
};
const FOREIGN = /united states|\busa?\b|\bu\.s\.|canada|united kingdom|\buk\b|england|london|europe|germany|netherlands|france|spain|poland|ireland|australia|singapore|dubai|\buae\b|philippines|mexico|brazil|latam|emea|apac/i;

// null when a card's location fits the profile, else the reason to skip it. In: your city (and its spellings), a city in
// location.relocateTo (unless willingToRelocate is false), a country-only location of your country ("India (On-site)"),
// and remote jobs when location.remoteOk is not false. Out: another country, any other named place, and on-site / hybrid
// jobs when officeOk / hybridOk is false.
function placeCheck(loc, p) {
  const l = String(loc || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!l) return null;
  const c = (p && p.contact) || {}, L = (p && p.location) || {}, auth = (p && p.authorization) || {};
  const homes = [...new Set([c.country, ...(auth.countries || [])].filter(Boolean).map((x) => String(x).toLowerCase().trim()))];
  const homeNamed = homes.some((h) => wordIn(h, l));
  if (!homeNamed && FOREIGN.test(l)) return `another country (${loc})`;
  if (/\bremote\b/.test(l)) return L.remoteOk === false ? 'remote job, and location.remoteOk is false' : null;
  if (/\bon-?site\b/.test(l) && L.officeOk === false) return 'on-site job, and location.officeOk is false';
  if (/\bhybrid\b/.test(l) && L.hybridOk === false) return 'hybrid job, and location.hybridOk is false';
  if (cityWords(c.city, c.cityAliases || []).some((w) => wordIn(w, l))) return null;
  if (L.willingToRelocate !== false && cityWords(L.relocateTo || []).some((w) => wordIn(w, l))) return null;
  if (homes.some((h) => l.startsWith(h))) return null; // country only, no city named
  return `location ${String(loc).slice(0, 40)} is neither your city nor in location.relocateTo`;
}

// Your own answer for a checkbox, from profile.answers (same entries the answer engine uses: "match" pattern and an
// optional "company" pattern). 'yes' (tick it), 'no' (leave it) or null (no answer: the job is left for you).
function ownCheckboxAnswer(p, text, company) {
  for (const a of (p && p.answers) || []) {
    if (!a || !a.match || a.answer === undefined) continue;
    try {
      if (a.company && !new RegExp(a.company, 'i').test(String(company || ''))) continue;
      if (!new RegExp(a.match, 'i').test(text)) continue;
    } catch (e) { continue; }
    const v = String(a.answer).trim().toLowerCase();
    if (/^(yes|true|tick|ticked|agree|i agree|accept|i accept|confirm|confirmed)$/.test(v)) return 'yes';
    if (/^(no|false|untick|leave|leave it|disagree)$/.test(v)) return 'no';
    return null;
  }
  return null;
}

// ---- reading the Easy Apply dialog ----
const readStepRaw = (page) => page.evaluate(() => {
  const dlg = [...document.querySelectorAll('dialog')].find((d) => d.open && /Apply to|application/i.test(d.querySelector('h2')?.textContent || ''));
  if (!dlg) return null;
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  // LinkedIn often renders an EMPTY <label for> (it is only the visual circle/box) and puts the wording in aria-label.
  const lab = (i) => { const l = i.id ? dlg.querySelector(`label[for="${CSS.escape(i.id)}"]`) : null; return clean(l ? l.textContent : '') || clean(i.getAttribute('aria-label')); };
  // Text of one option of a radio/checkbox group: its own label, else the text of the largest ancestor holding only this input.
  const optText = (r, group) => {
    const l = r.id ? dlg.querySelector(`label[for="${CSS.escape(r.id)}"]`) : null;
    const lt = clean(l ? l.textContent : '');
    if (lt) return lt;
    let node = r.parentElement, best = '';
    while (node && node !== dlg) { if (group.some((o) => o !== r && node.contains(o))) break; const t = clean(node.innerText); if (t) best = t; node = node.parentElement; }
    return best;
  };
  const items = [];
  const groups = new Map();
  for (const r of dlg.querySelectorAll('input[type="radio"]')) { const key = r.closest('fieldset') || r.name; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(r); }
  for (const radios of groups.values()) {
    const fsEl = radios[0].closest('fieldset');
    const options = radios.map((r) => ({ id: r.id, label: optText(r, radios) }));
    // question: <legend>, else the aria-label shared by the radios, else the text just above the group
    let q = clean(fsEl && fsEl.querySelector('legend') ? fsEl.querySelector('legend').textContent : '');
    const aria = clean(radios[0].getAttribute('aria-label'));
    if (!q && aria && !options.some((o) => o.label === aria)) q = aria;
    if (!q && fsEl && fsEl.previousElementSibling) q = clean(fsEl.previousElementSibling.innerText);
    const sel = radios.find((r) => r.checked);
    items.push({ kind: 'radio', q, options, value: sel ? optText(sel, radios) : '', unlabeled: !q || options.some((o) => !o.label) });
  }
  for (const s of dlg.querySelectorAll('select')) if (vis(s)) items.push({ kind: 'select', q: lab(s), id: s.id, options: [...s.options].map((o) => ({ label: o.textContent.trim(), value: o.value })), value: s.selectedIndex > -1 ? s.options[s.selectedIndex].textContent.trim() : '' });
  for (const i of dlg.querySelectorAll('input[type="text"], input[type="tel"], input[type="number"], input[type="email"], textarea, input:not([type])')) if (vis(i)) items.push({ kind: 'text', q: lab(i), id: i.id, value: i.value, inputType: i.type, required: !!(i.required || i.getAttribute('aria-required') === 'true') });
  const allBoxes = [...dlg.querySelectorAll('input[type="checkbox"]')];
  // option text of a checkbox whose <label for> is empty (the text sits in a sibling element): the text of the largest
  // ancestor that holds no other checkbox
  const boxText = (c) => {
    let node = c.parentElement, best = '';
    while (node && node !== dlg) { if (allBoxes.some((o) => o !== c && node.contains(o))) break; const t = clean(node.innerText); if (t) best = t; node = node.parentElement; }
    return best.slice(0, 160);
  };
  for (const c of allBoxes) {
    const fsEl = c.closest('fieldset');
    const legend = clean(fsEl && fsEl.querySelector('legend') ? fsEl.querySelector('legend').textContent : '');
    const around = clean(fsEl ? `${fsEl.previousElementSibling ? fsEl.previousElementSibling.innerText : ''} ${fsEl.innerText}` : (c.parentElement && c.parentElement.parentElement ? c.parentElement.parentElement.innerText : ''));
    items.push({ kind: 'checkbox', q: lab(c), opt: boxText(c), legend, around: around.slice(0, 300), id: c.id, value: c.checked, required: c.required || c.getAttribute('aria-required') === 'true' || /\*\s*$/.test(legend) || /\*/.test(around.slice(0, 300)) });
  }
  const buttons = [...dlg.querySelectorAll('button')].filter(vis).map((b) => ((b.textContent || '').replace(/\s+/g, ' ').trim() || b.getAttribute('aria-label') || ''));
  const errors = [...dlg.querySelectorAll('[role="alert"], [id*="error"], [class*="error"]')].filter(vis).map((e) => e.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const rawGroups = [...dlg.querySelectorAll('fieldset, [role="radiogroup"], [role="group"]')].map((f) => f.outerHTML.replace(/\s+/g, ' ').slice(0, 1500));
  return { rawGroups, fullText: dlg.innerText.replace(/\n+/g, ' | ').slice(0, 6000), title: (dlg.querySelector('h2')?.textContent || '').trim(), heading: (dlg.querySelector('h3')?.textContent || '').trim(), progress: (dlg.innerText.match(/\d+\/\d+ pages/) || [''])[0], items, hasFile: !!dlg.querySelector('input[type="file"]'), buttons: [...new Set(buttons)], errors: [...new Set(errors)].slice(0, 4), text: dlg.innerText.replace(/\n+/g, ' | ').slice(0, 700) };
});

// A box labelled with nothing but a skill name, inside a row of "How many years of work experience do you have with X?"
// boxes, asks for years of that skill. It is read as that standard question only when the same step holds such years
// boxes and the profile has a figure for the skill; anything else stays as it is (and blocks if it has no answer).
const relabel = (step) => {
  if (!step || !step.items) return step;
  const inYearsSeries = step.items.filter((x) => x.kind === 'text' && /how many years of work experience do you have with/i.test(x.q || '')).length >= 2;
  for (const it of step.items) {
    if (it.kind !== 'text' || !inYearsSeries || !it.q) continue;
    const bare = it.q.replace(/[\s,;:.*?]+$/g, '').trim();
    if (!bare || bare.length > 40 || /\b(how|what|which|years?|rate|rating|scale|ctc|salary|notice|experience|many|much|when|expected|current|number)\b/i.test(bare)) continue;
    const asQ = `How many years of work experience do you have with ${bare}?`;
    const d = liDecide(asQ, [], 'text');
    if (d && d.text) { it.labelShown = it.q; it.q = asQ; }
  }
  return step;
};
const readStep = async (page) => relabel(await readStepRaw(page));

async function discard(page) {
  const x = page.locator('dialog[open] button[aria-label="Dismiss"]').first();
  if (await x.count()) { await x.click().catch(() => {}); await sleep(1500); }
  const d = page.getByRole('button', { name: /^Discard$/ }).first();
  if (await d.count()) { await d.click().catch(() => {}); await sleep(1200); }
}

// The job cards of a result list: { id: "title|company" (lower case), title, company, loc, easy, applied }.
const cardsOnPage = (page) => page.evaluate(() => {
  const out = []; const seen = new Set();
  for (const el of document.querySelectorAll('main [role="button"]')) {
    const lines = (el.innerText || '').split('\n').map((x) => x.trim()).filter((x) => x && x !== '·');
    if (lines.length < 3 || !lines.some((l) => /ago$|Easy Apply|applicant/i.test(l))) continue;
    const title = lines[0].replace(/^Selected,\s*/i, '').replace(/\s*\(Verified job\)$/i, '').trim();
    const rest = lines.slice(1).filter((l) => l.replace(/\s*\(Verified job\)$/i, '').trim() !== title);
    const id = `${title}|${rest[0] || ''}`.toLowerCase();
    if (!title || seen.has(id)) continue; seen.add(id);
    out.push({ id, title, company: rest[0] || '', loc: rest[1] || '', easy: lines.some((l) => /Easy Apply/i.test(l)), applied: lines.some((l) => /^Applied/i.test(l)) });
  }
  return out;
});
// Scroll a card into view and return its box (or null when it is gone).
const cardBox = (page, id) => page.evaluate((id) => {
  for (const el of document.querySelectorAll('main [role="button"]')) {
    const lines = (el.innerText || '').split('\n').map((x) => x.trim()).filter((x) => x && x !== '·');
    if (lines.length < 3) continue;
    const title = lines[0].replace(/^Selected,\s*/i, '').replace(/\s*\(Verified job\)$/i, '').trim();
    const rest = lines.slice(1).filter((l) => l.replace(/\s*\(Verified job\)$/i, '').trim() !== title);
    if (`${title}|${rest[0] || ''}`.toLowerCase() === id) { el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }
  }
  return null;
}, id);

// The detail pane (right of the result list) of the selected job: its "About the job" text and whether its heading is
// this title. The pane starts at about 42% of the window width; list titles sit far left of that.
const readPane = (page, title) => page.evaluate((title) => {
  const main = document.querySelector('main'); const t = main ? main.innerText : '';
  const i = t.indexOf('About the job');
  const norm = (s) => s.replace(/\s*\(Verified job\)\s*$/i, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const heads = main ? [...main.querySelectorAll('h1, h2, a, p, span')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.x > innerWidth * 0.40 && r.y < 420 && e.children.length < 3; }).map((e) => norm(e.innerText || '')) : [];
  const a = [...document.querySelectorAll('a[aria-label="Apply on company website"], a[href*="/safety/go/"]')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.x > innerWidth * 0.40; })[0];
  return { about: i > -1 ? t.slice(i, i + 6000) : '', titleShown: heads.includes(norm(title)), href: a ? a.getAttribute('href') : '', jobId: (location.href.match(/currentJobId=(\d+)/) || [])[1] || '' };
}, title);

// Lowest "N years" figure in a job text (null when none).
const minYearsIn = (text) => {
  const yrs = [...String(text || '').matchAll(/(\d{1,2})\s*(?:\+|-\s*\d{1,2}|to\s*\d{1,2})?\s*\+?\s*years?/gi)].map((m) => Number(m[1])).filter((n) => n > 0 && n < 20);
  return yrs.length ? Math.min(...yrs) : null;
};

module.exports = { cardsOnPage, cardBox, readPane, minYearsIn, GOOD_TITLE, BAD_TITLE, GEO, geoIdFor, profileSearches, searchUrl, filtersFor, placeCheck, cityWords, ownCheckboxAnswer };

// ======================================================================================================================
if (require.main === module) (async () => {
  const profile = loadProfile(); setProfile(profile);
  const argNum = (n, d) => { const i = process.argv.indexOf(n); return i > -1 && Number.isFinite(Number(process.argv[i + 1])) ? Number(process.argv[i + 1]) : d; };
  const argStr = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').slice(k.length + 3).trim();
  const DRY = process.argv.includes('--dry');
  const ONLY = argStr('only').toLowerCase();
  const KW = argStr('kw');
  const JOB = argStr('job');
  const SET = argNum('--set', 0);
  const MAX_APPLY = argNum('--max-apply', settings.limits.linkedinApply);
  const MAX_VIEW = argNum('--max-view', settings.limits.linkedinView);
  const UPLOAD_RESUME = process.argv.includes('--upload-resume');
  const F = filtersFor(profile);
  const LOG = dataFile('linkedin-log.json');
  const shot = (name) => dataFile('shots', name);

  // The resume: its file name must show on the review page before Submit is pressed.
  const RESUME = resumePath(profile);
  if (RESUME && !fs.existsSync(RESUME)) throw new Error(`Resume not found at ${RESUME}. Fix RESUME_PATH in .env (or resume.path in profile.json).`);
  const RESUME_NAME = RESUME ? path.basename(RESUME) : '';
  if (!RESUME) console.log('No resume set (RESUME_PATH in .env): every job with a resume step will be left for you.');

  if (JOB && !ONLY) throw new Error('--job=<id> needs --only=<part of the title or company> as well.');
  const SEARCHES = KW ? [{ set: 0, label: `custom: ${KW}`, keywords: KW, location: 'India', geoId: GEO.India }] : profileSearches(profile, SET);
  if (!SEARCHES.length) throw new Error(SET ? `No search in profile.search.linkedin has "set": ${SET}.` : 'profile.search.linkedin is empty: add your searches first.');

  guard.refuseIfStopped();

  const log = readJson(LOG, []);
  // A job is "done" once tried for real. An older entry flagged retry:true (reopened with linkedin/reopen.js after you
  // added the missing answer) is open again until a later attempt is logged for the same id. A row that ended because
  // LinkedIn was stopped (STOPPED: ...) does not count as tried.
  const done = new Set();
  for (const l of log) { if (l.dry || /^(DRY|STOPPED)/.test(l.status || '')) continue; if (l.retry) done.delete(l.id); else done.add(l.id); }
  // The same role posted again under a new requisition code is not a new job: same company + same title without
  // bracketed codes, applied in the last 30 days = skip. A different title at the same company is still a new job.
  const roleKey = (company, title) => `${String(company || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}|${String(title || '').toLowerCase().replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim()}`;
  const appliedRoles = new Map();
  for (const l of log) if ((l.status === 'APPLIED' || /^SUBMITTED/.test(l.status || '')) && Date.now() - new Date(l.at).getTime() < 30 * 864e5) appliedRoles.set(roleKey(l.company, l.title), (l.at || '').slice(0, 10));

  // checkbox helpers (questions are matched on the wording around the box)
  const normCo = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(pvt|private|ltd|limited|inc|llc|llp|corp|corporation|co|company)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const employers = [(profile.work || {}).currentCompany, ...((profile.work || {}).pastEmployers || [])].map(normCo).filter((x) => x.length >= 2);
  const PERSONAL = /first name|last name|phone|email|location|city|country code|resume/i;
  const IS_QUESTION = /how many years|years of|salary|ctc|notice|how soon|rate your|scale of|\?\s*\*?$/i;
  const AI_CONSENT = /\b(ai|artificial intelligence)\b|automated decision|\badmt\b|\baedt\b/i;
  const CERTIFY = /\bi certify\b|true and correct|true, correct/i;
  const CONSENT = /terms|privacy|data protection|consent|i agree|do you agree|acknowledg|have you read|i understand\b.{0,80}\b(resume|career profile)/i;
  const NOT_CONSENT = /market|newsletter|promot|subscribe|job alerts?|third.?part|whatsapp|\bsms\b/i;

  const { browser, ctx } = await attach();
  let page = ctx.pages().find((p) => /linkedin\.com/.test(p.url()));
  if (!page) page = await ctx.newPage();
  await page.bringToFront();
  let applied = 0, viewed = 0, uploaded = false, stop = '';

  outer: for (const s of SEARCHES) {
    const resp = await page.goto(searchUrl(s, { jobId: JOB }), { waitUntil: 'domcontentloaded', timeout: 60000 });
    await pause(4500, 6500);
    stop = await guard.checkPage(page, resp);
    if (stop) break;
    for (let i = 0; i < 10; i++) { await page.mouse.move(rand(250, 420), rand(380, 620)); await page.mouse.wheel(0, rand(450, 750)); await sleep(rand(600, 1000)); }
    let cards = (await cardsOnPage(page)).filter((c) => c.easy && !c.applied && F.goodTitle.test(c.title) && !F.badTitle.test(c.title) && (ONLY ? c.id.includes(ONLY) : !done.has(c.id)));
    if (JOB) { // pinned mode: exactly the job of that id, described by its own latest log row
      const row = [...log].reverse().find((l) => !l.dry && l.id.includes(ONLY) && String(l.url || '').includes(`/jobs/view/${JOB}/`));
      cards = row && !log.some((l) => l.id === row.id && l.status === 'APPLIED') ? [{ id: row.id, title: row.title, company: row.company, loc: row.loc, easy: true, applied: false, pinned: true }] : [];
    }
    console.log(`\n[${s.label}] candidates on page: ${cards.length}`);
    for (const c of cards) {
      if (applied >= MAX_APPLY) { stop = 'apply cap reached'; break outer; }
      if (viewed >= MAX_VIEW) { stop = 'view cap reached'; break outer; }
      viewed++; done.add(c.id);
      const entry = { id: c.id, title: c.title, company: c.company, loc: c.loc, search: s.label, at: new Date().toISOString(), qa: [] };
      setCompany(c.company, c.title);
      if (DRY) entry.dry = true; // a dry attempt never marks the job as tried
      try {
        const idBefore = (page.url().match(/currentJobId=(\d+)/) || [])[1] || '';
        if (!c.pinned) { // a pinned job (--job=) is already open in the detail pane: there is no card to click
          let b = await cardBox(page, c.id);
          if (!b) { entry.status = 'CARD_GONE'; throw new Error('skip'); }
          await sleep(900);
          b = await cardBox(page, c.id);
          // click the left part of the title line: the middle of the card can hold a badge icon
          await page.mouse.move(b.x + 110, b.y + 22, { steps: rand(10, 18) });
          await page.mouse.click(b.x + 110, b.y + 22);
          await pause(2500, 4000);
        }
        // The detail pane can load late. Wait until the URL carries a job id, the pane shows "About the job" and the
        // pane's own heading is this card's title; otherwise the text read would belong to another job.
        let pane = { about: '', titleShown: false }; let jobId = '';
        for (let k = 0; k < 12; k++) {
          pane = await readPane(page, c.title);
          jobId = pane.jobId;
          if (jobId && pane.about && pane.titleShown) break;
          await sleep(1200);
        }
        entry.url = jobId ? `https://www.linkedin.com/jobs/view/${jobId}/` : page.url().slice(0, 120);
        if (c.pinned && jobId !== JOB) pane.titleShown = false; // the pane must show the pinned id itself, not a neighbour
        entry.selected = { idBefore, jobId, titleShown: pane.titleShown };
        if (!pane.titleShown) {
          const why = await guard.checkPage(page);
          if (why) { stop = why; entry.status = 'STOPPED: ' + why; throw new Error('skip'); }
          entry.status = 'CARD_NOT_SELECTED'; entry.retry = true; await page.screenshot({ path: shot('linkedin-not-selected.png') }).catch(() => {}); throw new Error('skip');
        }
        const about = pane.about;
        entry.minYears = minYearsIn(about);
        if (!about) { entry.status = 'NO_DESCRIPTION'; entry.retry = true; throw new Error('skip'); }
        if (F.coreStack && !F.coreStack.test(about + ' ' + c.title)) { entry.status = 'SKIPPED: description does not mention your core stack (search.filter.coreStack)'; throw new Error('skip'); }
        const off = offStackJd(about);
        if (off) { entry.status = `SKIPPED: off-stack job ("${off.slice(0, 40)}")`; throw new Error('skip'); }
        if (F.maxYears !== null && entry.minYears !== null && entry.minYears > F.maxYears) { entry.status = `SKIPPED: asks for ${entry.minYears}+ years`; throw new Error('skip'); }
        if (appliedRoles.has(roleKey(c.company, c.title))) { entry.status = `SKIPPED: same role already applied on ${appliedRoles.get(roleKey(c.company, c.title))} (new posting code only)`; throw new Error('skip'); }
        const place = placeCheck(c.loc, profile);
        if (place) { entry.status = `SKIPPED: ${place}`; throw new Error('skip'); }
        await page.mouse.wheel(0, rand(300, 600)); await pause(1500, 3000); await page.mouse.wheel(0, -1200); await pause(600, 1200);
        // the Easy Apply button of the detail pane = the right-most one
        const btns = page.locator('main button, main a').filter({ hasText: /^\s*Easy Apply\s*$/ });
        let best = null;
        for (let i = 0; i < await btns.count(); i++) { const bb = await btns.nth(i).boundingBox(); if (bb && (!best || bb.x > best.x)) best = bb; }
        if (!best) { entry.status = 'NO_EASY_APPLY_BUTTON'; throw new Error('skip'); }
        await page.mouse.move(best.x + best.width / 2, best.y + best.height / 2, { steps: rand(10, 18) });
        await page.mouse.click(best.x + best.width / 2, best.y + best.height / 2);
        await pause(3500, 5000);
        let step = await readStep(page);
        if (!step) {
          const why = await guard.checkPage(page); // e.g. a daily Easy Apply limit message instead of the form
          if (why) { stop = why; entry.status = 'STOPPED: ' + why; throw new Error('skip'); }
          entry.status = 'FORM_DID_NOT_OPEN'; throw new Error('skip');
        }

        for (let n = 0; n < 9; n++) {
          step = await readStep(page);
          if (!step) break;
          (entry.steps = entry.steps || []).push(`${step.progress} ${step.heading}`.trim());
          if (DRY && step.rawGroups.length) (entry.raw = entry.raw || []).push(...step.rawGroups); // markup of grouped controls, for diagnosis
          // resume step: make sure your current PDF is the one attached
          const resumeStep = /resume/i.test(step.heading + ' ' + step.text) && (step.hasFile || step.buttons.some((b) => /upload resume/i.test(b)));
          if (RESUME && !uploaded && resumeStep && !UPLOAD_RESUME && (step.fullText || step.text || '').includes(RESUME_NAME)) {
            // LinkedIn keeps uploaded resumes and preselects the last one: a file of the same name is not uploaded again
            uploaded = true;
            entry.resume = 'saved resume listed, not uploaded again';
          }
          if (RESUME && !uploaded && resumeStep) {
            if (step.hasFile) {
              await page.locator('dialog[open] input[type="file"]').first().setInputFiles(RESUME);
            } else { // the button opens the system file picker; hand the file to that picker
              const [chooser] = await Promise.all([
                page.waitForEvent('filechooser', { timeout: 8000 }).catch(() => null),
                page.locator('dialog[open] button, dialog[open] label').filter({ hasText: /upload resume/i }).first().click(),
              ]);
              if (chooser) await chooser.setFiles(RESUME);
            }
            await pause(4000, 6000); uploaded = true;
            step = await readStep(page);
            entry.resume = (step ? step.fullText || step.text || '' : '').includes(RESUME_NAME) ? 'current PDF uploaded and listed' : 'upload attempted';
          }
          let blocker = null;
          // Pressing a radio/checkbox can re-render the form and give the controls new ids. So after each press the step
          // is read again and the remaining items are taken from the fresh read; `handled` holds the questions already
          // dealt with, so nothing is answered or logged twice.
          const handled = new Set();
          const reread = async () => { await pause(400, 900); const fresh = await readStep(page); if (fresh) { step = fresh; return true; } return false; };
          const tick = async (it, qText, note) => {
            if (!(await setChecked(page, it.id, (entry.clicks = entry.clicks || []), { kind: 'checkbox', q: it.q }))) return false;
            entry.qa.push({ q: String(qText || '').trim().slice(0, 160), a: note });
            return true;
          };
          let rescan = true;
          while (rescan && !blocker) {
            rescan = false;
            for (const it of (step ? step.items : [])) {
              // A form can show the same question twice. The n-th field with one wording is its own item; the order of
              // the fields does not change when the form re-renders.
              const base = `${it.kind}|${it.q || it.around || it.id}`;
              const nth = step.items.filter((o) => `${o.kind}|${o.q || o.around || o.id}` === base).indexOf(it);
              const key = nth > 0 ? `${base}|#${nth}` : base;
              if (handled.has(key)) continue;
              handled.add(key);
              if (it.kind === 'checkbox') {
                const about = `${it.legend} ${it.q}`.trim();
                const full = `${about} ${it.opt || ''} ${it.around || ''}`.replace(/\s+/g, ' ').trim();
                // "Follow <company>" is ticked by default: untick it
                if (/follow/i.test(about) && it.value) { await page.locator(`dialog[open] label[for="${it.id}"]`).first().click().catch(() => {}); entry.unfollowed = true; if (await reread()) { rescan = true; break; } continue; }
                // Consent to AI / automated screening of the application, and "I certify that all information is true":
                // ticked only when profile.answers holds your answer for it; otherwise the job is left for you.
                const special = !it.value && AI_CONSENT.test(full) ? 'consent to AI / automated screening of the application' : !it.value && CERTIFY.test(full) ? 'certification that the application is true and correct' : '';
                if (special) {
                  const own = ownCheckboxAnswer(profile, full, c.company);
                  if (own === 'yes') {
                    if (!(await tick(it, it.legend || it.q || it.around, 'ticked (your answer in profile.answers)'))) { blocker = { question: full.slice(0, 200), options: [], why: `could not tick the ${special} checkbox` }; break; }
                    if (await reread()) { rescan = true; break; }
                    continue;
                  }
                  if (own === 'no' && !it.required) { entry.qa.push({ q: full.slice(0, 160), a: 'left unticked (your answer in profile.answers)' }); continue; }
                  blocker = { question: full.slice(0, 200), options: [], why: own === 'no' ? `${special}: required, and your answer in profile.answers is No` : `${special}: add an answer to profile.answers to allow it` };
                  break;
                }
                // "Do you currently or have you previously worked at <company> (select all that apply)": when the
                // question names none of your employers, the "Not applicable" / "None" box is ticked and every
                // "I work / worked at X" box stays empty.
                const groupQ = `${it.legend || ''} ${it.around || ''}`;
                const optLabel = (it.q || it.opt || '').trim();
                if (/\b(currently|previously|ever)\b.{0,40}\b(work|worked|employed)\b.{0,10}\b(at|for|by)\b/i.test(groupQ) && !employers.some((e) => wordIn(e, normCo(groupQ)))) {
                  if (/^(not applicable|none( of (the|these) (above|options))?|n\/a)$/i.test(optLabel)) {
                    if (!it.value) {
                      if (!(await tick(it, it.legend || groupQ, optLabel))) { blocker = { question: groupQ.trim().slice(0, 200), options: [], why: `could not tick "${optLabel}"` }; break; }
                      if (await reread()) { rescan = true; break; }
                    }
                    continue;
                  }
                  if (optLabel && !it.value) continue; // "I work / worked at X": not true for you, left empty
                }
                // Terms / privacy-policy consent: ticked when profile.consent.tickPrivacyTerms is true. Marketing,
                // newsletter and data-sharing boxes are never ticked.
                if (CONSENT.test(full) && !NOT_CONSENT.test(`${about} ${it.opt || ''}`)) {
                  if (!it.value) {
                    if (!(profile.consent || {}).tickPrivacyTerms) {
                      if (it.required) { blocker = { question: full.slice(0, 200), options: [], why: 'terms / privacy consent, and profile.consent.tickPrivacyTerms is not true' }; break; }
                      continue;
                    }
                    if (!(await tick(it, it.legend || it.q || it.around, 'ticked (consent)'))) { blocker = { question: (it.around || about).trim().slice(0, 200), options: [], why: 'could not tick the consent checkbox' }; break; }
                    if (await reread()) { rescan = true; break; }
                  }
                  continue;
                }
                if (it.required && !it.value) { blocker = { question: (about || it.around || '').slice(0, 200), options: [], why: 'required checkbox that is not a terms/privacy consent' }; break; }
                continue;
              }
              const filled = it.kind === 'radio' ? !!it.value : it.kind === 'select' ? (it.value && !/^select an option$/i.test(it.value)) : String(it.value || '').trim() !== '';
              const opts = (it.options || []).map((o) => o.label).filter((l) => l && !/^select an option$/i.test(l));
              if (filled) {
                // LinkedIn pre-fills answers you saved on earlier applications. Every prefilled ANSWER TO A QUESTION is
                // checked against your profile: replaced when it differs, and the job is left when the profile has no
                // answer at all. Contact fields LinkedIn fills from your account are kept.
                const isQuestion = it.kind !== 'text' || IS_QUESTION.test(it.q);
                const personal = PERSONAL.test(it.q);
                if (isQuestion && !personal && it.q) {
                  const d0 = liDecide(it.q, opts, it.kind);
                  const want = d0 ? (it.kind === 'text' ? d0.text : d0.pick) : null;
                  if (!want) { blocker = { question: it.q, options: opts, why: `prefilled "${String(it.value).slice(0, 40)}" from earlier saved answers; your profile has no answer for this question` }; break; }
                  if (String(it.value).trim() !== want) {
                    if (it.kind === 'text') {
                      const inp = page.locator(`dialog[open] [id="${it.id}"]`).first();
                      await inp.click(); await page.keyboard.press('Control+A'); await page.keyboard.type(want, { delay: rand(70, 130) });
                    } else if (it.kind === 'select') {
                      await page.locator(`dialog[open] select[id="${it.id}"]`).first().selectOption({ label: want });
                    } else {
                      const o = it.options.find((x) => x.label === want);
                      if (!o || !(await setChecked(page, o.id, (entry.clicks = entry.clicks || []), { kind: 'radio', q: it.q, label: want }))) { blocker = { question: it.q, options: opts, why: 'could not change the prefilled answer' }; break; }
                    }
                    await pause(400, 900);
                    entry.qa.push({ q: it.q, a: want, replaced: String(it.value) });
                    if (it.kind === 'radio' && (await reread())) { rescan = true; break; }
                  } else entry.qa.push({ q: it.q, a: it.value, prefilled: true, confirmed: true });
                  continue;
                }
                if (it.kind === 'radio' && !it.q) { blocker = { question: '(a selected option whose question could not be read)', options: opts, why: 'unreadable question' }; break; }
                if (!personal) entry.qa.push({ q: it.q, a: it.value, prefilled: true });
                continue;
              }
              if (!it.q) { if (it.kind === 'radio') { blocker = { question: '(a Yes/No question that could not be read)', options: opts, why: 'unreadable question' }; break; } continue; }
              const d = liDecide(it.q, opts, it.kind);
              if (!d && it.kind === 'text' && it.required === false) continue; // optional free-text field with no answer: left empty
              if (!d || (it.kind !== 'text' && !d.pick) || (it.kind === 'text' && !(d.text || d.pick))) { blocker = { question: it.q, options: opts, why: 'your profile has no answer for this question' }; break; }
              if (it.kind === 'text') {
                const inp = page.locator(`dialog[open] [id="${it.id}"]`).first();
                await inp.click(); await page.keyboard.type(String(d.text || d.pick), { delay: rand(70, 130) }); await pause(400, 900);
                entry.qa.push({ q: it.q, a: d.text || d.pick });
              } else if (it.kind === 'select') {
                await page.locator(`dialog[open] select[id="${it.id}"]`).first().selectOption({ label: d.pick }); await pause(400, 900);
                entry.qa.push({ q: it.q, a: d.pick });
              } else {
                const o = it.options.find((x) => x.label === d.pick);
                if (!o || !(await setChecked(page, o.id, (entry.clicks = entry.clicks || []), { kind: 'radio', q: it.q, label: d.pick }))) { blocker = { question: it.q, options: opts, why: 'could not select the answer' }; break; }
                entry.qa.push({ q: it.q, a: d.pick });
                if (await reread()) { rescan = true; break; }
              }
            }
          }
          if (blocker) {
            // Also note every OTHER question on this step that has no answer, so you can answer all of them at once.
            // Nothing is filled here.
            entry.alsoUnknown = (step ? step.items : [])
              .filter((x) => x.kind !== 'checkbox' && x.q && x.q !== blocker.question)
              .filter((x) => !PERSONAL.test(x.q))
              .filter((x) => x.kind !== 'text' || IS_QUESTION.test(x.q))
              .filter((x) => { const o = (x.options || []).map((y) => y.label).filter((l) => l && !/^select an option$/i.test(l)); const dd = liDecide(x.q, o, x.kind); return !dd || (x.kind !== 'text' && !dd.pick); })
              .map((x) => ({ question: x.q, options: (x.options || []).map((y) => y.label).filter((l) => l && !/^select an option$/i.test(l)) }));
            // keep the context of the field that blocked: a bare label does not always say what is asked
            const bi = (step ? step.items : []).find((x) => x.q === blocker.question && x.id);
            if (bi) entry.blockerContext = await page.evaluate((id) => { const el = document.getElementById(id); if (!el) return null; el.scrollIntoView({ block: 'center' }); let n = el; for (let k = 0; k < 4 && n.parentElement; k++) n = n.parentElement; return { id: id.slice(-70), type: el.type || el.tagName, inputmode: el.getAttribute('inputmode'), placeholder: el.placeholder || '', required: !!(el.required || el.getAttribute('aria-required') === 'true'), around: n.innerText.replace(/\s+/g, ' ').trim().slice(0, 500) }; }, bi.id).catch(() => null);
            await sleep(500);
            await page.screenshot({ path: shot('linkedin-blocked.png') }).catch(() => {});
            entry.status = 'UNANSWERED'; entry.blocker = blocker; break;
          }
          // Last check before moving on: every radio answered on this step must still show the chosen option.
          {
            const chk = await readStep(page);
            const wrong = chk ? entry.qa.filter((a) => !a.prefilled || a.confirmed).map((a) => { const it = chk.items.find((x) => x.kind === 'radio' && x.q === a.q); return it && it.value !== a.a ? `${a.q.slice(0, 80)} shows "${it.value}" instead of "${a.a}"` : null; }).filter(Boolean) : [];
            if (wrong.length) { entry.status = 'UNANSWERED'; entry.blocker = { question: wrong[0], options: [], why: 'the form does not show the answer that was chosen' }; break; }
          }
          const after = await readStep(page);
          if (!after) { entry.status = 'FORM_CLOSED'; break; }
          const primary = ['Submit application', 'Review', 'Next', 'Continue'].find((t) => after.buttons.includes(t));
          if (!primary) { entry.status = 'NO_NEXT_BUTTON'; entry.buttons = after.buttons; break; }
          if (primary === 'Submit application') {
            entry.review = after.fullText || after.text; // everything the review page lists, i.e. exactly what gets sent
            // The resume that goes out must be yours: when no upload was done, another saved resume could be the selected
            // one, so the review page has to name your file.
            if (/\bresume\b/i.test(entry.review) && (!RESUME_NAME || !entry.review.includes(RESUME_NAME))) {
              entry.status = 'UNANSWERED';
              entry.blocker = { question: '(resume on the review page)', options: [], why: RESUME_NAME ? `the review page does not show ${RESUME_NAME}; another saved resume may be selected` : 'no resume set (RESUME_PATH in .env), so the resume on the review page cannot be checked' };
              break;
            }
            if (DRY) { entry.status = 'DRY: reached Submit, not pressed'; break; }
            await pause(1200, 2500);
            await page.locator('dialog[open] button').filter({ hasText: /^\s*Submit application\s*$/ }).first().click();
            let sent = false;
            // the confirmation is a dialog at the END of the document, so search the open dialogs, not the top of the page
            for (let k = 0; k < 14; k++) { await sleep(1000); if (await page.evaluate(() => [...document.querySelectorAll('dialog[open], [role="dialog"]')].some((d) => /application (was )?sent|your application was sent|application submitted/i.test(d.innerText || '')))) { sent = true; break; } }
            entry.status = sent ? 'APPLIED' : 'SUBMITTED_NO_CONFIRMATION';
            applied++; // Submit was pressed either way, so it counts toward the cap; linkedin/verify.js settles the status
            appliedRoles.set(roleKey(c.company, c.title), new Date().toISOString().slice(0, 10));
            await sleep(1500);
            const doneBtn = page.locator('button').filter({ hasText: /^\s*(Done|Not now)\s*$/ }).first();
            if (await doneBtn.count()) await doneBtn.click().catch(() => {});
            else { const x = page.locator('dialog[open] button[aria-label="Dismiss"]').first(); if (await x.count()) await x.click().catch(() => {}); }
            const why = await guard.checkPage(page);
            if (why) stop = why;
            break;
          }
          await pause(900, 1800);
          await page.locator('dialog[open] button').filter({ hasText: new RegExp(`^\\s*${primary}\\s*$`) }).first().click();
          await pause(2200, 3500);
          let post = await readStep(page);
          if (post && post.progress === after.progress) { await sleep(2500); post = await readStep(page); } // slow transition
          if (!post) { const why = await guard.checkPage(page); if (why) { stop = why; entry.status = 'STOPPED: ' + why; break; } }
          // only real validation messages count; "Resume uploaded successfully" is also announced as an alert
          const realErrors = post ? post.errors.filter((e) => /please|enter|required|valid|select an|must|whole number|decimal|too (long|short)/i.test(e) && !/success/i.test(e)) : [];
          if (post && realErrors.length && post.progress === after.progress) { entry.status = 'UNANSWERED'; entry.blocker = { question: '(validation)', options: [], why: realErrors.join(' ; ').slice(0, 200) }; break; }
          if (post && post.progress === after.progress && post.heading === after.heading) { // Next did nothing: record what the step holds
            entry.status = 'STUCK';
            entry.stuck = await page.evaluate(() => {
              const dlg = [...document.querySelectorAll('dialog')].find((d) => d.open);
              if (!dlg) return null;
              const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
              const lab = (i) => { const l = i.id ? dlg.querySelector(`label[for="${CSS.escape(i.id)}"]`) : null; return ((l ? l.textContent : i.getAttribute('aria-label')) || '').replace(/\s+/g, ' ').trim().slice(0, 80); };
              return {
                text: dlg.innerText.replace(/\n+/g, ' | ').slice(0, 1500),
                controls: [...dlg.querySelectorAll('input, select, textarea, [role="combobox"], [role="listbox"], [contenteditable="true"], button')].filter(vis).map((e) => `${e.tagName.toLowerCase()}[${e.type || e.getAttribute('role') || ''}] label="${lab(e) || (e.textContent || '').trim().slice(0, 40)}" value="${String(e.value || '').slice(0, 30)}" required=${e.required || e.getAttribute('aria-required')} invalid=${e.getAttribute('aria-invalid')} checked=${e.checked}`).slice(0, 40),
              };
            }).catch(() => null);
            break;
          }
        }
        if (!entry.status) entry.status = 'INCOMPLETE';
        if (!/^(APPLIED|SUBMITTED_NO_CONFIRMATION)$/.test(entry.status)) await discard(page);
      } catch (e) {
        if (e.message !== 'skip') { entry.status = 'ERROR: ' + e.message.split('\n')[0].slice(0, 120); await discard(page).catch(() => {}); }
      }
      log.push(entry);
      writeJson(LOG, log);
      console.log(`${String(viewed).padStart(2)}. ${String(entry.status).slice(0, 44).padEnd(44)} ${c.title.slice(0, 40).padEnd(40)} | ${c.company.slice(0, 22)}${entry.qa.length ? ' | q&a ' + entry.qa.length : ''}${entry.blocker ? ' | blocked: ' + entry.blocker.question.slice(0, 70) : ''}`);
      if (stop) break outer;
      await pause(9000, 20000);
    }
  }
  console.log(`\nviewed ${viewed} | applied ${applied} | ${DRY ? 'DRY RUN (nothing submitted) | ' : ''}stopped: ${stop || 'searches finished'}`);
  if (applied) console.log('Run "npm run linkedin:verify" later to check these against LinkedIn\'s own Applied list.');
  await browser.close();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
