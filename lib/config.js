// Loads the local settings (.env) and the user's profile (profile.json). Nothing here talks to the network.
// Every script gets its settings from this file, so no personal value is ever written into the code.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

// Minimal .env reader (KEY=value per line, # comments, optional quotes). No dependency needed.
function readEnvFile(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 1) continue;
    const key = line.slice(0, i).trim();
    let val = line.slice(i + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    out[key] = val;
  }
  return out;
}

const fileEnv = readEnvFile(path.join(ROOT, '.env'));
// A real environment variable wins over the .env file.
const env = (key, def = '') => (process.env[key] !== undefined && process.env[key] !== '' ? process.env[key] : fileEnv[key] !== undefined && fileEnv[key] !== '' ? fileEnv[key] : def);
const envNum = (key, def) => { const n = Number(env(key, '')); return Number.isFinite(n) && env(key, '') !== '' ? n : def; };
const abs = (p) => (path.isAbsolute(p) ? p : path.join(ROOT, p));

const settings = {
  root: ROOT,
  chromePath: env('CHROME_PATH', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'),
  chromeProfileDir: abs(env('CHROME_PROFILE_DIR', './chrome-profile')),
  cdpPort: envNum('CHROME_DEBUG_PORT', 9222),
  profilePath: abs(env('PROFILE_PATH', './profile.json')),
  dataDir: abs(env('DATA_DIR', './data')),
  resumePath: env('RESUME_PATH', ''),
  gmailAccountIndex: envNum('GMAIL_ACCOUNT_INDEX', 0),
  limits: {
    naukriApply: envNum('MAX_NAUKRI_APPLY', 10),
    naukriOpen: envNum('MAX_NAUKRI_OPEN', 30),
    linkedinApply: envNum('MAX_LINKEDIN_APPLY', 5),
    linkedinView: envNum('MAX_LINKEDIN_VIEW', 12),
    companySitesPerDay: envNum('MAX_COMPANY_SITES_PER_DAY', 15),
  },
};
settings.cdpUrl = `http://127.0.0.1:${settings.cdpPort}`;

// A file in the data folder (logs, job lists, reports, screenshots). The folder is created on first use.
function dataFile(...parts) {
  if (!fs.existsSync(settings.dataDir)) fs.mkdirSync(settings.dataDir, { recursive: true });
  const p = path.join(settings.dataDir, ...parts);
  const dir = path.dirname(p);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return p;
}

const readJson = (file, def) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : def);
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 1), 'utf8');

let cachedProfile = null;
// The profile. Throws a clear message when it is missing or still the untouched example.
// Pass { allowExample: true } from read-only or offline tools (tests, doctor, search) that may run on the example.
function loadProfile({ allowExample = false } = {}) {
  if (cachedProfile && (allowExample || !cachedProfile._example)) return cachedProfile;
  let file = settings.profilePath;
  if (!fs.existsSync(file)) {
    const example = path.join(ROOT, 'profile.example.json');
    if (!allowExample) throw new Error(`No profile found at ${file}. Run "npm run setup", then put your own facts in profile.json.`);
    file = example;
  }
  const p = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (p._example && !allowExample) {
    throw new Error(`${file} still holds the made-up example values ("_example": true). Put your own facts in it and delete the "_example" line before applying anywhere.`);
  }
  cachedProfile = p;
  return p;
}

// The resume to upload: RESUME_PATH in .env, else profile.resume.path.
function resumePath(profile) {
  const p = settings.resumePath || (profile && profile.resume && profile.resume.path) || '';
  return p ? abs(p) : '';
}

module.exports = { settings, env, dataFile, readJson, writeJson, loadProfile, resumePath, ROOT };
