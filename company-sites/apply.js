// Company-site applications: fill the application form on a company's own site / ATS from your profile only.
//
// Usage: node company-sites/apply.js --read|--dry|--live|--auto [--preview] [--only=<part of host, company or url>]
//        node company-sites/apply.js --read|--dry|--live --url=<url> --company=<name> --title=<job title> [--site=Naukri|LinkedIn]
//   Targets come from data/sites-survey.json (written by company-sites/survey.js) unless --url is given.
//   --read     list the form's fields and what would go in each; nothing is typed
//   --dry      fill the form, read the values back, take a full-page screenshot; NEVER submits
//   --live     fill and submit, ONLY for a url listed in data/sites-approved.json (a JSON list of urls you add after
//              looking at the --dry result)
//   --auto     go through the survey list and send on your standing OK, but only when every filled field is a standard
//              profile field (contact, current job, total experience, notice, pay, resume, terms consent), the page shows
//              the expected job and company, and there is no captcha, login or anti-bot field. Anything else is left
//              unsent as NEEDS_YOUR_OK (or BLOCKED when a field has no answer). Caps: MAX_COMPANY_SITES_PER_DAY sends a
//              day (live + auto), 2 per company a day, 10+ minutes between sends.
//   --preview  with --auto: decide and fill, but send nothing and do not wait between jobs
// Rules: no login pages (no password is ever typed, no account is created), no captcha solving (a visible challenge =
// not sent, the tab is left open for you), a required field without an answer = not sent, the job on the page must be
// the job expected. An application counts as sent only when the site shows its own thank-you text (SUBMITTED_CONFIRMED).
const path = require('path');
const fs = require('fs');
const { settings, dataFile, readJson, writeJson, loadProfile, resumePath } = require('../lib/config');
const { attach, sleep, rand } = require('../lib/browser');
const { decide, liDecide, setCompany, setProfile, pickRange } = require('../lib/answers');
const { cityWords, filtersFor } = require('../linkedin/apply');

const PER_COMPANY = 2;
const GAP_MS = 10 * 60 * 1000;
// The "why" of a filled field that --auto may send without asking (see answerFor). Anything else = NEEDS_YOUR_OK.
const STANDARD = /^(first name|last name|name|email|country code|phone|linkedin|github|website|location|state|country|job applied for|current company|current designation|total experience|experience months|source|resume pdf|resume link|terms \/ privacy consent|notice period|current ctc|expected ctc)/i;
const AI_CONSENT = /\b(ai|artificial intelligence)\b|automated (decision|screening|processing)|\badmt\b|\baedt\b/i;
const MARKETING = /marketing|newsletter|subscribe|promot|offers|updates about|job alerts?|whatsapp|\bsms\b|talent (community|pool|network)|share (my|your) (data|information|details|profile) with/i;

const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = (w) => `(?<![a-z0-9])${esc(String(w).toLowerCase().trim())}(?![a-z0-9])`;
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\d?\./, ''); } catch (e) { return ''; } };
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

// ---------------- your facts, from the profile ----------------
let P = null, ME = null;
let CITY_RE = /(?!)/, CITY_SRC = '(?!)', COUNTRY_RE = null, CODE_RE = null, SKILL_RE = /(?!)/, STACK = /(?!)/, CORE = null, MAX_YEARS = null;
let RESUME = '', RESUME_STEM = '', RESUME_LINK = '', SITE_ANSWERS = [];

function useProfile(p) {
  P = p; setProfile(p);
  const c = p.contact || {}, w = p.work || {}, ed = p.education || {}, r = p.resume || {};
  const total = num(w.totalExperienceYears);
  ME = {
    first: c.firstName || '', last: c.lastName || '', name: [c.firstName, c.lastName].filter(Boolean).join(' '),
    email: c.email || '', phone: String(c.phone || ''), code: String(c.phoneCountryCode || '').trim(),
    city: c.city || '', state: c.state || '', country: c.country || '',
    linkedin: c.linkedin || '', github: c.github || '', website: c.website || '',
    company: w.currentCompany || '', designation: w.currentTitle || '',
    college: ed.college || '', gradYear: ed.graduationYear ? String(ed.graduationYear) : '',
    total, totalExp: total === null ? '' : String(total), expYears: total === null ? '' : String(Math.floor(total)), expMonths: total === null ? '' : String(Math.round((total - Math.floor(total)) * 12)),
  };
  const cw = cityWords(c.city, c.cityAliases || []);
  CITY_RE = cw.length ? new RegExp(cw.map(wordRe).join('|'), 'i') : /(?!)/;
  CITY_SRC = CITY_RE.source;
  COUNTRY_RE = ME.country ? new RegExp(wordRe(ME.country), 'i') : null;
  const digits = ME.code.replace(/[^0-9]/g, '');
  CODE_RE = digits ? new RegExp(`\\+\\s?${digits}(?!\\d)`) : null;
  const words = [...(p.skills || []).flatMap((s) => [s && s.name, ...((s && s.aliases) || [])]), ...(p.lacks || [])].filter(Boolean).map((x) => String(x).toLowerCase().trim()).filter((x) => x.length > 1);
  SKILL_RE = words.length ? new RegExp([...new Set(words)].map(wordRe).join('|'), 'i') : /(?!)/;
  const f = ((p.search || {}).filter) || {};
  const parts = [f.coreStack, f.goodTitle].filter(Boolean);
  STACK = parts.length ? new RegExp(parts.map((s) => `(?:${s})`).join('|'), 'i') : /(?!)/;
  const F = filtersFor(p);
  CORE = F.coreStack; MAX_YEARS = F.maxYears;
  RESUME = resumePath(p);
  RESUME_STEM = RESUME ? path.basename(RESUME, path.extname(RESUME)) : '';
  RESUME_LINK = String(r.url || '').trim();
  // profile.siteAnswers: [{ host, label, option, value }]; host / label / option are patterns (case-insensitive).
  // An entry matches a field on a site whose address matches `host`, by its label, or by one of its options (a radio
  // group whose question cannot be read), or both. `value` is typed / chosen; with `option` the matching option is chosen.
  SITE_ANSWERS = [];
  for (const [i, a] of (p.siteAnswers || []).entries()) {
    if (!a || !a.host || (!a.label && !a.option)) { console.log(`profile.siteAnswers[${i}] ignored: it needs "host" and "label" or "option"`); continue; }
    try {
      SITE_ANSWERS.push({ host: new RegExp(a.host, 'i'), label: a.label ? new RegExp(a.label, 'i') : null, option: a.option ? new RegExp(a.option, 'i') : null, value: a.value });
    } catch (e) { console.log(`profile.siteAnswers[${i}] ignored: ${e.message}`); }
  }
}

// ---------------- what goes into one field ----------------
// Returns { value, why } (type / choose), { file, why }, { check: true, why }, { skip: why } (leave it) or { block: why }
// (a required field without an answer: the form is not sent). `why` also decides whether --auto may send (STANDARD).
function answerFor(f, row) {
  if (!ME) useProfile(loadProfile({ allowExample: true })); // offline tests; the runner sets your profile first
  const label = String(f.label || '');
  const L = label.toLowerCase().replace(/\*/g, ' ').replace(/\s+/g, ' ').trim();
  const k = f.kind;
  const opts = f.options || [];
  const pickOpt = (re) => opts.find((o) => re.test(String(o).toLowerCase()));
  const val = (v, why) => ({ value: v, why });
  const need = (why) => (f.required ? { block: why } : { skip: why });
  const fact = (v, why) => (v !== undefined && v !== null && String(v) !== '' ? val(String(v), why) : need(`${why.split(' (')[0]}: not in your profile`));
  // spam traps ("honeypot" fields) must stay empty, whatever they are labelled
  if (/honey|gotcha|bot.?field|leave (this )?(field )?(empty|blank)/i.test(`${f.name || ''} ${f.domId || ''} ${label}`)) return { skip: 'spam-trap field, left empty' };
  // your own answer for this site (profile.siteAnswers)
  const where = `${row.url || ''} ${row.finalHost || ''}`;
  const sa = SITE_ANSWERS.find((x) => x.host.test(where) && (!x.label || x.label.test(label.replace(/\*/g, '').trim())) && (!x.option || opts.some((o) => x.option.test(String(o).trim()))));
  if (sa) {
    if (k === 'checkbox') return /^(yes|true|tick|ticked|agree|accept)$/i.test(String(sa.value || '').trim()) ? { check: true, why: 'your answer in profile.siteAnswers' } : need('your answer in profile.siteAnswers: leave it unticked');
    const v = sa.option ? opts.find((o) => sa.option.test(String(o).trim())) : sa.value;
    if (v !== undefined && v !== null && String(v) !== '') return val(String(v), 'your answer in profile.siteAnswers');
  }
  if (/resume (link|url)|cv (link|url)|link to (your )?(resume|cv)|(drive|dropbox) link/i.test(label)) return RESUME_LINK ? val(RESUME_LINK, 'resume link') : need('resume link: profile.resume.url is empty');
  // Two controls with the same label but different names: the name attribute (or the placeholder) decides.
  // Whole words only: the name "fullname" contains "lname".
  if (/(^|[^a-z])(last.?name|surname|lname)([^a-z]|$)/i.test(f.name || '') && !/last|full/.test(L)) return fact(ME.last, `last name (from the field name; its label says "${label.slice(0, 30)}")`);
  if (/last name|surname/i.test(f.placeholder || '') && !/last name|surname/.test(L)) return fact(ME.last, `last name (from the placeholder; its label says "${label.slice(0, 30)}")`);
  if (/(^|[^a-z])(first.?name|fname)([^a-z]|$)/i.test(f.name || '') && /last name|surname/.test(L)) return fact(ME.first, 'first name (from the field name)');

  if (k === 'file') {
    // some systems label every upload box "Attach": the field's own id / name says which is which
    const ID = `${f.name || ''} ${f.domId || ''}`.toLowerCase();
    if (/autofill|auto-fill|parse|import/.test(L) || /autofill/.test(ID)) return { skip: 'autofill upload, not the resume field' };
    if (/cover/.test(L) || /cover/.test(ID)) return need('cover letter file');
    // the only file box of the form, labelled "Attach" / "Upload", or already holding a file ("Replace file"), is the resume
    const isResume = /resume|\bcv\b|curriculum/.test(`${L} ${ID}`) || (/attach|upload|replace|change|remove/.test(L) && f.onlyFile);
    if (!isResume) return need('file field that is not clearly the resume');
    return RESUME ? { file: RESUME, why: 'resume PDF' } : need('resume PDF: no resume set (RESUME_PATH in .env)');
  }
  if (k === 'checkbox') {
    if (AI_CONSENT.test(L)) return need('consent to AI / automated screening: needs your OK (profile.siteAnswers)');
    if (MARKETING.test(L)) return need('marketing / data-sharing checkbox: never ticked');
    if (/privacy|terms|consent|i agree|agree to|acknowledg|i have read|gdpr|data protection|processing of my|declare|certify that/.test(L)) {
      return (P.consent || {}).tickPrivacyTerms ? { check: true, why: 'terms / privacy consent' } : need('terms / privacy consent: profile.consent.tickPrivacyTerms is not true');
    }
    return need('checkbox that is not a terms/privacy consent');
  }
  if (/search|newsletter|subscribe/.test(L) && !f.required) return { skip: 'not part of the application' };
  // "If yes, please give ..." follows a Yes/No question: left empty, or for you when it is required
  if (/^if (yes|so|applicable)\b/.test(L)) return f.required ? need('follow-up to a Yes/No question') : { skip: 'follow-up to a Yes/No question, left empty' };
  // ---- identity / contact ----
  if (/first name|given name|^fname/.test(L)) return fact(ME.first, 'first name');
  if (/last name|surname|family name|^lname/.test(L)) return fact(ME.last, 'last name');
  if (/middle name/.test(L)) return { skip: 'middle name' };
  if (/(^|\b)(full |your |candidate'?s? |applicant'?s? )?name\b/.test(L) && !/company|father|mother|reference|referr|spouse|college|school|university|employer|manager|institut|organi[sz]ation|project|file/.test(L)) return fact(ME.name, 'name');
  if (/e-?mail/.test(L)) return k === 'select' ? need('email as a list') : fact(ME.email, 'email');
  if (/country code|dial code|phone code|\bisd\b/.test(L) || (k === 'select' && /phone|mobile/.test(L) && CODE_RE && opts.some((o) => CODE_RE.test(o)))) {
    if (!ME.code) return need('phone country code: contact.phoneCountryCode is empty');
    if (k === 'select') { const o = (CODE_RE && opts.find((x) => CODE_RE.test(x))) || (COUNTRY_RE && pickOpt(COUNTRY_RE)); return o ? val(o, 'country code') : need('country code list without yours'); }
    return val(ME.code, 'country code');
  }
  if (/phone|mobile|contact (number|no)|whatsapp|\bcell\b/.test(L)) {
    if (!ME.phone) return need('phone: not in your profile');
    return val(f.type === 'tel' && /\+/.test(f.placeholder || '') && ME.code ? `${ME.code} ${ME.phone}` : ME.phone, 'phone');
  }
  if (/linked ?in/.test(L)) return fact(ME.linkedin, 'LinkedIn');
  if (/git ?hub/.test(L)) return fact(ME.github, 'GitHub');
  if (/portfolio|personal (web)?site|^website|website( url| link)?$|^url$/.test(L)) return fact(ME.website || ME.github, 'website');
  // ---- location ----
  if (/^(current |present )?(city|location)$|current (city|location)|present (city|location)|city of residence|where are you (currently )?(based|located)|preferred (job )?location|^location\b/.test(L)) {
    if (k === 'select' || k === 'radio') { const o = opts.find((x) => CITY_RE.test(x)); return o ? val(o, 'location') : need('location list without your city'); }
    if (!ME.city) return need('location: contact.city is empty');
    return k === 'combobox' ? { value: ME.city, match: CITY_SRC, why: 'location' } : val(ME.city, 'location');
  }
  // an optional State list is often for one other country only: left empty
  if (/^state\b|state of residence/.test(L) && !f.required && (k === 'select' || k === 'combobox')) return { skip: 'optional state list, left empty' };
  if (/^state\b|state of residence/.test(L)) {
    if (!ME.state) return need('state: contact.state is empty');
    if (k !== 'select') return val(ME.state, 'state');
    const o = pickOpt(new RegExp(wordRe(ME.state), 'i')); return o ? val(o, 'state') : need('state list without your state');
  }
  if (/^country\b|country of residence/.test(L)) {
    if (!ME.country) return need('country: contact.country is empty');
    if (k !== 'select') return val(ME.country, 'country');
    const o = pickOpt(new RegExp(`^${esc(ME.country.toLowerCase())}$`)); return o ? val(o, 'country') : need('country list without your country');
  }
  if (/address|pin ?code|postal|zip/.test(L)) return need('address / pincode: not in the profile');
  // ---- job applied for ----
  if (/applying for|apply(ing)? for|position|post applied|role applied|job (title|opening|role)|^role$|vacanc|opening|designation applied/.test(L) && !/current|present|last/.test(L)) {
    if (k === 'select' || k === 'radio') {
      const t = (row.title || '').toLowerCase();
      const words = t.split(/[^a-z0-9.+#]+/).filter((w) => w.length > 2 && !/developer|engineer|senior|stack/.test(w));
      const hit = opts.find((o) => o.toLowerCase() === t) || opts.find((o) => words.some((w) => o.toLowerCase().includes(w))) || (CORE ? opts.find((o) => CORE.test(o)) : null);
      return hit ? val(hit, 'job applied for') : need('job list without this job');
    }
    return row.title ? val(row.title, 'job applied for') : need('job applied for: the job title is unknown');
  }
  // ---- current job ----
  if (/current (company|employer|organi[sz]ation)|present (company|employer)|^company( name)?$|^employer|last (company|employer)/.test(L)) return fact(ME.company, 'current company');
  if (/current (job )?(title|designation|role|position)|^designation$|present designation/.test(L)) return fact(ME.designation, 'current designation');
  // ---- experience as separate years / months boxes (a box that names a skill goes to the answer rules below) ----
  if (/experience/.test(L) && /\(?\byears?\)?$|in years/.test(L) && !/how many|relevant/.test(L) && !SKILL_RE.test(L) && k !== 'select') return fact(k === 'number' ? ME.expYears : ME.totalExp, 'total experience');
  if (/experience/.test(L) && /months?\)?$/.test(L) && !SKILL_RE.test(L) && k !== 'select') return fact(ME.expMonths, 'experience months');
  if (/^(total |overall )?(work |professional )?experience$|^total (professional |work )?experience|^years of experience$|^experience$/.test(L)) {
    if (k === 'select' || k === 'radio') {
      if (ME.total === null) return need('total experience: not in your profile');
      const o = pickRange(opts, ME.total); return o ? val(o, 'total experience') : need(`experience list without ${ME.total} years`);
    }
    return fact(k === 'number' ? ME.expYears : ME.totalExp, 'total experience');
  }
  // ---- education ----
  if (/college|university|institut|school/.test(L)) return fact(ME.college, 'college');
  if (/(year of |graduation |passing |pass(ed)? out )(year|passing|graduation)|graduation year|year of graduation|passing year/.test(L)) return fact(ME.gradYear, 'graduation year');
  if (/percentage|cgpa|gpa|marks|grade/.test(L)) return need('marks / grade: left for you');
  if (/\bsex\b|pronoun|marital|religion|caste|disabilit|veteran|ethnic|race/.test(L)) return need('personal detail: left for you');
  if (/how did you (hear|find|come)|source|where did you (hear|find|see)|referred through|channel/.test(L) && !/referr(al|ed) by|employee/.test(L)) {
    const site = (row.site || '').toLowerCase();
    // where the job was really found: Naukri, LinkedIn, or the company's own careers page
    const names = site === 'naukri' ? ['Naukri', 'Job portal', 'Job board', 'Online', 'Other'] : site === 'linkedin' ? ['LinkedIn', 'Job portal', 'Social media', 'Online', 'Other'] : ['Company website', 'Careers page', 'Career site', 'Website', 'Job board', 'Online', 'Other'];
    if (k === 'select' || k === 'radio') { const o = names.map((n) => pickOpt(new RegExp(n, 'i'))).find(Boolean); return o ? val(o, 'source') : need('source list'); }
    if (k === 'combobox') return { value: names[0], candidates: names, why: 'source' };
    return val(names[0], 'source');
  }
  if (/cover letter|why (do you|should we)|tell us about|about yourself|additional (info|information|comments)|anything else|message|motivation|summary/.test(L)) return need('free-text essay: needs your own words (add them to profile.siteAnswers for this site)');
  // ---- everything else: the shared answer rules ----
  setCompany(row.company, row.title);
  const kind = k === 'select' ? 'select' : (k === 'radio' || k === 'buttons') ? 'radio' : 'text';
  // "Will you require relocation support?" is not "are you willing to relocate": for a job in your own city the answer
  // is No; for another city it goes to you. (A Naukri row has no location field, but its job URL names the cities.)
  if (/relocation (support|assistance|package|allowance|benefits?|help)|require (any )?relocation|need (any )?relocation/.test(L)) {
    const here = CITY_RE.test(`${row.loc || ''} ${row.title || ''} ${row.jobLoc || ''} ${row.jobUrl || ''}`) || CITY_RE.test(L);
    if (!here) return need('relocation support for a job outside your city');
    const why = 'job in your own city: no relocation support';
    if (k === 'combobox') return { value: 'No', candidates: ['No', 'No -', 'No, I'], why };
    return opts.length ? (pickOpt(/^no\b/) ? val(pickOpt(/^no\b/), why) : need('relocation-support list without No')) : val('No', why);
  }
  // A combobox shows its options only when opened, so a yes/no question arrives without options: it is decided as
  // Yes/No and the chosen word is typed into the combobox.
  const ynQ = k === 'combobox' && !opts.length && /^(have|do|did|are|were|will|would|can|is)\b/i.test(label.trim());
  let d = decide(label, ynQ ? ['Yes', 'No'] : opts);
  if (!d || (kind !== 'text' && !d.pick)) d = liDecide(label, ynQ ? ['Yes', 'No'] : opts, ynQ ? 'radio' : kind);
  if (ynQ && d && d.pick) return { value: d.pick, candidates: [d.pick], why: 'answer rules' };
  if (d && d.dob) return val(f.type === 'date' ? `${d.dob[2]}-${d.dob[1]}-${d.dob[0]}` : `${d.dob[0]}/${d.dob[1]}/${d.dob[2]}`, 'date of birth');
  // notice and pay are standard fields; any other rule answer is a screening question (not standard)
  const tag = /notice/.test(L) ? 'notice period' : /expected/.test(L) && /ctc|salary|compensation|package|pay\b/.test(L) ? 'expected CTC' : /current|present|last drawn/.test(L) && /ctc|salary|compensation|package|pay\b/.test(L) ? 'current CTC' : 'answer rules';
  if (d && kind !== 'text' && d.pick) return val(d.pick, tag);
  if (d && kind === 'text') {
    let v = d.exact || d.text || d.pick;
    if (k === 'number' || f.numeric) {
      const n = [d.text, d.alt, d.exact, d.min].map((x) => String(x || '').trim()).find((x) => /^\d+(\.\d+)?$/.test(x));
      if (!n) return need(`number box, the rules give "${v}"`);
      v = (f.step === '1' || f.step === '') ? String(Math.floor(Number(n))) : n;
    }
    if (v) return val(String(v), tag);
  }
  return need('no answer in your profile');
}

// ---------------- page side ----------------
// Marks every control of the application form with data-xf and returns their descriptions.
const scanForm = () => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const st = getComputedStyle(e); return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0.05; };
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const strip = (n) => { const c = n.cloneNode(true); c.querySelectorAll('input,select,textarea,option,button,svg,[role="option"],[role="listbox"]').forEach((x) => x.remove()); return clean(c.innerText || c.textContent); };
  const labelOf = (e) => {
    let t = '';
    if (e.id) { const l = document.querySelector(`label[for="${CSS.escape(e.id)}"]`); if (l) t = strip(l); }
    if (!t) { const l = e.closest('label'); if (l) t = strip(l); }
    if (!t && e.getAttribute('aria-labelledby')) t = clean(e.getAttribute('aria-labelledby').split(/\s+/).map((i) => (document.getElementById(i) || {}).innerText || '').join(' '));
    if (!t) t = clean(e.getAttribute('aria-label'));
    // Text around the control, but only from a wrapper that holds THIS control alone: a wrapper holding several fields
    // would give "Full Name Email Phone ..." as one label.
    if (!t) {
      const ctl = (n) => [...n.querySelectorAll('input:not([type="hidden"]), select, textarea')].filter((x) => x !== e && !(e.type === 'radio' && x.name === e.name));
      let n = e.parentElement;
      for (let i = 0; i < 5 && n && n !== document.body && !t; i++) {
        if (ctl(n).length) break;
        const own = strip(n);
        if (own && own.length <= 140) { t = own; break; }
        const prev = n.previousElementSibling;
        if (prev && !ctl(prev).length && !prev.querySelector('input,select,textarea')) { const pt = strip(prev); if (pt && pt.length <= 140) { t = pt; break; } }
        n = n.parentElement;
      }
      if (!t) { const prev = e.previousElementSibling; if (prev && !prev.querySelector('input,select,textarea')) { const pt = strip(prev); if (pt && pt.length <= 140) t = pt; } }
      // A placeholder that names the field beats nearby text that does not (an email box under a newsletter line).
      const ph = clean(e.getAttribute('placeholder'));
      const KNOWN = /name|e-?mail|phone|mobile|contact|resume|\bcv\b|location|city|experience|ctc|salary|notice|linkedin|github|portfolio|position|role|company|designation|qualification/i;
      if (ph && KNOWN.test(ph) && !KNOWN.test(t)) t = ph;
    }
    if (!t) t = clean(e.getAttribute('placeholder'));
    if (!t) t = clean(e.getAttribute('name'));
    return t.slice(0, 220);
  };
  // the application form: the <form> holding a file input, else the one with the most visible fields, else the page
  const forms = [...document.querySelectorAll('form')];
  const count = (f) => [...f.querySelectorAll('input,select,textarea')].filter((e) => e.type === 'file' || vis(e)).length;
  let scope = forms.find((f) => f.querySelector('input[type="file"]')) || forms.sort((a, b) => count(b) - count(a))[0];
  if (!scope || count(scope) < 2) scope = document.body;
  const out = [];
  let n = 0;
  // a fresh read: drop the marks of an earlier read, so an old box and a new box can never share a number
  document.querySelectorAll('[data-xf]').forEach((x) => x.removeAttribute('data-xf'));
  const mark = (e) => { const id = String(n++); e.setAttribute('data-xf', id); return id; };
  const req = (e, label) => !!(e.required || e.getAttribute('aria-required') === 'true' || /\*/.test(label));
  const seenRadio = new Set();
  for (const e of scope.querySelectorAll('input, select, textarea')) {
    const type = (e.getAttribute('type') || (e.tagName === 'SELECT' ? 'select' : e.tagName === 'TEXTAREA' ? 'textarea' : 'text')).toLowerCase();
    if (['hidden', 'submit', 'button', 'reset', 'image', 'search'].includes(type)) continue;
    if (type !== 'file' && type !== 'radio' && type !== 'checkbox' && !vis(e)) continue;
    if (e.closest('[class*="g-recaptcha"], [class*="grecaptcha"]')) continue;
    if (type === 'radio') {
      if (seenRadio.has(e.name)) continue; seenRadio.add(e.name);
      const group = e.name ? [...scope.querySelectorAll(`input[type="radio"][name="${CSS.escape(e.name)}"]`)] : [e];
      const fsEl = e.closest('fieldset');
      let q = clean(fsEl && fsEl.querySelector('legend') ? fsEl.querySelector('legend').innerText : '');
      if (!q) { const rg = e.closest('[role="radiogroup"]'); if (rg) q = clean(rg.getAttribute('aria-label')) || (rg.getAttribute('aria-labelledby') ? clean((document.getElementById(rg.getAttribute('aria-labelledby')) || {}).innerText) : ''); }
      const opts = group.map((g) => ({ id: mark(g), label: labelOf(g), checked: g.checked }));
      // the question can sit ABOVE the box holding the options; text made only of the option labels ("YesNo") is not
      // a question
      if (!q) {
        let p = e.parentElement; while (p && group.some((g) => !p.contains(g))) p = p.parentElement;
        const onlyOpts = (t) => t.replace(/\s+/g, '').toLowerCase() === opts.map((o) => o.label).join('').replace(/\s+/g, '').toLowerCase();
        for (let i = 0; i < 4 && p && p !== document.body && !q; i++) {
          const prev = p.previousElementSibling;
          if (prev && !prev.querySelector('input,select,textarea')) { const t = strip(prev); if (t && t.length <= 300 && !onlyOpts(t)) q = t; }
          if (!q) { const own = strip(p); if (own && own.length <= 300 && !onlyOpts(own)) q = own; }
          p = p.parentElement;
        }
      }
      out.push({ kind: 'radio', label: q, options: opts.map((o) => o.label), optIds: opts.map((o) => o.id), required: group.some((g) => g.required) || /\*/.test(q), value: (opts.find((o) => o.checked) || {}).label || '' });
      continue;
    }
    const label = labelOf(e);
    const base = { xf: mark(e), label, type, required: req(e, label), name: e.getAttribute('name') || '', domId: e.id || '', placeholder: e.getAttribute('placeholder') || '', step: e.getAttribute('step') || '', numeric: /numeric|decimal/.test(e.getAttribute('inputmode') || '') || /^\[?0-9|\\d/.test(e.getAttribute('pattern') || '') };
    if (type === 'file') { out.push({ ...base, kind: 'file', accept: e.getAttribute('accept') || '', hasFile: !!(e.files && e.files.length) }); continue; }
    if (type === 'checkbox') { out.push({ ...base, kind: 'checkbox', value: e.checked }); continue; }
    if (e.tagName === 'SELECT') { out.push({ ...base, kind: 'select', options: [...e.options].map((o) => clean(o.textContent)).filter((t) => t && !/^(select|choose|--|please select)/i.test(t)), value: e.selectedIndex > 0 ? clean(e.options[e.selectedIndex].textContent) : '' }); continue; }
    if (e.getAttribute('role') === 'combobox' || e.getAttribute('aria-autocomplete') === 'list' || e.getAttribute('list')) { out.push({ ...base, kind: 'combobox', value: e.value }); continue; }
    out.push({ ...base, kind: type === 'textarea' ? 'textarea' : ['email', 'tel', 'number', 'url', 'date'].includes(type) ? type : 'text', value: e.value });
  }
  // Yes / No answered with two buttons
  for (const b of scope.querySelectorAll('button')) {
    if (clean(b.innerText) !== 'Yes' || !vis(b)) continue;
    const p = b.parentElement; const bs = [...p.querySelectorAll(':scope > button')];
    if (bs.length !== 2 || clean(bs[1].innerText) !== 'No') continue;
    let c = p.parentElement, q = '';
    for (let i = 0; i < 4 && c && !q; i++) { const l = c.querySelector('label'); q = l ? strip(l) : ''; if (!q) { q = strip(c); if (q.length > 220) q = ''; } c = c.parentElement; }
    const ids = bs.map((x) => mark(x));
    out.push({ kind: 'buttons', label: q, options: ['Yes', 'No'], optIds: ids, required: /\*/.test(q), value: bs.find((x) => /selected|active|checked/i.test(x.className) || x.getAttribute('aria-pressed') === 'true') ? 'set' : '' });
  }
  const allFiles = out.filter((f) => f.kind === 'file');
  if (allFiles.length === 1) allFiles[0].onlyFile = true;
  // what would be pressed to send it, and is there a captcha the visitor has to solve?
  const submits = [...scope.querySelectorAll('button, input[type="submit"], a[role="button"]')].filter(vis).map((b) => clean(b.innerText || b.value)).filter((t) => /submit|apply|send/i.test(t) && !/filter|search|login|sign in/i.test(t));
  const frames = [...document.querySelectorAll('iframe')];
  const challenge = frames.some((f) => /recaptcha\/api2\/anchor|hcaptcha|turnstile|challenges\.cloudflare/i.test(f.src || '') && vis(f) && f.getBoundingClientRect().height > 40 && !f.closest('.grecaptcha-badge'));
  // A text box placed far off the screen or named as a honeypot is there to catch scripts: such a site does not want
  // a form sent by script, so the job goes to you.
  const trap = [...scope.querySelectorAll('input:not([type="hidden"]):not([type="file"]):not([type="radio"]):not([type="checkbox"]), textarea')].some((e) => { const r = e.getBoundingClientRect(); return (r.width > 0 && r.right < -300) || /honey.?pot|(^|[-_ ])hp([-_ ]|$)/i.test(`${e.name} ${e.id} ${e.className} ${e.parentElement ? e.parentElement.className : ''}`); });
  const invisible = !!document.querySelector('.grecaptcha-badge') || frames.some((f) => /recaptcha/i.test(f.src || ''));
  const txt = clean(document.body.innerText).slice(0, 30000);
  return { fields: out, submits: [...new Set(submits)].slice(0, 4), captcha: challenge ? 'challenge' : invisible ? 'invisible' : '', trap, password: !!document.querySelector('input[type="password"]'), text: txt, url: location.href, inScope: scope !== document.body };
};

// `root` is the page, or the iframe that holds the form; keys go through `page`.
async function fillOne(root, page, f, a) {
  const loc = (xf) => root.locator(`[data-xf="${xf}"]`).first();
  if (a.file) { await loc(f.xf).setInputFiles(a.file); await sleep(2500); return; }
  if (a.check) {
    // styled checkboxes hide the real input: try the input, then its label, then a DOM click
    const el = loc(f.xf);
    if (await el.isChecked().catch(() => false)) return;
    await el.check({ force: true, timeout: 3000 }).catch(() => {});
    if (!(await el.isChecked().catch(() => false)) && f.domId) await root.locator(`label[for="${f.domId}"]`).first().click({ timeout: 3000 }).catch(() => {});
    if (!(await el.isChecked().catch(() => false))) await el.evaluate((x) => x.click()).catch(() => {});
    return;
  }
  if (f.kind === 'select') { await loc(f.xf).selectOption({ label: a.value }).catch(async () => { const v = await loc(f.xf).evaluate((s, t) => { const o = [...s.options].find((x) => x.textContent.replace(/\s+/g, ' ').trim() === t); return o ? o.value : null; }, a.value); if (v !== null) await loc(f.xf).selectOption(v); }); return; }
  if (f.kind === 'radio' || f.kind === 'buttons') {
    const i = f.options.indexOf(a.value); const el = loc(f.optIds[i]);
    if (f.kind === 'radio') { await el.check({ force: true }).catch(async () => { await el.click({ force: true }); }); } else { await el.scrollIntoViewIfNeeded().catch(() => {}); await el.click(); }
    return;
  }
  const el = loc(f.xf);
  await el.scrollIntoViewIfNeeded().catch(() => {});
  await el.click({ timeout: 5000 }).catch(() => {});
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Backspace');
  if (f.type === 'date') { await el.fill(a.value).catch(() => {}); return; }
  await page.keyboard.type(String(a.value), { delay: rand(35, 80) });
  if (f.kind === 'combobox') {
    // a type-ahead list: choose the option that matches
    const tries = a.candidates && a.candidates.length ? a.candidates : [a.value];
    for (let i = 0; i < tries.length; i++) {
      if (i > 0) { await page.keyboard.press('Control+A'); await page.keyboard.press('Backspace'); await page.keyboard.type(String(tries[i]), { delay: rand(35, 80) }); }
      const want = String(tries[i]);
      const re = a.match ? new RegExp(a.match, 'i') : new RegExp('^\\s*' + esc(want) + '\\b', 'i');
      // long lists filter slowly: look for the option for up to ~6 s
      let opt = null;
      for (let w = 0; w < 8 && !opt; w++) {
        await sleep(w === 0 ? 1200 : 700);
        let o = root.locator('[role="option"]').filter({ hasText: re }).first();
        if (!(await o.count())) o = root.locator('[role="option"]').filter({ hasText: new RegExp(esc(want), 'i') }).first();
        if (await o.count()) opt = o;
      }
      if (opt) {
        // Some type-ahead lists do not take a mouse click on an option of a long list, so the option is chosen with the
        // keyboard: arrow down until the focused option is the wanted one, then Enter. Without a focus marker the mouse
        // is used.
        let done = false;
        for (let k = 0; k < 15 && !done; k++) {
          const focused = await root.locator('[role="option"][class*="focused"]').first().innerText({ timeout: 1000 }).catch(() => '');
          if (!focused) break;
          if (re.test(focused.trim())) { await page.keyboard.press('Enter'); done = true; break; }
          await page.keyboard.press('ArrowDown'); await sleep(200);
        }
        if (!done) await opt.click({ timeout: 5000 }).catch(() => {});
        a.value = want; return;
      }
    }
    await page.keyboard.press('Escape').catch(() => {});
  }
}

// The send button of THIS form (not any "Apply" button elsewhere on the page): a submit button inside the form that
// holds the filled fields, else the matching button nearest below the last field. Marks it data-xs="1".
const pickSubmit = () => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const st = getComputedStyle(e); return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none'; };
  const txt = (b) => (b.innerText || b.value || '').replace(/\s+/g, ' ').trim();
  const fields = [...document.querySelectorAll('[data-xf]')];
  const form = fields.length ? fields[0].closest('form') : null;
  const find = (scope) => {
    const real = [...scope.querySelectorAll('button, input[type="submit"], input[type="button"], a[role="button"]')].filter(vis).filter((b) => /submit|apply|send/i.test(txt(b)) && !/filter|search|log ?in|sign in|linkedin|indeed|cancel|autofill|upload|job alert|subscribe/i.test(txt(b)));
    if (real.length) return real;
    // widget "buttons" drawn as a div / span: only an exact "Submit" / "Submit application" / "Send" text, and nothing
    // clickable nested inside
    return [...scope.querySelectorAll('div[class*="btn"], span[class*="btn"], [role="button"]')].filter(vis).filter((b) => /^(submit|submit application|send application|send)$/i.test(txt(b)) && !b.querySelector('button, a, input, div[class*="btn"]'));
  };
  let cands = form ? find(form) : [];
  if (!cands.length) cands = find(document.body);
  const lastY = Math.max(0, ...fields.filter(vis).map((f) => f.getBoundingClientRect().bottom + scrollY));
  const below = cands.filter((b) => b.getBoundingClientRect().top + scrollY >= lastY - 5).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
  const pick = cands.find((b) => b.type === 'submit' && form && form.contains(b)) || below[0] || null;
  document.querySelectorAll('[data-xs]').forEach((x) => x.removeAttribute('data-xs'));
  if (!pick) return null;
  pick.setAttribute('data-xs', '1');
  return txt(pick);
};

// Is your resume on the form? A native file box keeps the name only in input.files (not in the page text); some
// systems swap the box for their own display (text, or title / aria-label attributes). `stem` = file name without .pdf.
const resumeShown = (stem) => {
  if (!stem) return false;
  const re = new RegExp(stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  if (re.test(`${document.body.innerText || ''} ${document.body.textContent || ''}`)) return true;
  if ([...document.querySelectorAll('input[type="file"]')].some((i) => i.files && [...i.files].some((f) => re.test(f.name)))) return true;
  return [...document.querySelectorAll('[title], [aria-label], [data-filename]')].some((e) => re.test(`${e.getAttribute('title')} ${e.getAttribute('aria-label')} ${e.getAttribute('data-filename')}`));
};

// The form can live in an iframe: pick the frame whose scan shows the most application fields.
async function bestRoot(pg, s0) {
  const score = (s) => (s ? s.fields.filter((f) => f.kind !== 'checkbox' && !/honey/i.test(f.name || '')).length + (s.fields.some((f) => f.kind === 'file') ? 3 : 0) : -1);
  let best = { root: pg, s: s0 };
  for (const fr of pg.frames()) {
    if (fr === pg.mainFrame()) continue;
    if (/recaptcha|hcaptcha|google\.com|facebook|youtube|doubleclick|hotjar|intercom|hubspot|stripe|clarity|tiktok|linkedin\.com\/px/i.test(fr.url())) continue;
    const s = await fr.evaluate(scanForm).catch(() => null);
    if (score(s) > score(best.s)) best = { root: fr, s, frameUrl: fr.url() };
  }
  return best;
}

// read the form back: what does each control hold now?
const readBack = (root, stem) => root.evaluate((stem) => {
  // text shown near a control (a type-ahead shows its choice beside the input; some systems clear the file input and
  // show the file name instead)
  const near = (e, levels) => { let n = e; for (let i = 0; i < levels && n; i++) { n = n.parentElement; if (n && n.innerText && n.innerText.trim()) return n.innerText.replace(/\s+/g, ' ').trim().slice(0, 300); } return ''; };
  const fileRe = stem ? new RegExp(stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[^\\s]*', 'i') : null;
  return [...document.querySelectorAll('[data-xf]')].map((e) => {
    let v;
    if (e.type === 'file') v = e.files && e.files.length ? e.files[0].name : (fileRe ? (near(e, 4).match(fileRe) || [''])[0] : '');
    else if (e.type === 'checkbox' || e.type === 'radio') v = e.checked;
    else if (e.tagName === 'SELECT') v = (e.options[e.selectedIndex] || {}).textContent;
    else if (e.tagName === 'BUTTON') v = /selected|active|checked/i.test(e.className) || e.getAttribute('aria-pressed') === 'true';
    else if (e.getAttribute('role') === 'combobox' || e.getAttribute('aria-autocomplete') === 'list') v = e.value || near(e, 3);
    else v = e.value;
    return { xf: e.getAttribute('data-xf'), v };
  });
}, stem);

module.exports = { answerFor, useProfile, scanForm, STANDARD };

// ======================================================================================================================
if (require.main === module) (async () => {
  const profile = loadProfile(); useProfile(profile);
  const MODE = process.argv.includes('--live') ? 'live' : process.argv.includes('--auto') ? 'auto' : process.argv.includes('--dry') ? 'dry' : 'read';
  const PREVIEW = process.argv.includes('--preview');
  const argv = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').slice(k.length + 3);
  const ONLY = argv('only').toLowerCase();
  const DAILY_CAP = settings.limits.companySitesPerDay;
  const LOG = dataFile('sites-log.json');
  const APPROVED = dataFile('sites-approved.json');
  const shot = (name) => dataFile('shots', name);
  if (RESUME && !fs.existsSync(RESUME)) throw new Error(`Resume not found at ${RESUME}. Fix RESUME_PATH in .env (or resume.path in profile.json).`);

  let targets = [];
  if (argv('url')) targets = [{ url: argv('url'), company: argv('company') || '', title: argv('title') || '', site: argv('site') || '' }];
  else {
    const all = readJson(dataFile('sites-survey.json'), null);
    if (!all) { console.log('No data/sites-survey.json yet: run node company-sites/survey.js first (or give --url=...).'); process.exit(1); }
    targets = all.filter((r) => (ONLY ? `${r.host} ${r.finalHost || ''} ${r.company} ${r.url}`.toLowerCase().includes(ONLY) : MODE === 'auto') && r.login !== 'login' && !/(^|\.)(linkedin|naukri)\.com$/i.test(r.host || hostOf(r.url)));
  }
  if (!targets.length) { console.log(`no target matches ${ONLY || '(give --only=<host, company or url part>, or use --auto)'}`); process.exit(1); }
  const approved = readJson(APPROVED, []);
  const log = readJson(LOG, []);
  const { browser, ctx } = await attach();
  const sameDay = (iso) => new Date(iso).toDateString() === new Date().toDateString();
  const isSend = (x) => (x.mode === 'live' || x.mode === 'auto') && (/^SUBMITTED|NEEDS_HUMAN/.test(x.status || '') || !!x.pressed);
  const sends = () => log.filter(isSend);
  const coKey = (c) => String(c || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const refused = new Set(); // hosts that answered 403 in this run

  for (const row of targets) {
    if (refused.has(hostOf(row.url))) { console.log(`\n(skipped ${row.company}: ${hostOf(row.url)} refused an earlier visit in this run)`); continue; }
    if ((MODE === 'live' || MODE === 'auto') && !(MODE === 'auto' && PREVIEW)) {
      const today = sends().filter((x) => sameDay(x.sentAt || x.at));
      if (today.length >= DAILY_CAP) { console.log(`\ndaily cap of ${DAILY_CAP} company-site sends reached (MAX_COMPANY_SITES_PER_DAY): stopped`); break; }
    }
    if (MODE === 'auto') {
      const prior = log.filter((x) => x.url === row.url && x.mode !== 'preview'); // a preview decides nothing
      if (prior.some((x) => isSend(x) || /^ALREADY_SENT/.test(x.status || ''))) continue;
      const last = prior[prior.length - 1];
      // already looked at: your call now
      if (last && /^(MISMATCH|LOGIN_SITE|NO_FORM|NEEDS_YOUR_OK|BLOCKED|NOT_FIT|SKIPPED|NO_SEND_BUTTON|HTTP_403|SUBMIT_ERRORS|NOT_SENT_MAILTO)/.test(last.status || '')) continue;
      const today = sends().filter((x) => sameDay(x.sentAt || x.at));
      if (today.filter((x) => coKey(x.company) === coKey(row.company)).length >= PER_COMPANY) continue;
      if (MAX_YEARS !== null && row.minYears != null && row.minYears > MAX_YEARS) continue;
      // pace: 10+ minutes after the last send (a little random on top)
      const lastSend = sends().map((x) => new Date(x.sentAt || x.at).getTime()).sort((a, b) => b - a)[0] || 0;
      const wait = lastSend + GAP_MS + rand(0, 3 * 60 * 1000) - Date.now();
      if (wait > 0 && !PREVIEW) { console.log(`\n(waiting ${Math.round(wait / 60000)} min to keep 10+ minutes between sends)`); await sleep(wait); }
    }
    const entry = { at: new Date().toISOString(), mode: MODE === 'auto' && PREVIEW ? 'preview' : MODE, site: row.site, company: row.company, title: row.title, url: row.url, fields: [] };
    console.log(`\n=== ${row.company} | ${row.title} | ${MODE.toUpperCase()}${PREVIEW ? ' (preview)' : ''}\n    ${row.url.slice(0, 120)}`);
    if (MODE === 'live' && !approved.includes(row.url)) { entry.status = 'NOT_APPROVED'; console.log('    not in data/sites-approved.json: live run refused'); log.push(entry); writeJson(LOG, log); continue; }
    // never send the same form twice: a confirmed OR an unclear earlier send both count as sent
    const sentBefore = log.find((x) => x.url === row.url && isSend(x));
    if (MODE === 'live' && sentBefore) { entry.status = 'ALREADY_SENT'; console.log(`    already sent on ${sentBefore.at} (${sentBefore.status}): not sent again`); log.push(entry); writeJson(LOG, log); continue; }
    const tab = await ctx.newPage();
    try {
      const resp = await tab.goto(row.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
      if (resp && resp.status() === 403) {
        entry.status = 'HTTP_403'; refused.add(hostOf(row.url));
        console.log('    HTTP 403: the site refused the visit; this site is left alone for the rest of the run');
        throw new Error('skip');
      }
      await sleep(6000);
      let s = await tab.evaluate(scanForm);
      // a job page whose form sits behind an Apply button: open it (pressing "Apply" on the company's page sends nothing)
      if (!s.fields.some((f) => f.kind === 'file') && s.fields.filter((f) => !['checkbox'].includes(f.kind)).length < 3) {
        const btn = tab.locator('a, button').filter({ hasText: /^\s*(apply|apply now|apply for this (job|position)|i['’]?m interested|apply online)\s*$/i }).first();
        entry.applyButtonFound = await btn.count();
        if (await btn.count()) {
          const [popup] = await Promise.all([ctx.waitForEvent('page', { timeout: 6000 }).catch(() => null), btn.click().catch(() => {})]);
          const p = popup || tab;
          await p.waitForLoadState('domcontentloaded').catch(() => {});
          await sleep(5000);
          if (popup) { await tab.close().catch(() => {}); }
          const now = popup || tab;
          s = await now.evaluate(scanForm);
          entry.openedVia = 'apply button';
          Object.defineProperty(entry, '_tab', { value: now, enumerable: false });
        }
      }
      const page = entry._tab || tab;
      const pageText = s.text;
      const br = await bestRoot(page, s);
      const root = br.root;
      s = br.s;
      if (br.frameUrl) { entry.frame = br.frameUrl.slice(0, 160); console.log(`    form found inside an iframe: ${br.frameUrl.slice(0, 90)}`); }
      entry.finalUrl = s.url;
      entry.captcha = s.captcha;
      entry.submits = s.submits;
      // guards (the job text sits on the page, the form may sit in an iframe: check both)
      const title = (row.title || '').toLowerCase();
      const titleWords = title.split(/[^a-z0-9.+#]+/).filter((w) => w.length > 3 && !/developer|engineer|senior|stack|full/.test(w));
      const allText = `${pageText} ${s.text}`;
      const relevant = STACK.test(allText) || titleWords.some((w) => allText.toLowerCase().includes(w));
      if (s.password) entry.status = 'LOGIN_SITE';
      else if (!relevant) entry.status = 'MISMATCH';
      else if (!s.fields.length) entry.status = 'NO_FORM';
      if (entry.status) {
        console.log(`    ${entry.status}${entry.status === 'MISMATCH' ? ': the page does not mention this job or your stack' : entry.status === 'LOGIN_SITE' ? ': the site wants a login (never done by the tool)' : ''} | apply button seen: ${entry.applyButtonFound || 0}${entry.openedVia ? ' (pressed)' : ''} | now at: ${s.url.slice(0, 100)}`);
        await page.screenshot({ path: shot(`${slug(row.company)}-${MODE}-${entry.status.toLowerCase()}.png`), fullPage: false }).catch(() => {});
      } else {
        const blocks = [];
        // 1) the resume first. Some systems read an uploaded resume and fill or redraw the other boxes; typing before
        // that finished can garble or empty them.
        let uploaded = false;
        const upRecs = [];
        if (MODE !== 'read') {
          const already = await root.evaluate(resumeShown, RESUME_STEM).catch(() => false);
          for (const f of s.fields.filter((x) => x.kind === 'file')) {
            const a = answerFor(f, row);
            if (!a.file) continue;
            const rec = { label: f.label.slice(0, 120), kind: 'file', required: f.required, action: 'file', value: path.basename(a.file), why: a.why || 'resume PDF', name: f.name };
            // a draft that already holds your resume: replacing it can redraw the form and lose the boxes, so the file
            // shown on the form is used as it is
            if (already && /replace|change|remove/i.test(f.label)) { rec.why = 'resume PDF (already attached)'; upRecs.push(rec); continue; }
            try { await fillOne(root, page, f, a); uploaded = true; } catch (e) { rec.action = 'FILL_FAILED'; rec.why = e.message.split('\n')[0].slice(0, 90); blocks.push(rec); }
            upRecs.push(rec);
          }
          if (uploaded) { await sleep(8000); s = await root.evaluate(scanForm); }
        }
        // 2) every field, on a fresh read of the form (boxes the site filled from the resume are overwritten with your values)
        for (const f of s.fields) {
          const a = answerFor(f, row);
          const rec = { label: f.label.slice(0, 120), kind: f.kind, required: f.required, action: a.block ? 'BLOCK' : a.skip ? 'skip' : a.file ? 'file' : a.check ? 'tick' : 'fill', value: a.value || (a.file ? path.basename(a.file) : ''), why: a.block || a.skip || a.why || '', name: f.name || '', ph: f.placeholder || '' };
          if (f.options && f.options.length) rec.options = f.options.slice(0, 12);
          entry.fields.push(rec);
          if (a.block) blocks.push(rec);
          if (MODE !== 'read' && !a.block && !a.skip) {
            if (a.file && upRecs.some((r) => r.action === 'file')) { rec.action = 'skip'; rec.why = 'resume already handled in step 1'; continue; }
            try { await fillOne(root, page, f, a); rec.value = a.value || rec.value; await sleep(rand(250, 600)); } catch (e) { rec.action = 'FILL_FAILED'; rec.why = e.message.split('\n')[0].slice(0, 90); blocks.push(rec); }
          }
        }
        if (MODE !== 'read') {
          await sleep(1200);
          const back = await readBack(root, RESUME_STEM);
          for (const [i, f] of s.fields.entries()) {
            const rec = entry.fields[i];
            if (rec.action !== 'fill' && rec.action !== 'file' && rec.action !== 'tick') continue;
            const ids = f.optIds || [f.xf];
            const vals = ids.map((x) => (back.find((b) => b.xf === x) || {}).v);
            rec.now = f.optIds ? (f.options[vals.findIndex((v) => v === true)] || '(none)') : vals[0];
            // exact check: a prefix match would let a doubled or cut-off value pass
            const norm = (x) => String(x ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
            const digits = (x) => String(x ?? '').replace(/\D/g, '');
            let ok;
            if (rec.action === 'tick') ok = rec.now === true;
            else if (rec.action === 'file') ok = !!rec.now;
            else if (/^phone/i.test(rec.why || '')) ok = digits(rec.now).endsWith(digits(rec.value)) && digits(rec.now).length <= digits(rec.value).length + 3;
            else if (/^country/i.test(rec.why || '') && ((COUNTRY_RE && COUNTRY_RE.test(String(rec.now))) || (CODE_RE && CODE_RE.test(String(rec.now))))) ok = true; // a country list may show the dial code instead
            else if (['select', 'radio', 'buttons', 'combobox'].includes(f.kind)) ok = norm(rec.now).includes(norm(rec.value).slice(0, 24));
            else ok = norm(rec.now) === norm(rec.value);
            // a typed box that lost characters: set it once more directly, then re-read
            if (!ok && rec.action === 'fill' && ['text', 'number', 'email', 'tel', 'url', 'textarea'].includes(f.kind)) {
              const el = root.locator(`[data-xf="${f.xf}"]`).first();
              await el.fill(String(rec.value)).catch(() => {});
              await sleep(700);
              rec.now = await el.inputValue().catch(() => rec.now);
              ok = /^phone/i.test(rec.why || '') ? digits(rec.now).endsWith(digits(rec.value)) : norm(rec.now) === norm(rec.value);
              if (ok) rec.retried = true;
            }
            if (!ok) { rec.action = 'NOT_HELD'; blocks.push(rec); }
          }
          // the resume uploaded in step 1: the site may have swapped the file box for its own display, so the file name
          // shown on the form is the proof
          if (upRecs.length) {
            const shown = await root.evaluate(resumeShown, RESUME_STEM).catch(() => false);
            for (const r of upRecs) {
              if (r.action !== 'file') continue;
              r.now = shown ? r.value : '';
              if (!r.now) { r.action = 'NOT_HELD'; blocks.push(r); }
            }
          }
          entry.fields = upRecs.concat(entry.fields);
          entry.shot = shot(`${slug(row.company)}-${slug(row.title).slice(0, 30)}-${MODE}.png`);
          await page.screenshot({ path: entry.shot, fullPage: true }).catch(() => {});
        }
        entry.blocks = blocks.map((b) => `${b.label} (${b.why})`);
        entry.status = blocks.length ? 'BLOCKED' : MODE === 'read' ? 'READY_TO_FILL' : 'FILLED_NOT_SENT';
        for (const r of entry.fields) console.log(`    ${r.action.padEnd(11)} ${r.required ? '*' : ' '} ${(r.label.slice(0, 34) + (r.name ? ' [' + r.name.slice(0, 24) + ']' : '') + (r.ph ? ' {' + r.ph.slice(0, 16) + '}' : '')).padEnd(60)} ${String(r.value || '').slice(0, 40)}${r.now !== undefined && r.action !== 'skip' ? '  | now: ' + String(r.now).slice(0, 30) : ''}${r.why && r.action !== 'fill' ? '  (' + r.why + ')' : ''}${r.options && r.action === 'BLOCK' ? '  [' + r.options.slice(0, 6).join(' / ') + ']' : ''}`);
        console.log(`    captcha: ${s.captcha || 'none'} | send button: ${s.submits.join(' / ') || '(not found)'}${entry.shot ? ' | screenshot: ' + entry.shot : ''}`);

        // standing-OK check for --auto: what would stop an unasked send?
        let autoOk = false;
        if (MODE === 'auto') {
          const notStd = entry.fields.filter((r) => ['fill', 'file', 'tick'].includes(r.action) && !STANDARD.test(r.why || ''));
          const tooSenior = (() => {
            if (MAX_YEARS === null) return false;
            if (row.minYears != null) return row.minYears > MAX_YEARS;
            const ys = [...allText.matchAll(/(\d{1,2})\s*(?:\+|-\s*\d{1,2}|to\s*\d{1,2})?\s*\+?\s*(?:years?|yrs)/gi)].map((m) => Number(m[1])).filter((n) => n > 0 && n < 20);
            return ys.length ? Math.min(...ys) > MAX_YEARS : false;
          })();
          const coWords = coKey(row.company).split(' ').filter((w) => w.length >= 3 && !/^(pvt|private|ltd|limited|inc|llc|llp|technologies|technology|solutions|services|india|software|labs|the|and|global|systems|consulting|innovations?|infotech|tech)$/.test(w));
          const coOk = !coWords.length || coWords.some((w) => `${allText} ${row.url} ${s.url}`.toLowerCase().includes(w));
          // an application always takes your resume (a job-alert / talent-community form does not), and the page must
          // show THIS job
          const hasResume = entry.fields.some((r) => r.action === 'file' || /^resume link/i.test(r.why || ''));
          const hasContact = entry.fields.some((r) => r.action === 'fill' && /^(email|phone)/i.test(r.why || ''));
          const pageLower = allText.toLowerCase();
          const titleOk = titleWords.length ? titleWords.some((w) => pageLower.includes(w)) : (!title || pageLower.includes(title));
          const reasons = [];
          if (!hasResume) reasons.push('no resume field: may not be an application form');
          if (!hasContact) reasons.push('no email / phone field');
          if (!titleOk) reasons.push('the page does not show this job title');
          if (blocks.length) reasons.push('a field without an answer');
          if (notStd.length) reasons.push('screening questions: ' + notStd.map((r) => r.label.replace(/\*/g, '').trim().slice(0, 50)).join(' | '));
          if (tooSenior) reasons.push(`the job asks for more than ${MAX_YEARS} years`);
          if (!coOk) reasons.push(`the page does not name ${row.company}`);
          if (s.captcha === 'challenge') reasons.push('captcha');
          if (s.trap) reasons.push('hidden anti-bot field: left for you');
          autoOk = !reasons.length;
          if (autoOk && PREVIEW) { entry.mode = 'preview'; entry.status = 'WOULD_SEND'; console.log('    WOULD_SEND (preview: nothing sent)'); autoOk = false; }
          else if (!autoOk) { entry.status = blocks.length ? 'BLOCKED' : 'NEEDS_YOUR_OK'; entry.whyNotAuto = reasons; console.log(`    ${entry.status}: ${reasons.join(' ; ')}`); }
        }
        if ((MODE === 'live' && !blocks.length) || (MODE === 'auto' && autoOk)) {
          const again = await root.evaluate(scanForm);
          const pageCaptcha = root === page ? again.captcha : (await page.evaluate(scanForm)).captcha;
          if (again.captcha === 'challenge' || pageCaptcha === 'challenge') { entry.status = 'NEEDS_HUMAN_CAPTCHA'; console.log('    captcha challenge on the page: left for you (tab left open), not sent'); }
          else {
            const subText = await root.evaluate(pickSubmit);
            if (!subText) { entry.status = 'NO_SEND_BUTTON'; console.log('    the form\'s own send button was not found: not sent'); }
            else {
              const sub = root.locator('[data-xs="1"]').first();
              const THANKS = /thank you|thanks for applying|application (has been |was )?(received|submitted|sent)|successfully (applied|submitted)|we('| ha)ve received your|submission received/i;
              // a bare "*" (a required marker) is not an error message
              const grabAfter = () => ({ url: location.href, text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 12000), errors: [...document.querySelectorAll('[class*="error"], [role="alert"], .invalid-feedback')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).map((e) => e.innerText.trim()).filter((t) => t.replace(/[\s*]/g, '').length > 2).slice(0, 4) });
              const b1 = await page.evaluate(grabAfter);
              const b2 = root === page ? null : await root.evaluate(grabAfter).catch(() => null);
              const thanksBefore = THANKS.test(`${b1.text} ${b2 ? b2.text : ''}`);
              const before = page.url();
              await sub.scrollIntoViewIfNeeded().catch(() => {});
              await sleep(rand(800, 1500));
              await sub.click();
              entry.pressed = subText;
              entry.sentAt = new Date().toISOString();
              writeJson(LOG, log.concat([entry])); // the press is on record even if the run stops right now
              // wait up to ~30 s for a thank-you or an error (a form can stay greyed out "sending" for a while)
              let a1 = null, a2 = null;
              for (let w = 0; w < 10; w++) {
                await sleep(3000);
                a1 = await page.evaluate(grabAfter).catch(() => ({ url: page.url(), text: '', errors: [] }));
                a2 = root === page ? null : await root.evaluate(grabAfter).catch(() => null);
                const t = `${a1.text} ${a2 ? a2.text : ''}`;
                if ((THANKS.test(t) && !thanksBefore) || a1.errors.length || (a2 && a2.errors.length) || a1.url !== before) break;
              }
              const after = { url: a1.url, text: `${a1.text} ${a2 ? a2.text : ''}`, errors: a1.errors.concat(a2 ? a2.errors : []) };
              // a "thank you" that was already on the page before the click proves nothing
              const okText = THANKS.test(after.text) && !thanksBefore;
              const chal = (await page.evaluate(scanForm).catch(() => ({}))).captcha === 'challenge' || (root !== page && (await root.evaluate(scanForm).catch(() => ({}))).captcha === 'challenge');
              entry.after = { url: after.url, errors: after.errors, sawThanks: okText, thanksBefore, urlChanged: after.url !== before, captchaChallenge: chal };
              entry.shotAfter = shot(`${slug(row.company)}-${slug(row.title).slice(0, 30)}-${new Date().toISOString().slice(0, 10)}-after.png`);
              await page.screenshot({ path: entry.shotAfter, fullPage: true }).catch(() => {});
              // A form that only opens the visitor's mail program has sent nothing, whatever "thank you" words it shows.
              const mailtoOnly = /e-?mail client (has )?opened|opened (in )?your (e-?mail|mail) (client|app|program)|attach your (resume|cv) and hit send|hit send in your (e-?mail|mail)/i.test(after.text);
              entry.status = mailtoOnly ? 'NOT_SENT_MAILTO' : okText ? 'SUBMITTED_CONFIRMED' : chal ? 'NEEDS_HUMAN_CAPTCHA' : after.errors.length ? 'SUBMIT_ERRORS' : 'SUBMITTED_UNCLEAR';
              console.log(`    pressed "${subText}" -> ${entry.status}${after.errors.length ? ': ' + after.errors.join(' ; ').slice(0, 160) : ''}${thanksBefore ? ' (a thank-you text was already on the page before)' : ''} | after: ${entry.shotAfter}`);
            }
          }
        }
      }
    } catch (e) {
      if (e.message !== 'skip') { entry.status = 'ERROR: ' + e.message.split('\n')[0].slice(0, 110); console.log('   ', entry.status); }
    }
    log.push(entry);
    writeJson(LOG, log);
    // leave a tab that needs you open; close the rest
    if (entry.status !== 'NEEDS_HUMAN_CAPTCHA') { if (entry._tab && entry._tab !== tab) await entry._tab.close().catch(() => {}); await tab.close().catch(() => {}); }
    await sleep(rand(3000, 6000));
  }
  await browser.close();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
