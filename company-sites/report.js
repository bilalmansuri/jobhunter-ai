// Company-site applications as a CSV you can open in Excel: one row per job, its latest live/auto result (else the
// latest dry / read run). No browser.
// Usage: node company-sites/report.js [out.csv]     (default: data/reports/company-sites-YYYY-MM-DD.csv)
const fs = require('fs');
const { dataFile, readJson } = require('../lib/config');

const LABEL = {
  SUBMITTED_CONFIRMED: 'APPLIED (the site showed its thank-you message)',
  SUBMITTED_UNCLEAR: 'SENT, NO CONFIRMATION SEEN (not counted as applied)',
  NOT_SENT_MAILTO: 'not sent (the form only opened an email program)',
  SUBMIT_ERRORS: 'not sent (the form showed errors)',
  NEEDS_HUMAN_CAPTCHA: 'not sent (captcha: left for you)',
  NEEDS_YOUR_OK: 'not sent (needs your OK: see "Why not sent")',
  WOULD_SEND: 'preview only, not sent',
  FILLED_NOT_SENT: 'dry run only, not sent',
  READY_TO_FILL: 'read only, not sent',
  NO_SEND_BUTTON: 'not sent (send button not found)',
  BLOCKED: 'not sent (question for you)',
  NOT_APPROVED: 'not sent (not in data/sites-approved.json)',
  LOGIN_SITE: 'not sent (the site wants a login)',
  HTTP_403: 'not sent (the site refused the visit)',
};

if (require.main === module) {
  const log = readJson(dataFile('sites-log.json'), []);
  const out = process.argv[2] || dataFile('reports', `company-sites-${new Date().toISOString().slice(0, 10)}.csv`);
  const esc = (s) => '"' + String(s ?? '').replace(/"/g, '""').replace(/\s+/g, ' ') + '"';
  const real = (e) => e.mode === 'live' || e.mode === 'auto';
  const byUrl = new Map();
  for (const e of log) {
    const cur = byUrl.get(e.url);
    if (!cur || real(e) || !real(cur)) byUrl.set(e.url, e);
  }
  const rows = [['Result', 'Found on', 'Company', 'Role', 'What was filled', 'Blocked on', 'Why not sent', 'Screenshot after sending', 'Form link', 'When (UTC)'].join(',')];
  for (const e of byUrl.values()) {
    const filled = (e.fields || []).filter((f) => ['fill', 'file', 'tick'].includes(f.action)).map((f) => `${String(f.label || '').replace(/\*/g, '').trim().slice(0, 30)} = ${f.value}`).join(' | ');
    rows.push([LABEL[e.status] || e.status, e.site, e.company, e.title, filled, (e.blocks || []).join(' | '), (e.whyNotAuto || []).join(' ; '), e.shotAfter || '', e.url, e.at].map(esc).join(','));
  }
  fs.writeFileSync(out, '\uFEFF' + rows.join('\r\n'), 'utf8');
  console.log(`rows: ${rows.length - 1} -> ${out}`);
  console.log('applied (thank-you seen):', [...byUrl.values()].filter((e) => e.status === 'SUBMITTED_CONFIRMED').map((e) => e.company).join(', ') || '(none)');
}
