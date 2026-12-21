// Offline: mark Naukri jobs as not to be applied to, by id, with your reason.
// - An id already in data/naukri-log.json: its latest row becomes "SKIPPED: <reason>" (an APPLIED row is never touched).
// - An id not tried yet: a SKIPPED row is added from data/naukri-shortlist.json (or naukri-candidates.json), so
//   "npm run naukri:apply" never opens it.
// Exit code 1 when an id was found nowhere.
// Usage: node naukri/skip.js "<reason>" <job id> [<job id> ...]
const { dataFile, readJson, writeJson } = require('../lib/config');

function main() {
  const [, , reason, ...rawIds] = process.argv;
  const ids = rawIds.map(String);
  if (!reason || !ids.length) { console.log('usage: node naukri/skip.js "<reason>" <job id> [<job id> ...]'); process.exit(1); }
  const f = dataFile('naukri-log.json');
  const log = readJson(f, []);
  const asList = (raw) => (Array.isArray(raw) ? raw : raw ? raw.jobs || Object.values(raw) : []);
  const jobs = [...asList(readJson(dataFile('naukri-shortlist.json'), [])), ...asList(readJson(dataFile('naukri-candidates.json'), []))];
  let missed = 0;
  for (const id of ids) {
    const rows = log.filter((l) => String(l.id) === id);
    if (rows.length) {
      const last = rows[rows.length - 1];
      const was = String(last.status || '');
      if (/^(APPLIED|ALREADY_APPLIED)/.test(was)) { console.log(`${id}: left alone (${was.slice(0, 30)})`); continue; }
      last.status = 'SKIPPED: ' + reason;
      delete last.retry;
      console.log(`${id}: skipped | ${String(last.title || '').slice(0, 50)} | ${last.company || ''} | was ${was.slice(0, 40)}`);
      continue;
    }
    const job = jobs.find((j) => String(j.id) === id);
    if (!job) { console.log(`${id}: not in the log, the shortlist or the candidates`); missed++; continue; }
    log.push({ id: String(job.id), title: job.title, company: job.company, exp: job.exp, loc: job.loc, posted: job.posted, url: job.href || job.url, at: new Date().toISOString(), qa: [], status: 'SKIPPED: ' + reason });
    console.log(`${id}: skipped | ${job.title} | ${job.company}`);
  }
  writeJson(f, log);
  process.exit(missed ? 1 : 0);
}

if (require.main === module) main();
