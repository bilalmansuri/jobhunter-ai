// Offline: filter and rank data/naukri-candidates.json by the rules in profile.json -> search.filter, write
// data/naukri-shortlist.json (best first) and print a compact table. Opens nothing.
// Usage: node naukri/filter.js [how many rows to print, default 40]
const { dataFile, readJson, writeJson, loadProfile } = require('../lib/config');

const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// a whole word or phrase ("java" never matches "javascript")
const wordRe = (w) => {
  const s = String(w).toLowerCase().trim();
  return s === 'java' ? '(?<![a-z0-9])java(?!\\s*script)(?![a-z0-9])' : `(?<![a-z0-9])${esc(s)}(?![a-z0-9])`;
};
// a word at the start of a word ("nest" matches "NestJS", not "honest")
const prefixRe = (w) => `(?<![a-z0-9])${esc(String(w).toLowerCase().trim())}`;
// skill key: "Node.js" = "node js" = "nodejs"
const skey = (s) => String(s).toLowerCase().replace(/\.js\b/g, 'js').replace(/[\s.\-_]+/g, '');
const NEVER = /(?!)/;

function userRe(src, field) {
  if (!src) return null;
  try { return new RegExp(src, 'i'); } catch (e) { throw new Error(`profile.json search.filter.${field} is not a valid regular expression: ${e.message}`); }
}

// "4-8 Yrs" -> [4, 8]
function expRange(s) {
  const m = String(s || '').match(/(\d+)\s*-\s*(\d+)/);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

// Builds the rules once from the profile.
function rules(profile) {
  const f = (profile.search && profile.search.filter) || {};
  const primary = ((profile.work || {}).primaryStack || []).map((x) => String(x).trim()).filter(Boolean);
  const skills = (profile.skills || []).map((s) => ({ name: s.name, keys: [s.name, ...(s.aliases || [])].map(skey).filter(Boolean) }));
  const skillWords = [...new Set((profile.skills || []).flatMap((s) => [s.name, ...(s.aliases || [])]).map((w) => String(w).toLowerCase().trim()).filter((w) => w.length > 1))];
  const offStack = (f.offStack || []).map((x) => String(x).trim()).filter(Boolean);
  const core = userRe(f.coreStack, 'coreStack') || (primary.length ? new RegExp(primary.map(prefixRe).join('|'), 'i') : NEVER);
  return {
    good: userRe(f.goodTitle, 'goodTitle') || core,
    bad: userRe(f.badTitle, 'badTitle') || NEVER,
    core,
    // a title that names your stack: a coreStack word or one of your skills (name or alias)
    stackTitle: skillWords.length ? new RegExp(skillWords.map(wordRe).join('|'), 'i') : NEVER,
    off: offStack.length ? new RegExp(offStack.map(wordRe).join('|'), 'i') : NEVER,
    primary: primary.map((w) => new RegExp(prefixRe(w), 'i')),
    skills,
    minYears: Number.isFinite(Number(f.minYears)) && f.minYears !== null && f.minYears !== '' ? Number(f.minYears) : null,
    maxYears: Number.isFinite(Number(f.maxYears)) && f.maxYears !== null && f.maxYears !== '' ? Number(f.maxYears) : null,
  };
}

// Returns { kept (best first, each with a score), dropped: counts per reason }.
function rank(list, profile) {
  const R = rules(profile);
  const kept = [];
  const dropped = { title: 0, exp: 0, nomatch: 0 };
  for (const c of list || []) {
    const title = String(c.title || ''), tags = String(c.tags || ''), desc = String(c.desc || '');
    const hay = `${title} ${tags} ${desc}`;
    if (R.bad.test(title)) { dropped.title++; continue; }
    if (!R.good.test(title) && !R.core.test(tags)) { dropped.nomatch++; continue; }
    // A generic title ("Software Engineer", "SDE") only counts when the job's own tags name your core stack and do not
    // centre on a stack you do not work in.
    if (!R.core.test(title) && !R.stackTitle.test(title)) {
      if (!R.core.test(tags) || R.off.test(tags)) { dropped.nomatch++; continue; }
    }
    // experience range "low-high Yrs": too senior when even its low end is above maxYears, too junior when its high end
    // is below minYears ("1-5 Yrs" still fits someone with 4 years)
    const r = expRange(c.exp);
    if (r && ((R.maxYears !== null && r[0] > R.maxYears) || (R.minYears !== null && r[1] < R.minYears))) { dropped.exp++; continue; }

    let score = 0;
    if (R.core.test(title)) score += 4; else if (R.core.test(`${tags} ${desc}`)) score += 2;
    for (const p of R.primary) if (p.test(hay)) score += 2;
    const tagKeys = new Set(tags.split(',').map(skey).filter(Boolean));
    const skillHits = R.skills.filter((s) => s.keys.some((k) => tagKeys.has(k))).length;
    score += Math.min(3, skillHits);
    if (R.off.test(tags)) score -= 2;
    kept.push({ ...c, score });
  }
  kept.sort((a, b) => b.score - a.score);
  return { kept, dropped };
}

function main() {
  const profile = loadProfile({ allowExample: true });
  if (profile._example) console.log('NOTE: profile.json is missing or still the example; filtering with the example rules.');
  const list = readJson(dataFile('naukri-candidates.json'), null);
  if (!list) { console.log('No data/naukri-candidates.json yet. Run "npm run naukri:search" first.'); return; }
  const { kept, dropped } = rank(list, profile);
  writeJson(dataFile('naukri-shortlist.json'), kept);
  console.log(`total ${list.length} | kept ${kept.length} | dropped: title ${dropped.title}, experience ${dropped.exp}, no stack match ${dropped.nomatch}`);
  const cut = (s, n) => String(s || '').slice(0, n);
  for (const [i, c] of kept.slice(0, Number(process.argv[2] || 40)).entries()) {
    console.log(`${String(i + 1).padStart(2)}. [${c.score}] ${c.id} | ${cut(c.title, 52)} | ${cut(c.company, 28)} | ${cut(c.exp, 10)} | ${cut(c.loc, 34)} | ${cut(c.sal, 18)} | ${cut(c.posted, 14)}`);
  }
  console.log('-> data/naukri-shortlist.json');
}

module.exports = { rank, rules, expRange };

if (require.main === module) {
  try { main(); } catch (e) { console.error('ERR', e.message); process.exit(1); }
}
