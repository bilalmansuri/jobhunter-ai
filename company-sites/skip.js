// Mark company-site targets as not to be sent (your decision, or a dead end), so `company-sites/apply.js --auto` leaves
// them. The mark is a row with status "SKIPPED: <reason>" in data/sites-log.json. No browser.
// Usage: node company-sites/skip.js "<part of the url, host or company>" "<reason>" [more pairs...]
const { dataFile, readJson, writeJson } = require('../lib/config');

if (require.main === module) {
  const args = process.argv.slice(2);
  if (!args.length) { console.log('Usage: node company-sites/skip.js "<part of the url, host or company>" "<reason>" [more pairs...]'); process.exit(1); }
  const LOG = dataFile('sites-log.json');
  const log = readJson(LOG, []);
  const survey = readJson(dataFile('sites-survey.json'), []);
  if (!survey.length) { console.log('data/sites-survey.json is empty or missing: run node company-sites/survey.js first.'); process.exit(1); }
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i].toLowerCase(), reason = args[i + 1] || 'your decision';
    const rows = survey.filter((r) => `${r.url} ${r.company}`.toLowerCase().includes(key));
    if (!rows.length) { console.log('no survey row for', key); continue; }
    for (const r of rows) {
      log.push({ at: new Date().toISOString(), mode: 'note', site: r.site, company: r.company, title: r.title, url: r.url, status: 'SKIPPED: ' + reason, fields: [] });
      console.log('skipped:', r.company, '|', r.title, '|', reason);
    }
  }
  writeJson(LOG, log);
}
