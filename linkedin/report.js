// Write the LinkedIn application log (data/linkedin-log.json) as a CSV you can open in Excel. No browser.
// Usage: node linkedin/report.js [out.csv]     (default: data/reports/linkedin-YYYY-MM-DD.csv)
const fs = require('fs');
const { dataFile, readJson } = require('../lib/config');

if (require.main === module) {
  const log = readJson(dataFile('linkedin-log.json'), []);
  const out = process.argv[2] || dataFile('reports', `linkedin-${new Date().toISOString().slice(0, 10)}.csv`);
  const esc = (s) => '"' + String(s ?? '').replace(/"/g, '""').replace(/\s+/g, ' ') + '"';
  const rows = [['Status', 'Company', 'Title', 'Location', 'Questions answered', 'Blocked on', 'Note', 'URL', 'When (UTC)'].join(',')];
  let n = 0;
  for (const e of log) {
    if (e.dry || /^DRY/.test(e.status || '')) continue; // rehearsal rows are not applications
    const qa = (e.qa || []).filter((x) => x.q).map((x) => `${String(x.q).trim()} = ${x.a}${x.prefilled ? ' (LinkedIn prefilled)' : ''}${x.replaced !== undefined ? ` (was ${x.replaced})` : ''}`).join(' | ');
    rows.push([e.status, e.company, e.title, e.loc, qa, e.blocker ? `${e.blocker.question} (${e.blocker.why || ''})` : '', e.note || '', e.url || '', e.at].map(esc).join(','));
    n++;
  }
  fs.writeFileSync(out, '\uFEFF' + rows.join('\r\n'), 'utf8');
  console.log(`csv rows: ${n} -> ${out}`);
  console.log('applied (LinkedIn confirmed):', log.filter((e) => e.status === 'APPLIED').map((e) => e.company).join(', ') || '(none)');
}
