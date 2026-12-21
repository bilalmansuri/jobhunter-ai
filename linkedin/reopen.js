// Reopen LinkedIn jobs whose blocking question you have now answered in profile.json, so the next
// "node linkedin/apply.js" run tries them again. No browser.
// Usage: node linkedin/reopen.js "<part of the company name>" ["<part of another company name>" ...]
const { dataFile, readJson, writeJson } = require('../lib/config');

if (require.main === module) {
  const who = process.argv.slice(2).filter(Boolean);
  if (!who.length) { console.log('Usage: node linkedin/reopen.js "<part of the company name>" [...]'); process.exit(1); }
  const f = dataFile('linkedin-log.json');
  const l = readJson(f, []);
  for (const w of who) {
    const hits = l.filter((e) => !e.dry && String(e.company || '').toLowerCase().includes(w.toLowerCase()) && /UNANSWERED|STUCK|NO_DESCRIPTION|CARD_NOT_SELECTED|FORM_DID_NOT_OPEN|INCOMPLETE|ERROR/.test(e.status || ''));
    // one flag per job id: its latest unfinished entry, and only if nothing was applied for that id afterwards
    const byId = new Map(); for (const e of hits) byId.set(e.id, e);
    for (const [id, e] of byId) {
      if (l.some((x) => x.id === id && (x.status === 'APPLIED' || /^SUBMITTED/.test(x.status || '')))) { console.log('already applied, left alone:', id); continue; }
      e.retry = true; console.log('reopened:', id, '| was', e.status);
    }
    if (!byId.size) console.log('nothing to reopen for', w);
  }
  writeJson(f, l);
}
