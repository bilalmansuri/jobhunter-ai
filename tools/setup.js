// One-time setup (safe to run again): installs the one dependency, creates your private .env and profile.json from the
// examples (never overwrites them), creates the data folder, runs the offline tests and the setup check.
// Usage: npm run setup      (or: node tools/setup.js)
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const say = (s) => console.log(s);
// npm is a .cmd file on Windows and needs a shell (given as one command line); node is started directly, because a
// shell would split "C:\Program Files\..." at the space
const run = (cmd, args) => (cmd === 'npm'
  ? spawnSync(['npm', ...args].join(' '), { cwd: ROOT, stdio: 'inherit', shell: true })
  : spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit' }));

const major = Number(process.versions.node.split('.')[0]);
if (major < 22) { say(`Node.js ${process.versions.node} is too old: install Node.js 22 or newer (https://nodejs.org, the LTS button), then run this again.`); process.exit(1); }
say(`Node.js ${process.versions.node}: OK`);

if (!fs.existsSync(path.join(ROOT, 'node_modules', 'playwright-core'))) {
  say('Installing the dependency (playwright-core, no browser download)...');
  const r = run('npm', ['install', '--no-audit', '--no-fund']);
  if (r.status !== 0) { say('npm install failed: see the messages above (often a network or proxy problem). Fix it and run this again.'); process.exit(1); }
} else say('Dependency installed: OK');

const copyOnce = (from, to, what) => {
  const dst = path.join(ROOT, to);
  if (fs.existsSync(dst)) { say(`${to} already exists: kept as it is`); return; }
  fs.copyFileSync(path.join(ROOT, from), dst);
  say(`Created ${to} from ${from} (${what})`);
};
copyOnce('.env.example', '.env', 'your local settings');
copyOnce('profile.example.json', 'profile.json', 'your facts: EDIT IT before applying anywhere');
const data = path.join(ROOT, 'data');
if (!fs.existsSync(data)) { fs.mkdirSync(data, { recursive: true }); say('Created data/ (logs and reports; git-ignored)'); }

say('\nRunning the offline answer tests...');
const t = run(process.execPath, [path.join('test', 'answers.test.js')]);
if (t.status !== 0) { say('The tests failed: please report this (with the output above) to whoever shared the tool.'); process.exit(1); }

say('\nChecking your setup...');
run(process.execPath, [path.join('tools', 'doctor.js')]);

say(`
Next steps:
  1. Open profile.json in a text editor and replace every example value with your own facts
     (help for every field: docs/profile.md). Then delete the line  "_example": true,
  2. Open .env and set RESUME_PATH to your resume PDF (and CHROME_PATH if Chrome is elsewhere).
  3. Start the tool's own Chrome window:   npm run chrome
     and sign in to Naukri, LinkedIn and Gmail by hand in that window (once).
  4. Check again:   npm run doctor        then   npm run login-check
  5. First run: see "Daily use" in README.md (start with the dry runs).`);
