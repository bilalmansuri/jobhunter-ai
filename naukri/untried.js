// Offline: which jobs in data/naukri-shortlist.json have no row in data/naukri-log.json yet, or are flagged retry
// (the ones "npm run naukri:apply" would open next).
// Usage: node naukri/untried.js
const { dataFile, readJson } = require('../lib/config');

function main() {
  const sl = readJson(dataFile('naukri-shortlist.json'), null);
  if (!sl) { console.log('No data/naukri-shortlist.json yet. Run "npm run naukri:search" and "npm run naukri:filter" first.'); return; }
  const raw = readJson(dataFile('naukri-log.json'), []);
  const rows = Array.isArray(raw) ? raw : (raw.rows || raw.entries || Object.values(raw));
  const last = new Map();
  for (const r of rows) if (r && r.id) last.set(String(r.id), r);
  let n = 0;
  for (const c of sl) {
    const r = last.get(String(c.id));
    if (r && !r.retry) continue;
    n++;
    console.log(`${String(n).padStart(2)}. [${c.score}] ${c.id} | ${String(c.title || '').slice(0, 50)} | ${String(c.company || '').slice(0, 26)} | ${c.exp || ''} | ${String(c.loc || '').slice(0, 26)} | ${c.posted || ''}${r ? ' | RETRY (' + r.status + ')' : ''}`);
  }
  console.log('untried or reopened:', n, 'of', sl.length);
}

if (require.main === module) main();
