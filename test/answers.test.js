// Offline tests of the answer engine against the MADE-UP example profile. No browser, no network.
// Usage: npm test
const { setProfile, decide, liDecide, setCompany, offStackJd, skillYears, noticeLeft } = require('../lib/answers');
const example = require('../profile.example.json');

const NOW = new Date(2026, 0, 15); // a fixed date, so notice sums never change
const clone = (o) => JSON.parse(JSON.stringify(o));
let pass = 0, fail = 0;
const show = (v) => (v === null || v === undefined ? 'null' : v.pick !== undefined ? `pick ${JSON.stringify(v.pick)}` : v.dob ? `dob ${v.dob.join('/')}` : `text ${JSON.stringify(v.text)}`);
function check(label, got, want) {
  const g = got === null || got === undefined ? null : got.pick !== undefined ? got.pick : got.text !== undefined ? got.text : got;
  const okk = JSON.stringify(g) === JSON.stringify(want);
  okk ? pass++ : fail++;
  console.log(`${okk ? 'ok  ' : 'FAIL'} ${label.slice(0, 78).padEnd(78)} -> ${show(got)}${okk ? '' : `   (expected ${JSON.stringify(want)})`}`);
}
const YN = ['Yes', 'No'];

// ---- the example profile as it ships ----
setProfile(example);
setCompany('', '');
const cases = [
  // skill years: one skill, ranges, several skills, a skill listed under "lacks", an unknown skill
  ['How many years of experience do you have in Node.js?', [], '4'],
  ['How many years of experience do you have in Node.js?', ['0-1 years', '2-3 years', '4-6 years'], '4-6 years'],
  ['How many years of work experience do you have with TypeScript?', [], '3'],
  ['How many years of React and Node experience do you have?', [], '2'],
  ['How many years of experience do you have in Java?', [], '0'],
  ['How many years of experience do you have in Elixir?', [], null],
  ['Years of experience with Python or Node.js?', [], '4'],
  // yes/no skill questions
  ['Do you have experience with MongoDB?', YN, 'Yes'],
  ['Do you have experience with Spring Boot?', YN, 'No'],
  ['Do you use TypeScript in your projects?', YN, 'Yes'],
  ['Do you have experience with Java and Node.js?', YN, 'No'], // "A and B" needs both: a skill under "lacks" counts as 0
  ['Are you proficient in Java or Node.js?', YN, null], // mixes a skill you have with one you lack: left for you
  // pay (lakhs per year)
  ['What is your current CTC?', [], '10'],
  ['What is your expected CTC?', [], 'Negotiable'],
  ['Current yearly salary in USD?', [], null],
  // notice (example: 30 days, no last working day)
  ['What is your notice period?', ['15 days or less', '1 month', '2 months'], '1 month'],
  ['Are you serving your notice period?', YN, 'No'],
  ['Is your notice period 15 days or less?', YN, 'No'],
  ['How many days is your notice period?', [], '30'],
  // location and relocation (example: lives in Bengaluru, would move to Hyderabad or Pune)
  ['Are you currently in Bangalore?', YN, 'Yes'],
  ['Are you currently based in Chennai?', YN, 'No'],
  ['Are you currently staying in pune?', [], 'No, I am currently in Bengaluru, and I am willing to relocate to Pune.'],
  ['Are you willing to relocate to Hyderabad?', YN, 'Yes'],
  ['Are you willing to relocate to Chennai?', YN, null],
  ['What is your current location?', [], 'Bengaluru'],
  ['Are you comfortable working 6 days a week?', YN, 'No'],
  ['Are you comfortable with night shifts?', YN, 'No'],
  // identity, totals, education
  ['Total years of experience', [], '4.5'],
  ['What is your current company?', [], 'Example Tech Pvt Ltd'],
  ['How many years have you been with your current company?', [], null],
  ['Do you have a Bachelor\'s degree in Computer Science or a related field?', YN, 'Yes'],
  ['Date of birth', [], null],
  ['Gender', ['Male', 'Female', 'Prefer not to say'], null],
  // your own answers (profile.answers)
  ['Are you okay with a contract to hire role?', YN, 'Yes'],
  ['Do you have a laptop and a stable internet connection?', YN, 'Yes'],
  ['Were you referred by an employee?', YN, 'No'],
  // consent: plain privacy terms yes, marketing never
  ['I have read and agree to the privacy policy', ['I agree'], 'I agree'],
  ['I agree to receive marketing emails and the privacy policy', ['I agree'], null],
  // which databases
  ['On which databases have you worked?', ['Mongo db', 'Postgre / No sql'], 'Mongo db'],
  // never guessed
  ['What is your favourite colour?', [], null],
  ['Will you keep your camera on during the shift?', YN, null],
];
for (const [q, o, want] of cases) check(q + (o.length ? ` [${o.join(' / ')}]` : ''), decide(q, o, NOW), want);

// ex-employee: only when the question names the company whose form this is
setCompany('Acme Corp', 'Backend Developer');
check('Have you worked at Acme before? (form of Acme Corp)', decide('Have you worked at Acme before?', YN, NOW), 'No');
setCompany('Sample Soft Solutions', 'Backend Developer');
check('Have you worked at Sample Soft before? (a past employer)', decide('Have you worked at Sample Soft before?', YN, NOW), 'Yes');
setCompany('', '');

// LinkedIn wording
check('LI: legally authorized to work in India?', liDecide('Are you legally authorized to work in India?', YN, 'radio', NOW), 'Yes');
check('LI: authorized to work in the United States?', liDecide('Are you legally authorized to work in the United States?', YN, 'radio', NOW), null);
check('LI: require visa sponsorship?', liDecide('Will you now or in the future require sponsorship?', YN, 'radio', NOW), 'No');
check('LI: expected CTC in INR (number box)', liDecide('What is your expected CTC in INR?', [], 'text', NOW), '1400000');
check('LI: years with JavaScript (whole years)', liDecide('How many years of work experience do you have with JavaScript?', [], 'text', NOW), '4');
check('LI: LinkedIn profile URL', liDecide('LinkedIn Profile', [], 'text', NOW), 'https://www.linkedin.com/in/your-linkedin-id');
check('LI: phone country code', liDecide('Phone country code', ['United States (+1)', 'India (+91)'], 'select', NOW), 'India (+91)');

// job description filter
check('JD: "Strong experience in Java" is off-stack', offStackJd('We need strong experience in Java and Spring Boot.') ? 'off' : null, 'off');
check('JD: "Python is a plus" is not', offStackJd('Node.js backend role. Python is a plus.') ? 'off' : null, null);
check('skillYears("Node.js/Express")', { text: skillYears('Node.js/Express') }, 4);

// ---- the same person while serving notice (last working day set) ----
const serving = clone(example);
serving.work.lastWorkingDay = '2026-01-31';
setProfile(serving);
check('serving: days left to the last working day', { text: noticeLeft(NOW) }, 16);
check('serving: Are you serving your notice period?', decide('Are you serving your notice period?', YN, NOW), 'Yes');
check('serving: notice period [Serving notice / 30 days / 60 days]', decide('What is your notice period?', ['Serving notice period', '30 days', '60 days'], NOW), 'Serving notice period');
check('serving: notice period [15 days or less / 1 month]', decide('Notice period', ['15 days or less', '1 month'], NOW), '1 month');
check('serving: last working day as YYYY-MM-DD', decide('Last working day (YYYY-MM-DD)', [], NOW), '2026-01-31');
check('serving: notice more than 7 days?', decide('Do you have to serve a notice period of more than 7 days?', YN, NOW), 'Yes');

// ---- a profile with date of birth and gender filled ----
const filled = clone(example);
filled.contact.dateOfBirth = '1999-03-10';
filled.contact.gender = 'Female';
setProfile(filled);
check('filled: Date of birth', decide('Date of birth', [], NOW), '10/03/1999');
check('filled: What is your age?', decide('What is your age?', [], NOW), '26');
check('filled: Gender', decide('Gender', ['Male', 'Female', 'Prefer not to say'], NOW), 'Female');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
