// Offline: summarise data/naukri-log.json: the latest status of each job, the jobs applied to (badge confirmed), the
// questions that stopped jobs, and a CSV with one row per job.
// Usage: node naukri/report.js [out.csv]   (default: data/reports/naukri-YYYY-MM-DD.csv)
const fs = require('fs');
const { dataFile, readJson, loadProfile } = require('../lib/config');

const pad = (n) => String(n).padStart(2, '0');
const localDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const cut = (s, n) => String(s ?? '').slice(0, n);

function main() {
  const log = readJson(dataFile('naukri-log.json'), null);
  if (!log || !log.length) { console.log('No Naukri log yet (data/naukri-log.json). Run "npm run naukri:apply" first.'); return; }
  const shortRaw = readJson(dataFile('naukri-shortlist.json'), []);
  const short = new Map((Array.isArray(shortRaw) ? shortRaw : []).map((c) => [String(c.id), c]));
  const profile = loadProfile({ allowExample: true });
  const f = (profile.search && profile.search.filter) || {};
  let core = /(?!)/;
  try { if (f.coreStack) core = new RegExp(f.coreStack, 'i'); } catch (e) { /* doctor reports a bad pattern */ }

  const latest = new Map();
  for (const l of log) latest.set(String(l.id), l);
  const rows = [...latest.values()];
  const status = (r) => String(r.status || '');
  const by = (re) => rows.filter((r) => re.test(status(r)));
  const counts = {};
  for (const r of rows) { const k = status(r).split(':')[0]; counts[k] = (counts[k] || 0) + 1; }
  console.log('STATUS COUNTS', JSON.stringify(counts));

  console.log('\nAPPLIED (badge confirmed):');
  for (const r of by(/^APPLIED$/)) {
    const c = short.get(String(r.id)) || {};
    const stack = core.test(`${r.title} ${c.tags || ''}`) ? 'stack named' : 'generic title';
    const qa = r.qa && r.qa.length ? ' | answered: ' + r.qa.map((x) => cut(String(x.q).trim(), 40) + ' = ' + x.a).join('; ') : '';
    console.log(` - ${cut(r.title, 44).padEnd(44)} | ${cut(r.company, 24).padEnd(24)} | ${cut(r.exp, 9).padEnd(9)} | ${cut(r.loc, 26).padEnd(26)} | ${stack} | tags: ${cut(c.tags, 70)}${qa}`);
  }

  console.log('\nSTOPPED BY A QUESTION:');
  for (const r of by(/^UNANSWERED$/)) {
    const b = r.blocker || { question: '', options: [], why: '' };
    console.log(` - ${cut(r.company, 24).padEnd(24)} | ${cut(r.title, 36).padEnd(36)} | ${cut(b.question, 90)}${(b.options || []).length ? ' [' + b.options.join(' / ') + ']' : ''} | ${b.why || ''}`);
  }

  const out = process.argv[2] || dataFile('reports', `naukri-${localDay()}.csv`);
  const esc = (s) => '"' + String(s ?? '').replace(/"/g, '""').replace(/\s+/g, ' ') + '"';
  const lines = [['Status', 'Company', 'Title', 'Experience', 'Location', 'Posted', 'Questions answered', 'Stopped on', 'URL', 'When (UTC)'].join(',')];
  for (const r of rows.sort((a, b) => status(a).localeCompare(status(b)))) {
    lines.push([r.status, r.company, r.title, r.exp, r.loc, r.posted, (r.qa || []).map((x) => `${String(x.q).trim()} = ${x.a}`).join(' | '), r.blocker ? r.blocker.question : '', r.url, r.at].map(esc).join(','));
  }
  fs.writeFileSync(out, '\ufeff' + lines.join('\r\n'), 'utf8');
  console.log('\nCSV written:', out, '| rows:', rows.length);
}

if (require.main === module) main();
