// Offline: the questions that stopped applications, so you can add the answers to profile.json and run again.
// Reads the latest row of each job in data/naukri-log.json, data/linkedin-log.json and data/sites-log.json (a missing
// log is simply skipped) and writes data/pending-questions-YYYY-MM-DD.csv with the columns
//   Site, Company, Role, Question, Options, Why it stopped, How to answer
// An existing file is never overwritten: a second file the same day gets -b, then -c, and so on.
// After adding answers, "node naukri/reopen.js <job id>" makes the Naukri apply run open those jobs again.
// Usage: node tools/pending.js
const fs = require('fs');
const path = require('path');
const { settings, dataFile, readJson } = require('../lib/config');

const pad = (n) => String(n).padStart(2, '0');
const localDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const load = (name) => { const v = readJson(path.join(settings.dataDir, name), []); return Array.isArray(v) ? v : []; };
const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

// ---- reading the three logs ----

// Naukri and LinkedIn: the latest row per job; it counts when it stopped on a question and is not already reopened.
function fromQaLog(rows, site, keyOf) {
  const latest = new Map();
  for (const r of rows) { const k = keyOf(r); if (k) latest.set(k, r); }
  const out = [];
  for (const r of latest.values()) {
    if (r.retry || r.status !== 'UNANSWERED' || !r.blocker) continue;
    out.push({ site, company: r.company, role: r.title, question: r.blocker.question, options: r.blocker.options || [], why: r.blocker.why || '' });
  }
  return out;
}

// Company sites: the latest row per form link (a row that was really sent wins over a later dry or preview row).
function fromSitesLog(rows) {
  const sent = (m) => m === 'live' || m === 'auto';
  const byUrl = new Map();
  for (const e of rows) {
    const k = e.url || `${e.company}|${e.title}`;
    const cur = byUrl.get(k);
    if (!cur || sent(e.mode) || !sent(cur.mode)) byUrl.set(k, e);
  }
  const out = [];
  for (const e of byUrl.values()) {
    const status = String(e.status || '');
    if (e.retry || /^(SUBMITTED|SKIPPED|ALREADY_SENT|NOT_FIT|MISMATCH)/.test(status)) continue;
    const base = { site: 'Company site', company: e.company, role: e.title };
    if (e.blocker && e.blocker.question) { out.push({ ...base, question: e.blocker.question, options: e.blocker.options || [], why: e.blocker.why || '' }); continue; }
    const stuck = (e.fields || []).filter((f) => ['BLOCK', 'FILL_FAILED', 'NOT_HELD'].includes(f.action));
    if (stuck.length) {
      for (const f of stuck) {
        const why = f.action === 'BLOCK' ? (f.why || 'no confirmed answer') : f.action === 'NOT_HELD' ? 'the form did not keep the value that was typed' : `could not fill this field (${f.why || 'error'})`;
        out.push({ ...base, question: String(f.label || f.ph || f.name || '(unnamed field)').replace(/\s*\*\s*$/, ''), options: f.options || [], why });
      }
      continue;
    }
    if (/^BLOCKED/.test(status) && (e.blocks || []).length) {
      for (const b of e.blocks) { const m = String(b).match(/^(.*?)\s*\(([^()]*)\)\s*$/); out.push({ ...base, question: m ? m[1] : String(b), options: [], why: m ? m[2] : 'no confirmed answer' }); }
      continue;
    }
    if (/^NEEDS_.*OK/.test(status)) out.push({ ...base, question: '(send this form?)', options: [], why: (e.whyNotAuto || []).join('; ') || 'needs your OK' });
  }
  return out;
}

// ---- the hint ----

const GENERIC = /^(total|overall|all|it|the it industry|information technology|software|software development|software engineering|the industry|this industry|this field|this role|your career|industry|professional)\b/;
// the skill a "years of experience with X" question asks about, or null
function skillOf(question) {
  const q = String(question || '').replace(/\s+/g, ' ').trim(); // original case, so the hint shows "React.js", not "react js"
  const named = q.match(/(?:experience|exp)(?: (?:do )?you (?:currently )?have)? (?:into|in|with|on|of|using|working (?:in|with|on)) (.+?)(?:\?|$)/i);
  const pre = q.match(/years of (.+?) experience\b/i);
  let phrase = named && !GENERIC.test(named[1].trim().toLowerCase()) ? named[1] : pre ? pre[1].replace(/\b(hands.?on|professional|relevant|work|working|industry|practical|commercial|total|overall|prior|previous|your)\b/gi, ' ') : '';
  phrase = phrase.replace(/\(.*?\)/g, ' ').replace(/[*?:;"]+/g, ' ').replace(/\.+\s*$/, '').replace(/\s+/g, ' ').trim();
  const low = phrase.toLowerCase();
  if (!phrase || GENERIC.test(low) || /^(it|software|development|engineering|technical|tech|programming|coding)$/.test(low)) return null;
  return phrase.slice(0, 40);
}

const FILLER = new Set(['do', 'does', 'you', 'have', 'are', 'is', 'what', 'your', 'please', 'kindly', 'the', 'a', 'an', 'how', 'can', 'will', 'would', 'which', 'of', 'mention', 'enter', 'provide', 'share']);
// A few words of the question, in one piece, as a "match" pattern that is safe as a regular expression: only
// letters, digits, spaces and plain punctuation (a "." stays: as a pattern it also matches the dot itself).
function matchWords(question) {
  const segments = norm(question).split(/[^a-z0-9 '.,/:&%-]+/).map((s) => s.trim().replace(/[.,:]+$/, '').trim()).filter(Boolean);
  const longest = segments.sort((a, b) => b.split(' ').length - a.split(' ').length)[0] || '';
  const words = longest.split(' ');
  while (words.length > 2 && FILLER.has(words[0])) words.shift();
  return words.slice(0, 6).join(' ');
}

function howToAnswer(row) {
  const q = norm(row.question), why = norm(row.why);
  if (/captcha|not a robot|verify you are human/.test(`${q} ${why}`)) return 'a captcha: fill this form yourself in Chrome (the tool never solves captchas)';
  if (/password|create (an |your )?account|\bsign ?in\b|\blog ?in\b/.test(q)) return 'needs an account or a sign-in: apply to this one yourself';
  if (/^\(send this form\?\)$/.test(q)) return 'open the form yourself and decide; nothing was sent';
  if (/\b(resume|cv|curriculum vitae)\b/.test(q) && /upload|attach|file|resume|cv/.test(`${q} ${why}`)) return 'set RESUME_PATH in .env (or resume.path in profile.json) to your resume PDF';
  if (/date of birth|\bdob\b|birth ?date/.test(q)) return 'add contact.dateOfBirth (YYYY-MM-DD) to profile.json, or apply to this one yourself';
  if (/could not|did not keep|does not show|not held/.test(why)) return 'the form did not take the answer: finish this one yourself in Chrome';
  const skill = skillOf(row.question);
  if (skill) return `add the skill with its years to profile.json skills: {"name": "${skill}", "years": <your years>} (never used it? add "${skill}" to "lacks")`;
  if (/\b(ctc|salary|compensation|package|lpa)\b/.test(q)) return 'set pay.currentLPA, pay.expectedLPA and pay.expectedText in profile.json';
  if (/notice period|\bjoin(ing)?\b/.test(q)) return 'set work.noticePeriodDays (and work.lastWorkingDay if you are serving notice) in profile.json';
  const words = matchWords(row.question);
  if (/^the form rejected/.test(why)) return `add {"match": "${words}", "answer": "…"} to profile.json answers, in the format the form wants (often a plain number)`;
  return `add {"match": "${words}", "answer": "…"} to profile.json answers`;
}

// ---- output ----

function nextFreeName(day) {
  for (let i = 0; i < 26; i++) {
    const name = `pending-questions-${day}${i ? '-' + String.fromCharCode(97 + i) : ''}.csv`; // -b, -c, ...
    if (!fs.existsSync(path.join(settings.dataDir, name))) return name;
  }
  return `pending-questions-${day}-${Date.now()}.csv`;
}

function collect() {
  const rows = [
    ...fromQaLog(load('naukri-log.json'), 'Naukri', (r) => (r.id !== undefined ? String(r.id) : r.url)),
    ...fromQaLog(load('linkedin-log.json'), 'LinkedIn', (r) => r.id || r.jobId || r.url),
    ...fromSitesLog(load('sites-log.json')),
  ];
  const seen = new Set();
  return rows.filter((r) => {
    const k = [r.site, norm(r.company), norm(r.role), norm(r.question)].join('|');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).map((r) => ({ ...r, how: howToAnswer(r) }));
}

function main() {
  const rows = collect();
  if (!rows.length) { console.log('Nothing pending: no job in the logs is waiting on an answer.'); return; }
  const esc = (s) => '"' + String(s ?? '').replace(/"/g, '""').replace(/\s+/g, ' ').trim() + '"';
  const lines = [['Site', 'Company', 'Role', 'Question', 'Options', 'Why it stopped', 'How to answer'].join(',')];
  for (const r of rows) lines.push([r.site, r.company, r.role, r.question, (r.options || []).join(' / '), r.why, r.how].map(esc).join(','));
  const file = dataFile(nextFreeName(localDay()));
  fs.writeFileSync(file, '\ufeff' + lines.join('\r\n'), 'utf8');

  const perSite = {};
  for (const r of rows) perSite[r.site] = (perSite[r.site] || 0) + 1;
  const perQ = new Map();
  for (const r of rows) { const k = norm(r.question); perQ.set(k, { q: r.question, n: ((perQ.get(k) || {}).n || 0) + 1, how: r.how }); }
  console.log(`pending: ${rows.length} (${Object.entries(perSite).map(([s, n]) => `${s} ${n}`).join(', ')}) | different questions: ${perQ.size}`);
  console.log('most frequent:');
  for (const x of [...perQ.values()].sort((a, b) => b.n - a.n).slice(0, 8)) console.log(`  ${String(x.n).padStart(3)}x  ${String(x.q).slice(0, 80)}\n        -> ${x.how}`);
  console.log(`\nCSV written: ${file}`);
}

module.exports = { collect, howToAnswer, skillOf, matchWords, fromQaLog, fromSitesLog };

if (require.main === module) main();
