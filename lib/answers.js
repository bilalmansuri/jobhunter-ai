// The answer engine: turns a screening question (and its options, if any) into an answer, using ONLY the facts in
// profile.json. It never guesses. When no rule fits, it returns null and the job is left unapplied with the question
// recorded, so you can add the answer to profile.json ("answers" list or a skill's years) and run again.
//
// Return values:
//   null                      -> no confirmed answer: leave the job, record the question
//   { pick: '<option text>' } -> click this option (a pick of null/undefined also means "no answer")
//   { text: '...' }           -> type this; `alt` = a fallback when the form rejects `text` (e.g. it wants a number)
//   { dob: [dd, mm, yyyy] }   -> a three-box date of birth widget
const { loadProfile } = require('./config');

let P = null; // the profile in use
let SK = null; // derived lookups, built once per profile

// Use this profile from now on (runners pass their loaded profile; tests pass the example).
function setProfile(p) { P = p; SK = build(p); }
function profile() { if (!P) setProfile(loadProfile({ allowExample: true })); return P; }

const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// a word or phrase as a regex that does not match inside a longer word ("java" never matches "javascript")
const wordRe = (w) => {
  const s = String(w).toLowerCase().trim();
  return s === 'java' ? '(?<![a-z0-9])java(?!\\s*script)(?![a-z0-9])' : `(?<![a-z0-9])${esc(s)}(?![a-z0-9])`;
};
// skill key: "Node.js" = "node js" = "nodejs"; a trailing version number is dropped ("React 18" = "react")
const skey = (s) => String(s).toLowerCase().replace(/\.js\b/g, 'js').replace(/[\s.\-_]+/g, '').replace(/\d+(\.\d+)*$/, '');

function build(p) {
  const skills = (p.skills || []).map((s) => ({ name: s.name, years: Number(s.years), keys: [s.name, ...(s.aliases || [])].map(skey).filter(Boolean) }));
  const lacks = (p.lacks || []).filter(Boolean);
  const words = [...new Set((p.skills || []).flatMap((s) => [s.name, ...(s.aliases || [])]).map((w) => String(w).toLowerCase().trim()).filter((w) => w.length > 1))];
  const c = p.contact || {};
  const cityWords = [c.city, ...(c.cityAliases || [])].filter(Boolean).map((w) => String(w).toLowerCase());
  const offStack = ((p.search && p.search.filter && p.search.filter.offStack) || []).filter(Boolean);
  return {
    skills,
    LACKS: lacks.length ? new RegExp(lacks.map(wordRe).join('|'), 'i') : /(?!)/,
    HAS: words.length ? new RegExp(words.map(wordRe).join('|'), 'i') : /(?!)/,
    CITY: cityWords.length ? new RegExp(cityWords.map(wordRe).join('|'), 'i') : /(?!)/,
    RELOC: (p.location && p.location.relocateTo || []).map((x) => String(x)),
    OFF: offStack.length ? offStack.map((w) => String(w).toLowerCase()) : [],
  };
}

// Common Indian cities, to tell "another city" from the user's own. Add yours if a question names one that is missing.
const CITIES = ['bengaluru', 'bangalore', 'hyderabad', 'pune', 'chennai', 'mumbai', 'noida', 'gurgaon', 'gurugram', 'delhi', 'kolkata', 'ahmedabad', 'kochi', 'cochin', 'coimbatore', 'indore', 'jaipur', 'chandigarh', 'mohali', 'lucknow', 'nagpur', 'trivandrum', 'thiruvananthapuram', 'vadodara', 'surat', 'bhubaneswar', 'visakhapatnam', 'mysuru', 'mysore', 'mangaluru', 'mangalore', 'bhopal', 'patna', 'goa'];
const namedCities = (q) => CITIES.filter((c) => new RegExp(wordRe(c)).test(q));

// ---- skills ----
const splitSkills = (phrase) => phrase.toLowerCase().replace(/\bci\s*\/\s*cd\b/g, 'cicd').replace(/[()?]/g, ' ')
  .split(/,|\/|&|\+|\band\b|\bor\b|\bsuch as\b|\bincluding\b|\busing\b/)
  .map((s) => s.trim().replace(/\s+/g, ' ').replace(/^(both|the|using|in|with)\s+/, '').replace(/\s+(development|developer|programming|framework|language|technology|technologies)$/, '').replace(/(?<!\bfull)\s+stack$/, ''))
  .filter((s) => s && !/^(any |some )?(others?|similar)\b|^etc\.?$/.test(s));

// years for ONE skill name, or null when the profile has no figure for it
function oneSkill(part) {
  const tryKey = (s) => { const k = skey(s); const hit = SK.skills.find((x) => x.keys.includes(k)); return hit ? hit.years : null; };
  let y = tryKey(part);
  if (y === null) y = tryKey(part.replace(/\s+(architectures?|based architecture|frameworks?|services|concepts|applications?|apps?)$/, ''));
  return y;
}
const isLack = (part) => SK.LACKS.test(part);

// Each named skill with its own figure, for a free-text question that asks to "specify"; null unless every part is known.
function skillBreakdown(phrase) {
  profile();
  const out = [];
  for (const p of splitSkills(phrase)) {
    if (isLack(p)) return null;
    const y = oneSkill(p);
    if (y === null) return null;
    const known = SK.skills.find((x) => x.keys.includes(skey(p)));
    out.push([known ? known.name : p, y]);
  }
  return out;
}

// "Node.js" / "React and Node" / "Node.js/Express" -> years. null when any part has no figure in the profile.
// A skill listed under "lacks" counts as 0 (the honest answer). "A and B" = the lowest figure; "A or B" = the lowest
// among the ones you have; slash-separated alternatives of one kind ("React/Angular") count like "or".
function skillYears(phrase) {
  profile();
  const parts = splitSkills(phrase);
  if (!parts.length) return null;
  const either = /\bor\b/i.test(phrase);
  const vals = [];
  for (const p of parts) {
    if (isLack(p)) { vals.push(0); continue; }
    const y = oneSkill(p);
    if (y === null) return null;
    vals.push(y);
  }
  const has = vals.filter((v) => v > 0);
  if (either && has.length) return Math.min(...has);
  if (/\//.test(phrase.replace(/\bci\s*\/\s*cd\b/gi, 'cicd'))) {
    const KIND = [
      [/react|angular|\bvue|svelte|next\.?\s?js|nuxt|ember/, 'front end'],
      [/node|python|django|flask|fast ?api|\bjava\b(?!\s*script)|spring|\.net|dot ?net|c#|golang|\bgo\b|php|laravel|ruby|rails|nest|express/, 'back end'],
      [/mysql|postgres|mongo|sql server|mssql|oracle|dynamo|cassandra|redis/, 'database'],
      [/\baws\b|azure|gcp|google cloud/, 'cloud'],
    ];
    const kindOf = (p) => (KIND.find(([re]) => re.test(p)) || [, null])[1];
    const val = (p) => (isLack(p) ? 0 : oneSkill(p));
    const groups = phrase.split(/,|&|\+|\band\b|\bsuch as\b|\bincluding\b|\busing\b/i).map((g) => g.trim()).filter(Boolean);
    const gv = [];
    for (const g of groups) {
      const alts = splitSkills(g);
      const av = alts.map(val);
      if (!av.length) continue;
      if (av.some((v) => v === null)) return null;
      const kinds = alts.map(kindOf);
      const sameKind = alts.length > 1 && kinds[0] && kinds.every((k) => k === kinds[0]);
      const pos = av.filter((v) => v > 0);
      gv.push(sameKind ? (pos.length ? Math.min(...pos) : 0) : Math.min(...av));
    }
    if (gv.length) return Math.min(...gv);
  }
  return Math.min(...vals);
}

// A job description whose main requirement is a stack you do not work in (profile.search.filter.offStack).
// Only the "main requirement" shapes count: "Java developer", "strong in Python", "Spring Boot"; "Python is a plus" does not.
function offStackJd(jd) {
  profile();
  if (!jd || !SK.OFF.length) return null;
  const t = jd.toLowerCase();
  const alt = SK.OFF.map(esc).join('|');
  const m = t.match(new RegExp(`\\b(core java|${alt})\\b(?!\\s*script)\\s*(developer|development|engineer|programmer|programming)\\b`)) ||
    t.match(new RegExp(`(experience|expertise|proficiency|proficient|strong|hands.on)\\s+(in|with)\\s+(core\\s+)?(${alt})\\b(?!\\s*script)(?!\\s*(,|or|\\/)\\s*(node|javascript|typescript))`)) ||
    (SK.OFF.includes('java') ? t.match(/\bspring ?boot\b|\bj2ee\b|\bcore java\b/) : null);
  return m ? m[0].trim() : null;
}

// The option whose range holds y years: "No experience" (0), "<3 years", "3-6 years", "7+ years", "More than 8".
const pickRange = (options, y) => options.find((o) => {
  const s = o.toLowerCase().trim();
  if (/^(no experience|none|nil|fresher)\b/.test(s)) return y === 0;
  let r = s.match(/(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)/);
  if (r) return y >= Number(r[1]) && y <= Number(r[2]);
  r = s.match(/(?:<|less than|under|below|up ?to)\s*(\d+(?:\.\d+)?)/);
  if (r) return y > 0 && y < Number(r[1]);
  r = s.match(/(\d+(?:\.\d+)?)\s*\+/);
  if (r) return y >= Number(r[1]);
  r = s.match(/(?:>|more than|above|over)\s*(\d+(?:\.\d+)?)/);
  return r ? y > Number(r[1]) : false;
}) || null;
const pickYears = (options, y) => {
  const hit = options.find((o) => { const r = o.match(/(\d+(?:\.\d+)?)\s*(?:-|to)\s*(\d+(?:\.\d+)?)/); if (r) return y >= Number(r[1]) && y <= Number(r[2]); const p = o.match(/(\d+)\s*\+/); return p ? y >= Number(p[1]) : false; });
  return hit || pickRange(options, y);
};

// ---- the company / job being answered (set per job by the runners) ----
let CURRENT_COMPANY = '';
let CURRENT_TITLE = '';
const setCompany = (name, title) => {
  CURRENT_COMPANY = String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();
  CURRENT_TITLE = String(title || '').toLowerCase().replace(/\s+/g, ' ').trim();
};

// ---- notice ----
const lwdDate = () => { const s = (profile().work || {}).lastWorkingDay; const m = s && String(s).match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null; };
const serving = () => !!lwdDate();
// days of notice still to serve: counted to the last working day when one is set, else the notice period
const noticeLeft = (now = new Date()) => {
  const d = lwdDate();
  if (d) return Math.max(0, Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5));
  const n = Number((profile().work || {}).noticePeriodDays);
  return Number.isFinite(n) ? n : null;
};
// The smallest offered notice range that still covers the days left; "Serving notice" first when you are serving it.
const pickNotice = (options, left) => {
  if (left === null || left === undefined) return null;
  if (serving()) { const s = options.find((o) => /serving/i.test(o)); if (s) return s; }
  const words = { one: 1, a: 1, two: 2, three: 3 };
  const upper = (o) => {
    const t = o.toLowerCase().replace(/[\u2013\u2014]/g, '-');
    if (/serving/.test(t)) return Infinity;
    if (/more than|above|over|\d\s*\+|>/.test(t)) return Infinity;
    if (/immediate/.test(t)) return 0;
    const nums = (t.match(/\d+/g) || []).map(Number);
    const w = t.match(/\b(one|a|two|three)\b/);
    const n = nums.length ? Math.max(...nums) : w ? words[w[1]] : NaN;
    if (Number.isNaN(n)) return Infinity;
    return /month/.test(t) ? n * 30 : /week/.test(t) ? n * 7 : n;
  };
  const fit = options.map((o) => ({ o, u: upper(o) })).filter((x) => x.u !== Infinity && x.u >= left).sort((a, b) => a.u - b.u)[0];
  return fit ? fit.o : null;
};
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');
const fmtLwd = (d, q = '') => {
  const Y = d.getFullYear(), M = pad(d.getMonth() + 1), D = pad(d.getDate());
  const f = [[/yyyymmdd/, `${Y}${M}${D}`], [/yyyy-mm-dd/, `${Y}-${M}-${D}`], [/dd\/mm\/yyyy/, `${D}/${M}/${Y}`], [/dd-mm-yyyy/, `${D}-${M}-${Y}`], [/mm\/dd\/yyyy/, `${M}/${D}/${Y}`]].find(([re]) => re.test(q));
  return f ? f[1] : `${d.getDate()} ${MON[d.getMonth()]} ${Y}`;
};

const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

// ---- the main entry point ----
// `now` is only passed by the offline tests; a live run uses the real date.
function decide(qRaw, options = [], now = new Date()) {
  const p = profile();
  const c = p.contact || {}, w = p.work || {}, pay = p.pay || {}, ed = p.education || {}, loc = p.location || {};
  const q = String(qRaw).toLowerCase().replace(/\s+/g, ' ').trim().replace(/\bposs?ess?\b/g, 'have').replace(/\bwork form office\b/g, 'work from office').replace(/\bexcepted (ctc|salary|compensation|package)\b/g, 'expected $1').replace(/\bcurrenct\b/g, 'current');
  const opt = (re) => options.find((o) => re.test(o.toLowerCase().trim()));
  const yesNo = options.length > 0 && options.every((o) => /^(yes|no|maybe|not sure)\b/i.test(o.trim()));
  const yn = (b) => (options.length ? { pick: opt(b ? /^yes\b/ : /^no\b/) || null } : { text: b ? 'Yes' : 'No' });
  const ynIf = (v) => (v === true || v === false ? yn(v) : null);

  // 1. your own answers first (profile.answers): they win over every built-in rule
  for (const a of p.answers || []) {
    if (!a || !a.match || a.answer === undefined) continue;
    if (a.company && !new RegExp(a.company, 'i').test(CURRENT_COMPANY)) continue;
    let re; try { re = new RegExp(a.match, 'i'); } catch (e) { continue; }
    if (!re.test(q)) continue;
    const ans = String(a.answer);
    if (!options.length) return { text: ans };
    const lo = ans.toLowerCase();
    const hit = options.find((o) => o.toLowerCase().trim() === lo) || options.find((o) => o.toLowerCase().trim().startsWith(lo));
    return hit ? { pick: hit } : null;
  }

  // 2. pay (in lakhs per year). A figure in a foreign currency is never converted: left to you.
  const cur = num(pay.currentLPA), exp = num(pay.expectedLPA);
  if (/\b(ctc|salary|compensation|package|pay)\b/.test(q) && /\busd\b|\bdollars?\b|\$|\beur\b|\beuros?\b|\bgbp\b|\bpounds?\b|\baed\b|\bsgd\b/.test(q)) return null;
  if (!options.length && /^(current )?ctc\s*(&|and|\/|,)\s*(ectc|expected( ctc)?)\s*\??$/.test(q)) return cur === null ? null : { text: `Current CTC ${cur} LPA; expected: ${pay.expectedText || (exp !== null ? exp + ' LPA' : 'negotiable')}` };
  if (/expect(ed|ing)\b(?!.{0,40}\b(month(ly)?|hour(ly)?|daily|per day)\b)[\s/a-z-]{0,30}\b(ctc|salary|compensation|package)\b|\bectc\b|salary expectation|expected annual/.test(q)) {
    if (options.length) return exp === null ? null : { pick: pickRange(options, exp) };
    return pay.expectedText ? { text: String(pay.expectedText), alt: exp !== null ? String(exp) : undefined } : exp !== null ? { text: String(exp) } : null;
  }
  if (!/\bexpect/.test(q) && (/(current|present|last drawn)[\s/a-z]{0,25}(ctc|salary|compensation|package)|\bcctc\b|annual (ctc|salary)|fixed ctc/.test(q) || /^(what'?s|what is) your (ctc|salary|package)\s*\??$/.test(q) || /^ctc\s*\*?\s*(\(.*\))?\s*\??$/.test(q))) {
    if (cur === null) return null;
    return options.length ? { pick: pickRange(options, cur) } : { text: String(cur), alt: `${cur} LPA` };
  }

  // 3. notice period / joining
  const left = noticeLeft(now);
  if (yesNo && /(are|r) you (currently )?(serving|on) (your |a |the )?notice/.test(q)) return yn(serving());
  { const m = yesNo && q.match(/notice.{0,30}\b(more|longer|greater) than (\d+) days?/); if (m && left !== null) return yn(left > Number(m[2])); }
  { const m = yesNo && /notice/.test(q) && (q.match(/\b(\d+) days? or less/) || q.match(/\b(?:less than|within|up ?to|at most|maximum(?: of)?) (\d+) days?/)); if (m && left !== null) return yn(left <= Number(m[1])); }
  if (!options.length && /last working (day|date)|\blwd\b|relieving date/.test(q)) { const d = lwdDate(); return d ? { text: fmtLwd(d, q) } : null; }
  if (!options.length && /notice/.test(q) && /how many days|in days|number of days|no\.? of days/.test(q)) {
    if (/official/.test(q)) return num(w.officialNoticeDays) === null ? null : { text: String(w.officialNoticeDays), alt: `${w.officialNoticeDays} days` };
    return left === null ? null : { text: String(left), alt: `${left} days` };
  }
  if (/notice period|how soon can you join|when can you join|joining time|earliest joining|days.*join/.test(q)) {
    if (options.length) return { pick: pickNotice(options, left) };
    const d = lwdDate();
    if (d) return { text: `Serving notice period, last working day ${fmtLwd(d)}` };
    return left === null ? null : { text: `${left} days`, alt: String(left) };
  }
  if (/immediate joiner|join immediately|immediately available/.test(q) && left !== null) return options.length ? yn(left === 0) : { text: left === 0 ? 'Yes' : serving() ? `Serving notice period, available after ${fmtLwd(lwdDate())}` : `No, my notice period is ${left} days` };
  if (/serving (your )?notice|are you on notice/.test(q)) return options.length ? yn(serving()) : { text: serving() ? `Yes, last working day ${fmtLwd(lwdDate())}` : 'No' };

  // 4. "Have you worked at <this company> before?": only when the question names the company whose form this is
  const past = (w.pastEmployers || []).map((x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()).filter(Boolean);
  if (yesNo && CURRENT_COMPANY && /worked|employed|employee|interned|contracted/.test(q) && /in the past|before|previously|former|ever|current|\bex.?employee/.test(q)) {
    const norm = (s) => s.replace(/[^a-z0-9]+/g, ' ').trim();
    const key = norm(CURRENT_COMPANY).replace(/\b(pvt|private|ltd|limited|inc|llc|llp|corp|corporation|co|company|technologies|technology|solutions?|services|global|india|cent(er|re)|gsc|gcc)\b/g, ' ').replace(/\s+/g, ' ').trim();
    const named = key.length >= 2 && new RegExp('(^| )' + esc(key) + '( |$)').test(norm(q));
    if (named) return yn(past.some((e) => e.includes(key) || key.includes(e)));
  }
  if (yesNo && /have you (ever )?(worked for|been employed by|been an employee of)\b/.test(q) && /affiliat|subsidiar|any other|group compan|member firm/.test(q) && !past.some((e) => q.replace(/[^a-z0-9]+/g, ' ').includes(e))) return yn(false);

  // 5. working pattern and interview format
  if (/\b(6|six)[- ]?days?( a week| per week)?( working| work(ing)? week)?\b/.test(q) && /working|work week|a week|per week|ok with|comfortable/.test(q)) return ynIf(loc.sixDayWeekOk);
  if (/\bcamera\b|\bwebcam\b|video on|screen (record|shar|monitor)|monitoring (software|tool)|time ?track/.test(q)) return null;
  if (/\bshifts?\b|\b(uk|us|est|pst|cst|ist) (timings?|hours|time ?zone)|night (hours|timings?)/.test(q) && /willing|comfortable|ok(ay)? (with|to)|open to|fine with|can you work|able to work|flexible|ready to/.test(q)) return ynIf(loc.nightShiftOk);
  if (yesNo && /\b\d{1,2}(:\d\d)?\s*(am|pm)\b.{0,20}\b\d{1,2}(:\d\d)?\s*(am|pm)\b.{0,12}\b(pst|pdt|pt|est|edt|et|cst|cdt|ct|mst|pacific|eastern|central)\b/.test(q) && /work for you|works for you|does that work|comfortable|ok(ay)?|fine|willing|able to/.test(q)) return ynIf(loc.nightShiftOk);
  if (yesNo && /\b(work from office|wfo|on-?site|in office)\b/.test(q) && SK.CITY.test(q) && !/\b(6|six)[- ]?days?\b/.test(q)) return ynIf(loc.officeOk);
  if (/overlap|until (at least )?\d{1,2}(:\d{2})? ?(am|pm)|late (night|evening) hours/.test(q) && /toronto|canada|\bus\b|usa|america|eastern|\best\b|\bpst\b|\bcst\b|\buk\b|london/.test(q) && /can you|willing|comfortable|able to|ok(ay)? (with|to)/.test(q)) return ynIf(loc.nightShiftOk);
  if (/face.?to.?face|\bf2f\b|in.?person (interview|round|discussion)/.test(q) && /comfortable|ok(ay)? (with|to|for)|fine with|willing|open to/.test(q) && !/monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today|\b\d{1,2}(st|nd|rd|th)\b/.test(q)) return ynIf(loc.inPersonInterviewOk);

  // 6. location
  const inRe = /\b(are|r) you (currently |presently |now )?(in|based in|located in|residing in|living in|staying( in)?)\b/;
  if (yesNo && inRe.test(q) && !/notice|interview|office|a position|a role|relocat/.test(q)) {
    if (SK.CITY.test(q)) return yn(true);
    if (c.country && new RegExp(`\\b(in|based in|located in|residing in|living in|staying in) ${esc(String(c.country).toLowerCase())}\\b`).test(q)) return yn(true);
    if (namedCities(q).length) return yn(false);
  }
  if (!options.length && inRe.test(q) && !SK.CITY.test(q) && !/india|notice|interview|office|a position|a role|relocat/.test(q) && namedCities(q).length && c.city) {
    const to = loc.willingToRelocate ? SK.RELOC.filter((x) => new RegExp(wordRe(x)).test(q)) : [];
    return { text: `No, I am currently in ${c.city}${to.length ? `, and I am willing to relocate to ${to.join(' or ')}` : ''}.` };
  }
  if (/current (location|city)|where are you (currently )?(located|based|residing)|present location|which city|\bcity\b.{0,40}\b(currently )?resid(e|ing)\b/.test(q) && c.city) return options.length ? { pick: options.find((o) => SK.CITY.test(o)) || null } : { text: c.city };
  if (/relocation (support|assistance|package|allowance|benefits?|help)|require (any )?relocation|need (any )?relocation/.test(q)) return SK.CITY.test(q) ? yn(false) : null;
  const relocYes = () => opt(/^yes\b/) || opt(/all over india|anywhere in india|pan.?india|any location|anywhere/);
  if (options.length && /which (of (these|the following) )?(locations?|cities|city)\b/.test(q) && !opt(/^yes\b/)) {
    const own = options.find((o) => SK.CITY.test(o));
    if (own) return { pick: own };
    if (!loc.willingToRelocate) return null;
    for (const r of SK.RELOC) { const hit = options.find((o) => new RegExp(wordRe(r)).test(o.toLowerCase())); if (hit) return { pick: hit }; }
    return null;
  }
  if (/(relocat|willing to work|comfortable|open to|ok(ay)? (with|to)|fine with).*(office|onsite|on-site|hybrid|wfo|work from office|days a week)/.test(q) && !namedCities(q).some((x) => !SK.CITY.test(x))) {
    const ok = /hybrid|days a week/.test(q) ? loc.hybridOk : loc.officeOk;
    return ynIf(ok);
  }
  if (SK.CITY.test(q) && /relocat|comfortable|willing|open to|ok(ay)? (with|to)|fine with/.test(q) && !namedCities(q).some((x) => !SK.CITY.test(x))) return options.length ? { pick: opt(/^yes\b/) || relocYes() || null } : { text: 'Yes' };
  if (/relocat/.test(q)) {
    if (loc.willingToRelocate !== true && loc.willingToRelocate !== false) return null;
    const others = namedCities(q).filter((x) => !SK.CITY.test(x));
    if (loc.willingToRelocate && others.length && !others.every((x) => SK.RELOC.some((r) => new RegExp(wordRe(r)).test(x)))) return null; // a city you did not list
    return loc.willingToRelocate ? (options.length ? { pick: relocYes() || null } : { text: 'Yes' }) : yn(false);
  }
  if (loc.willingToRelocate && /\b(ok(ay)?|comfortable|fine|willing|open|ready)\b/.test(q) && /location|work|office|based?|join|mov(e|ing)|shift/.test(q)) {
    const others = namedCities(q).filter((x) => !SK.CITY.test(x));
    if (others.length && others.every((x) => SK.RELOC.some((r) => new RegExp(wordRe(r)).test(x)))) return options.length ? { pick: opt(/^yes\b/) || null } : { text: 'Yes' };
  }

  // 7. date of birth / age (only when profile.contact.dateOfBirth is set, as YYYY-MM-DD)
  const dob = String(c.dateOfBirth || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (/date of birth|\bdob\b|birth ?date|birthday/.test(q)) return dob ? { dob: [dob[3], dob[2], dob[1]], text: `${dob[3]}/${dob[2]}/${dob[1]}` } : null;
  if (/\b(your|current) age\b|^age\b|how old are you/.test(q)) {
    if (!dob) return null;
    const b = new Date(Number(dob[1]), Number(dob[2]) - 1, Number(dob[3]));
    const age = now.getFullYear() - b.getFullYear() - (now < new Date(now.getFullYear(), b.getMonth(), b.getDate()) ? 1 : 0);
    return options.length ? { pick: pickRange(options, age) } : { text: String(age) };
  }

  // 8. "which kind of developer are you?" with a list of stacks: the one option naming your primary stack
  const primary = (w.primaryStack || []).map((x) => String(x).toLowerCase());
  if (primary.length && options.length >= 2 && !yesNo && /expertise|expert in|primary (skill|stack|technology)|speciali[sz]|which (backend |server.?side )?(technology|stack|language)|development experience/.test(q)) {
    const hits = options.filter((o) => primary.some((s) => new RegExp(wordRe(s)).test(o.toLowerCase()) || o.toLowerCase().includes(s)));
    if (hits.length === 1) return { pick: hits[0] };
  }
  // "Which databases have you worked with?": your database skills, by years
  const dbs = SK.skills.filter((s) => /sql|mongo|postgres|redis|dynamo|oracle|cassandra|maria|firestore|database/i.test(s.name) && s.years > 0).sort((a, b) => b.years - a.years);
  if (/which (of these |of the following )?(databases?|dbs?)\b/.test(q) && /worked|used|experience|hands.?on|have you|do you/.test(q) && dbs.length) {
    if (options.length) { for (const d of dbs) { const hit = options.find((o) => d.keys.some((k) => skey(o).includes(k))); if (hit) return { pick: hit }; } return null; }
    return /\?.*\S.*\?/.test(q) ? null : { text: dbs.map((d) => d.name).join(', ') };
  }
  // REST APIs built / integrated (yes/no)
  if (yesNo && /rest(ful)? ?apis?/.test(q) && /develop|integrat|built|build|design|implement|creat/.test(q) && !SK.LACKS.test(q)) { const y = skillYears('rest apis'); if (y !== null) return yn(y > 0); }

  // 9. skill years: a question that names a skill is answered for THAT skill, never with total experience
  const GENERIC = /^(total|overall|all|it|the it industry|information technology|software|software development|software engineering|the industry|this industry|this field|this role|your career|industry|professional)\b/;
  const answerYears = (y, phrase) => {
    if (yesNo) return yn(y > 0);
    if (!options.length && /^(do|have|are|did) you\b/.test(q) && !/how (many|long)|years/.test(q)) return { text: y > 0 ? 'Yes' : 'No' };
    if (!options.length && phrase && /specify|each|respectively|individually|separately/.test(q)) {
      const br = skillBreakdown(phrase);
      if (br && br.length > 1) return { text: br.map(([n, v]) => `${n} ${v} ${v === 1 ? 'year' : 'years'}`).join(', '), alt: String(y), min: String(y) };
    }
    if (options.length) { const hit = pickYears(options, y); return hit ? { pick: hit } : null; }
    return { text: String(y), alt: `${y} years` };
  };
  const named = q.match(/(?:experience|exp)(?: (?:do )?you (?:currently )?have)? (?:into|in|with|on|of|using|working (?:in|with|on)) (.+?)(?:\?|$)/);
  if (named && !GENERIC.test(named[1].trim())) {
    const phrase = named[1].replace(/[()]/g, ' ').trim();
    const y = skillYears(phrase);
    if (y === null) return yesNo && SK.HAS.test(named[1]) && !SK.LACKS.test(named[1]) ? yn(true) : null;
    return answerYears(y, phrase);
  }
  const pre = q.match(/years of (.+?) experience\b/);
  if (pre) {
    const x = pre[1].replace(/\b(hands.?on|professional|relevant|work|working|industry|practical|commercial|total|overall|prior|previous|your)\b/g, ' ').replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
    if (x && !/^(it|information technology|software|software development|software engineering|development|engineering|technical|tech|programming|coding)$/.test(x)) {
      const y = skillYears(x);
      return y === null ? null : answerYears(y);
    }
  }
  const asRole = q.match(/experience(?: do you (?:currently )?have)? as (?:a |an )?(.+?)\s*(?:\?|$)/);
  if (asRole) {
    const role = asRole[1];
    if (SK.LACKS.test(role)) return options.length ? (yesNo ? yn(false) : { pick: pickRange(options, 0) }) : { text: '0' };
    const total = num(w.totalExperienceYears);
    const y = /full.?stack|mern|front.?end|react/.test(role) ? skillYears(/full.?stack|mern/.test(role) ? 'full stack' : 'react')
      : /back.?end|node|api|server/.test(role) ? skillYears('backend') ?? skillYears('node')
        : /software|developer|engineer|programmer|\bsde\b|it professional/.test(role) ? total : null;
    if (y === null || y === undefined) return null;
    if (options.length) return yesNo ? null : { pick: pickRange(options, y) };
    return { text: String(y), alt: `${y} years` };
  }
  const bare = q.match(/(?:experience|exp) do you (?:currently )?have (?!\(?(?:in |with |on |of |into |using |as |working |total|overall))(.+?)\s*(?:\?|$)/);
  if (bare && !GENERIC.test(bare[1].trim())) {
    const y = skillYears(bare[1].replace(/[()]/g, ' ').trim());
    return y === null ? null : answerYears(y);
  }

  // 10. employment status, consent, follow-ups, identity
  if (/employment status/.test(q) && options.length && !yesNo) return { pick: (serving() ? opt(/serving (the |my |your )?notice/) : opt(/^(currently )?employed|working full.?time|full.?time employed/)) || null };
  if (options.length && /privacy|terms (and|&) conditions|terms of (use|service)/.test(q) && /consent|agree|accept|read/.test(q) && !/market|newsletter|promot|third.?part|whatsapp|sms|call/.test(q)) {
    if ((p.consent || {}).tickPrivacyTerms) { const yes = opt(/^(yes|i agree|i accept|agree|accept)\b/); if (yes) return { pick: yes }; }
    return null;
  }
  if (!options.length && /\bif\b.{0,40}(previous|above|last) (question|answer).{0,30}\byes\b/.test(q) && /employee (id|code|number|no)|referr/.test(q)) return { text: 'NA' };
  if (yesNo && /individual contributor/.test(q)) return ynIf(w.individualContributor);
  if (/\bgender\b/.test(q) && !/pronoun|identity|transgender|lgbt|orientation/.test(q) && c.gender) {
    const g = String(c.gender).toLowerCase();
    if (options.length) return { pick: options.find((o) => o.toLowerCase().trim() === g) || options.find((o) => o.toLowerCase().trim().startsWith(g)) || null };
    return { text: c.gender };
  }
  const grade = num(ed.gradePercent);
  if (grade !== null && /(university|college|graduation|degree|b\.?\s?tech|bachelor).{0,40}(grade|gpa|cgpa|percentage|marks|score)|(grade|gpa|cgpa|percentage|marks).{0,40}(university|college|graduation|degree|b\.?\s?tech|bachelor)/.test(q)) {
    if (/1 ?(to|-) ?10|out of 10|\/ ?10\b|cgpa|\bgpa\b|scale/.test(q)) return { text: String(Math.round(grade) / 10) };
    if (/percent|%/.test(q)) return { text: String(grade), alt: `${grade}%` };
  }
  if (c.salutation && /^(salutation|title|prefix|honorific)\s*\*?\s*\??$|^(please )?(select|choose) (your )?(salutation|title)\b/.test(q)) {
    const s = String(c.salutation).toLowerCase().replace(/\.$/, '');
    if (options.length) { const hit = options.find((o) => o.toLowerCase().trim().replace(/\.$/, '') === s); if (hit) return { pick: hit }; } else if (/salutation|honorific|prefix/.test(q)) return { text: c.salutation };
  }
  const total = num(w.totalExperienceYears);
  if (total !== null) {
    const yrs = Math.floor(total), mos = Math.round((total - yrs) * 12);
    if (options.length && /total|overall/.test(q) && /experience/.test(q) && /months?\b/.test(q) && !/relevant/.test(q)) { const m = opt(new RegExp(`^\\s*${mos}\\s*months?\\s*$`)); if (m) return { pick: m }; }
    if (options.length && /total (years of )?(work |professional )?experience|total years of (work |professional )?experience|overall experience/.test(q) && !/months?\b/.test(q)) { const y = opt(new RegExp(`^\\s*${yrs}\\s*(years?|yrs?)?\\s*$`)) || pickRange(options, total); if (y) return { pick: y }; }
  }
  if (!options.length && /^(what is your |what's your |your |total )?(years of )?relevant (work )?exp(erience)?( \(?(in )?(years?|yrs)\)?)?\s*\*?\s*\??$/.test(q)) return num(w.relevantExperienceYears) === null ? null : { text: String(w.relevantExperienceYears), alt: `${w.relevantExperienceYears} years` };
  if (total !== null && (/total (years of )?(work |professional )?experience|total years of (work |professional )?experience|overall experience|total exp\b|total it exp(erience)?\b|years of total|experience (do you (currently )?have )?\(?in total|total relevant/.test(q) || /how many years of [a-z ]{0,40}experience( do you (currently )?have)?\s*\??$/.test(q)
    || /^(years of (work |professional )?experience|(work |professional )?experience( \(?in years\)?)?|years? of exp\.?|exp(erience)? \(?years?\)?)\s*\*?\s*\??$/.test(q))) {
    const yrs = Math.floor(total), mos = Math.round((total - yrs) * 12);
    return options.length ? { pick: pickRange(options, total) } : { text: String(total), alt: `${yrs} years${mos ? ` ${mos} months` : ''}` };
  }
  const asksAmount = /how (many|much|long)|\byears?\b|\bmonths?\b|\bshare\b|percent|%|\bweek/.test(q);
  if (!asksAmount && /current (company|employer|organi[sz]ation)/.test(q) && w.currentCompany) return { text: w.currentCompany };
  if (!asksAmount && /current (designation|role|job title)/.test(q) && w.currentTitle) return { text: w.currentTitle };
  // education
  const hasBachelor = /b\.?\s?tech|\bb\.?e\b|bachelor|\bb\.?\s?sc\b|\bbca\b|\bb\.?\s?s\b/i.test(String(ed.degree || ''));
  const csField = /comput|information|software|\bit\b|electronics and comm/i.test(String(ed.field || ''));
  if (hasBachelor && (yesNo || !options.length) && /bachelor'?s?|b\.?\s?tech\b|\bb\.e\.?(?=\s|$|,)|undergraduate degree|graduat(e|ion) degree/.test(q) && /degree|completed|have you|do you/.test(q)
    && !/mechanical|civil|electrical|chemical|aerospace|aeronautic|biotech|commerce|\barts\b|business|finance|account|mathematic|physics|chemistry|statistic|pharma|medical|law\b/.test(q)
    && (!/\b(in|of)\b/.test(q) || (csField && /computer|information technology|\bit\b|related|software|engineering|technology/.test(q)))) {
    return yesNo ? yn(true) : { text: `Yes, ${ed.degree}${ed.field ? ` in ${ed.field}` : ''}${ed.graduationYear ? ` (${ed.graduationYear})` : ''}` };
  }
  if (hasBachelor && /highest (level of )?(qualification|education|degree)|educational qualification|education obtained/.test(q)) return options.length ? { pick: opt(/bachelor|b\.?\s?tech|b\.?e\b|graduat/) || null } : { text: `${ed.degree}${ed.field ? ` (${ed.field})` : ''}${ed.graduationYear ? `, ${ed.graduationYear}` : ''}` };

  // 11. remaining skill-years shapes ("how many years ... in X", "years with X")
  const m = q.match(/(?:experience|exp)(?: do you have)? (?:in|with|on|of|working (?:in|with|on)) (.+?)(?:\?|$)/) || q.match(/how many years.*?(?:in|with|on|of) (.+?)(?:\?|$)/) || q.match(/years (?:in|of|with) (.+?)(?:\?|$)/);
  if (m) {
    const skill = m[1].replace(/[()]/g, ' ').trim();
    const y = skillYears(skill);
    if (y === null) return yesNo && SK.HAS.test(skill) && !SK.LACKS.test(skill) ? yn(true) : null;
    return answerYears(y);
  }

  // 12. yes/no skill questions ("Do you have experience with X?", "Do you use X in your projects?")
  if (yesNo || /^(do|have|are|did|can) you\b/.test(q)) {
    if (/experience|worked|hands.?on|familiar|knowledge|proficien|skilled|expert|\b(do|did) you (currently )?use\b|\bare you (currently )?using\b|\bhave you (ever )?used\b/.test(q)) {
      if (/vercel|netlify|firebase|supabase|heroku|digital ?ocean|linode|ibm cloud|alibaba cloud|google cloud/.test(q) && !SK.HAS.test(q.match(/vercel|netlify|firebase|supabase|heroku|digital ?ocean|linode|ibm cloud|alibaba cloud|google cloud/)[0])) return null;
      const lacks = SK.LACKS.test(q), has = SK.HAS.test(q);
      if (lacks && has) return null; // mixes skills you have and lack: no single honest yes/no
      if (lacks) return options.length ? { pick: opt(/^no\b/) || null } : { text: 'No' };
      if (has) return options.length ? { pick: opt(/^yes\b/) || null } : { text: 'Yes' };
    }
  }
  return null;
}

// ---- LinkedIn Easy Apply wording, then the shared rules. `kind` = 'text' | 'select' | 'radio' | 'checkbox'. ----
const FOREIGN = /\b(us|u\.s\.|usa|united states|uk|united kingdom|canada|europe|germany|australia|uae|singapore|netherlands)\b/;
function liDecide(qRaw, options = [], kind = 'text', now = new Date()) {
  const p = profile();
  const c = p.contact || {}, pay = p.pay || {}, auth = p.authorization || {}, loc = p.location || {};
  const q = String(qRaw).toLowerCase().replace(/\s+/g, ' ').trim().replace(/\bexcepted (ctc|salary|compensation|package)\b/g, 'expected $1').replace(/\bcurrenct\b/g, 'current');
  const opt = (re) => options.find((o) => re.test(o.toLowerCase().trim()));
  const yn = (b) => (options.length ? { pick: opt(b ? /^yes\b/ : /^no\b/) || null } : { text: b ? 'Yes' : 'No' });
  const countries = (auth.countries || []).map((x) => String(x).toLowerCase());
  // custom answers win here too
  const own = (p.answers || []).some((a) => { try { return a && a.match && new RegExp(a.match, 'i').test(q); } catch (e) { return false; } });
  if (own) return decide(qRaw, options, now);
  if (/authori[sz]ed to work|legally (allowed|eligible|authori[sz]ed)|right to work|eligible to work/.test(q)) {
    const named = countries.find((x) => new RegExp(`\\b${esc(x)}\\b|\\b${esc(x)}n\\b`).test(q));
    if (named) return yn(true);
    if (FOREIGN.test(q)) return null;
    return countries.length ? yn(true) : null;
  }
  if (/sponsorship|require.*visa|visa.*require/.test(q)) {
    if (FOREIGN.test(q) && !countries.some((x) => q.includes(x))) return null;
    return auth.needsSponsorship === true || auth.needsSponsorship === false ? yn(auth.needsSponsorship) : null;
  }
  if (/comfortable (commuting|working)|commut(e|ing) to|work (onsite|on-site|on site|from office|in office|in a hybrid|hybrid)|working (onsite|on-site|remotely|in a remote|in an onsite|in a hybrid)|remote setting/.test(q)) {
    const ok = /remote/.test(q) ? loc.remoteOk : /hybrid/.test(q) ? loc.hybridOk : loc.officeOk;
    if (namedCities(q).some((x) => !SK.CITY.test(x))) return decide(qRaw, options, now);
    return ok === true || ok === false ? yn(ok) : null;
  }
  const left = noticeLeft(now);
  if (options.length && left !== null) {
    const within = q.match(/(?:join|start|available|onboard)[^?]{0,40}\bwithin (\d{1,3}) days/);
    if (within) return yn(Number(within[1]) >= left + (serving() ? 1 : 0));
    if (/(start|join|available)[^?]{0,20}\bimmediately\b|immediate (joiner|joining|start)/.test(q)) return { pick: (left === 0 ? opt(/^yes\b/) : opt(/^no\b/)) || (options.some((o) => /notice/i.test(o)) ? pickNotice(options.filter((o) => /notice/i.test(o) && !/or more/i.test(o)), left) : null) || null };
  }
  const yesNoOnly = options.length && options.every((o) => /^(yes|no)\b/i.test(o.trim()));
  if (yesNoOnly && /(are|r) you (currently )?(serving|on) (your |a |the )?notice/.test(q)) return decide(qRaw, options, now);
  if (yesNoOnly && (/notice.{0,30}\b(more|longer|greater) than \d+ days?/.test(q) || (/notice/.test(q) && /\b\d+ days? or less|\b(less than|within|up ?to|at most) \d+ days?/.test(q)))) return decide(qRaw, options, now);
  if (/last working (day|date)|\blwd\b|relieving date/.test(q)) return kind === 'text' ? decide(qRaw, [], now) : null;
  if (/notice period|how soon (can )?you (can )?join|when can you (join|start)|join.*\bdays\b|\bdays\b.*join|availability to join/.test(q)) {
    if (left === null) return null;
    if (kind === 'text') {
      if (/official/.test(q)) return num((p.work || {}).officialNoticeDays) === null ? null : { text: String(p.work.officialNoticeDays) };
      return { text: String(/\bjoin\b|joining|\bstart\b/.test(q) && !/notice/.test(q) && serving() ? left + 1 : left) };
    }
    return { pick: pickNotice(options, left) };
  }
  // pay as numbers: rupees -> the full figure, otherwise lakhs
  const money = (lpa) => (/\b(inr|rupees|rs)\b/.test(q) && !/\b(lpa|lakhs?|lacs?)\b/.test(q) ? String(Math.round(lpa * 100000)) : String(lpa));
  if (/\b(ctc|salary|compensation|package|pay)\b/.test(q) && /\busd\b|\bdollars?\b|\$|\beur\b|\beuros?\b|\bgbp\b|\bpounds?\b|\baed\b|\bsgd\b/.test(q)) return null;
  if (/expect(ed|ing)\b(?!.{0,40}\b(month(ly)?|hour(ly)?|daily|per day)\b)[\s/a-z-]{0,30}\b(ctc|salary|compensation|package)\b|\bectc\b|salary expectation|expected annual/.test(q)) return kind === 'text' && num(pay.expectedLPA) !== null ? { text: money(Number(pay.expectedLPA)) } : null;
  if (!/\bexpect/.test(q) && /(current|present|last drawn)[\s/a-z]{0,25}(ctc|salary|compensation|package)|\bcctc\b/.test(q)) return kind === 'text' && num(pay.currentLPA) !== null ? { text: money(Number(pay.currentLPA)) } : null;
  if (kind === 'text' && /linkedin (profile|url|link)|^linkedin$|profile url/.test(q)) return c.linkedin ? { text: c.linkedin } : null;
  if (kind === 'text' && /github (profile|url|link)|^github$/.test(q)) return c.github ? { text: c.github } : null;
  if (kind === 'text' && /^website$|^website,? (blog,? )?(or |and |\/ ?)?(blog|portfolio)\s*\*?$|^(personal |portfolio )?(website|portfolio)( url| link)?$|\b(online )?portfolio (url|link|website)\b/.test(q)) { const u = c.website || c.github; return u ? { text: u } : null; }
  if (kind === 'text' && /^(mobile|phone|contact|cell)( phone)?( number| no\.?)\s*\*?$/.test(q)) return c.phone ? { text: c.phone } : null;
  if (/^(current )?country( of residence)?\s*\*?$/.test(q) && c.country) return options.length ? { pick: opt(new RegExp(`^${esc(String(c.country).toLowerCase())}\\b`)) || null } : { text: c.country };
  if (/(phone|mobile|contact)[^?]{0,15}country code|country code[^?]{0,15}(phone|mobile)|^country code\*?$/.test(q) && options.length && c.phoneCountryCode) {
    const code = String(c.phoneCountryCode).replace(/[^0-9]/g, '');
    return { pick: options.find((o) => new RegExp(`\\+\\s?${code}\\b`).test(o)) || null };
  }
  if (/bachelor|\bb\.?\s?tech\b|\bb\.e\.?(?=\s|$|,)|undergraduate degree|graduat(e|ion) degree/.test(q) && /degree|education|qualification|completed|graduat|bachelor/.test(q) && options.length) return decide(qRaw, options, now);
  const d = decide(qRaw, options, now);
  if (d && d.min) return { ...d, text: String(Math.floor(Number(d.min))), exact: d.text }; // a per-skill breakdown does not fit a number box: lowest figure
  if (d && d.text && /^\d+\.\d+$/.test(d.text)) return { ...d, text: String(Math.floor(Number(d.text))), exact: d.text }; // LinkedIn wants whole years
  return d;
}

module.exports = { decide, liDecide, skillYears, skillBreakdown, setCompany, setProfile, profile, pickRange, offStackJd, noticeLeft, pickNotice, namedCities };
