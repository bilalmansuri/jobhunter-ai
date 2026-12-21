// Setup check: is everything in place to run? Reads files only; the one network call is to Chrome's local debugging
// port on this PC (127.0.0.1), to see whether the tool's Chrome window is open.
// Usage: npm run doctor          (checks your profile.json)
//        node tools/doctor.js --example   (checks the example profile instead; used by the first-run test)
const fs = require('fs');
const path = require('path');
const http = require('http');
const { settings, ROOT } = require('../lib/config');

const useExample = process.argv.includes('--example');
let errors = 0, warnings = 0;
const ok = (s) => console.log(`  OK    ${s}`);
const warn = (s) => { warnings++; console.log(`  WARN  ${s}`); };
const fail = (s) => { errors++; console.log(`  FAIL  ${s}`); };

console.log('jobhunter-ai setup check\n');

// Node + dependency
const major = Number(process.versions.node.split('.')[0]);
major >= 22 ? ok(`Node.js ${process.versions.node}`) : fail(`Node.js ${process.versions.node}: need 22 or newer (https://nodejs.org)`);
fs.existsSync(path.join(ROOT, 'node_modules', 'playwright-core')) ? ok('playwright-core installed') : fail('playwright-core missing: run  npm install');

// .env
fs.existsSync(path.join(ROOT, '.env')) ? ok('.env present') : (useExample ? ok('.env not needed for --example') : warn('.env missing: run  npm run setup  (defaults are used until then)'));

// profile
const profileFile = useExample ? path.join(ROOT, 'profile.example.json') : settings.profilePath;
let p = null;
if (!fs.existsSync(profileFile)) fail(`profile not found at ${profileFile}: run  npm run setup`);
else {
  try { p = JSON.parse(fs.readFileSync(profileFile, 'utf8')); ok(`profile is valid JSON (${path.relative(ROOT, profileFile) || profileFile})`); } catch (e) { fail(`profile is not valid JSON: ${e.message} (a missing comma or quote is the usual cause)`); }
}
if (p) {
  if (p._example && !useExample) warn('profile.json still holds the MADE-UP example ("_example": true). Put in your own facts and delete that line; applying is refused until then.');
  const c = p.contact || {}, w = p.work || {};
  const need = [['contact.firstName', c.firstName], ['contact.lastName', c.lastName], ['contact.email', c.email], ['contact.phone', c.phone], ['contact.city', c.city], ['work.totalExperienceYears', w.totalExperienceYears], ['pay.currentLPA', (p.pay || {}).currentLPA]];
  const missing = need.filter(([, v]) => v === undefined || v === null || v === '').map(([k]) => k);
  missing.length ? warn(`profile fields still empty: ${missing.join(', ')}`) : ok('contact, experience and pay filled');
  Array.isArray(p.skills) && p.skills.length ? ok(`${p.skills.length} skills with years`) : warn('profile.skills is empty: skill questions will all be left for you');
  for (const s of p.skills || []) if (!s || !s.name || !Number.isFinite(Number(s.years))) warn(`a skill entry needs "name" and a number "years": ${JSON.stringify(s)}`);
  if (w.lastWorkingDay && !/^\d{4}-\d{2}-\d{2}$/.test(String(w.lastWorkingDay))) warn('work.lastWorkingDay must look like 2026-12-31 (or be empty)');
  if (c.dateOfBirth && !/^\d{4}-\d{2}-\d{2}$/.test(String(c.dateOfBirth))) warn('contact.dateOfBirth must look like 1999-01-31 (or be empty)');
  // every regex the user wrote must compile
  const regexes = [...(p.answers || []).flatMap((a, i) => [[`answers[${i}].match`, a && a.match], [`answers[${i}].company`, a && a.company]]),
    ...Object.entries((p.search && p.search.filter) || {}).filter(([k, v]) => typeof v === 'string' && !k.startsWith('_')).map(([k, v]) => [`search.filter.${k}`, v]),
    ...(p.siteAnswers || []).flatMap((a, i) => ['host', 'label', 'option'].map((k) => [`siteAnswers[${i}].${k}`, a && a[k]]))];
  let bad = 0;
  for (const [k, v] of regexes) { if (!v) continue; try { new RegExp(v, 'i'); } catch (e) { bad++; fail(`${k} is not a valid pattern: ${e.message}`); } }
  if (!bad) ok('all patterns in the profile are valid');
  const s = p.search || {};
  (s.naukri || []).length ? ok(`${s.naukri.length} Naukri searches`) : warn('search.naukri is empty');
  (s.linkedin || []).length ? ok(`${s.linkedin.length} LinkedIn searches`) : warn('search.linkedin is empty');
}

// resume
const resume = settings.resumePath || (p && p.resume && p.resume.path) || '';
if (!resume) (useExample ? ok('resume not needed for --example') : warn('no resume set: put RESUME_PATH in .env (forms that need a resume will be left for you)'));
else { const r = path.isAbsolute(resume) ? resume : path.join(ROOT, resume); fs.existsSync(r) ? ok(`resume found: ${path.basename(r)}`) : warn(`resume not found at ${r}`); }

// Chrome
fs.existsSync(settings.chromePath) ? ok('Chrome found') : warn(`Chrome not found at ${settings.chromePath}: install Chrome or set CHROME_PATH in .env`);
try { fs.mkdirSync(settings.dataDir, { recursive: true }); fs.accessSync(settings.dataDir, fs.constants.W_OK); ok(`data folder writable (${path.relative(ROOT, settings.dataDir) || settings.dataDir})`); } catch (e) { fail(`data folder not writable: ${settings.dataDir}`); }

const req = http.get({ host: '127.0.0.1', port: settings.cdpPort, path: '/json/version', timeout: 2000 }, (res) => {
  let body = ''; res.on('data', (d) => { body += d; }); res.on('end', () => { try { ok(`the tool's Chrome is open on port ${settings.cdpPort} (${JSON.parse(body).Browser})`); } catch (e) { warn(`port ${settings.cdpPort} answers but not like Chrome`); } finish(); });
});
req.on('timeout', () => req.destroy(new Error('timeout')));
req.on('error', () => { console.log(`  INFO  the tool's Chrome is not open (port ${settings.cdpPort}). Start it with  npm run chrome  before any run that uses a website.`); finish(); });

function finish() {
  console.log(`\n${errors ? `${errors} problem(s) to fix` : 'No blocking problems'}${warnings ? `, ${warnings} warning(s)` : ''}.`);
  process.exit(errors ? 1 : 0);
}
