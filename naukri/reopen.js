// Offline: flag the latest log row of the given Naukri job ids retry:true, so the next "npm run naukri:apply" opens
// them again (for example after you added the missing answer to profile.json). A row that already shows APPLIED,
// ALREADY_APPLIED or SKIPPED is never reopened.
// Usage: node naukri/reopen.js <job id> [<job id> ...]
const { dataFile, readJson, writeJson } = require('../lib/config');

function main() {
  const ids = process.argv.slice(2).map(String);
  if (!ids.length) { console.log('usage: node naukri/reopen.js <job id> [<job id> ...]'); process.exit(1); }
  const f = dataFile('naukri-log.json');
  const log = readJson(f, []);
  for (const id of ids) {
    const rows = log.filter((l) => String(l.id) === id);
    if (!rows.length) { console.log(`${id}: not in data/naukri-log.json`); continue; }
    const last = rows[rows.length - 1];
    const status = String(last.status || '');
    if (/^(APPLIED|ALREADY_APPLIED|SKIPPED)/.test(status)) { console.log(`${id}: left alone (${status.slice(0, 30)})`); continue; }
    last.retry = true;
    console.log(`${id}: retry set | ${String(last.title || '').slice(0, 44)} | ${last.company || ''} | was ${status.slice(0, 40)}`);
  }
  writeJson(f, log);
}

if (require.main === module) main();
