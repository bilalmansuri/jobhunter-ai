// Offline: how many applications each site's log shows for one local calendar day (default today), and which jobs
// are flagged to be retried. Counts only the sites' own confirmations: the Naukri Applied badge, LinkedIn APPLIED,
// a company site's own thank-you page.
// Usage: node tools/day-count.js [YYYY-MM-DD]
const path = require('path');
const { settings, readJson } = require('../lib/config');

const pad = (n) => String(n).padStart(2, '0');
const local = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const hm = (iso) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const load = (name) => { const v = readJson(path.join(settings.dataDir, name), []); return Array.isArray(v) ? v : []; };

function main() {
  const day = process.argv[2] || local(new Date().toISOString());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) { console.log('usage: node tools/day-count.js [YYYY-MM-DD]'); process.exit(1); }
  const nk = load('naukri-log.json');
  const li = load('linkedin-log.json');
  const ext = load('sites-log.json');
  const nA = nk.filter((e) => e.at && local(e.at) === day && /^APPLIED/.test(e.status || ''));
  const lA = li.filter((e) => !e.dry && e.at && local(e.at) === day && /^APPLIED/.test(e.status || ''));
  const xA = ext.filter((e) => e.at && local(e.at) === day && /SUBMITTED_CONFIRMED/.test(e.status || e.result || ''));
  console.log(`${day}  Naukri applied: ${nA.length} | LinkedIn applied: ${lA.length} | company sites confirmed: ${xA.length}`);
  for (const e of nA) console.log(`  N ${hm(e.at)} ${e.company} | ${String(e.title).slice(0, 50)}`);
  for (const e of lA) console.log(`  L ${hm(e.at)} ${e.company} | ${String(e.title).slice(0, 50)}`);
  for (const e of xA) console.log(`  X ${hm(e.at)} ${e.company} | ${String(e.title).slice(0, 50)}`);
  console.log('retry flags  Naukri:', nk.filter((e) => e.retry).map((e) => `${e.id} ${e.company}`).join('; ') || 'none');
  console.log('retry flags  LinkedIn:', li.filter((e) => e.retry && !e.dry).map((e) => `${e.id}`).join('; ') || 'none');
}

if (require.main === module) main();
