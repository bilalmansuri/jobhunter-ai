# profile.json: every field explained

`profile.json` holds your facts. The tool answers screening questions **only** from this file. When a question needs a fact that is not here, the tool does not guess: it leaves that job unapplied and records the question, and `npm run pending` lists those questions for you.

Start from the example: `npm run setup` copies `profile.example.json` to `profile.json`. Replace every value with your own, then **delete the line `"_example": true,`**. Until you do, every script that sends an application refuses to run.

`profile.json` is git-ignored. It never leaves your PC unless you send it somewhere yourself.

Tips for editing JSON:
- Text goes in double quotes: `"Bengaluru"`. Numbers and `true`/`false` do not: `4.5`, `true`.
- Every item in a list or object is followed by a comma, except the last one.
- Keys starting with `_` (`_note`, `_help`) are comments. The tool ignores them.
- After editing, run `npm run doctor`. It tells you if the file is broken and which line to look at.

## contact

| Field | Example | Used for |
|---|---|---|
| `firstName`, `lastName` | `"Asha"`, `"Example"` | Name fields on company forms |
| `email` | `"you@example.com"` | Email fields |
| `phone` | `"9000000000"` | Phone fields (without the country code) |
| `phoneCountryCode` | `"+91"` | Country-code dropdowns |
| `linkedin`, `github`, `website` | full URLs | Profile-link fields. `website` falls back to `github` |
| `city`, `cityAliases` | `"Bengaluru"`, `["bangalore", "bengaluru"]` | "Where do you live?" and "Are you in X?". List every spelling recruiters use |
| `state`, `country` | `"Karnataka"`, `"India"` | Address and country fields |
| `gender` | `""` | Only filled when you write it, for example `"Male"` or `"Female"`. Empty means the question is left for you |
| `salutation` | `""` | `"Mr"`, `"Ms"` and so on, for a "Title" dropdown. Empty means left for you |
| `dateOfBirth` | `""` | `"1999-01-31"` (YYYY-MM-DD). Empty means date-of-birth and age questions are left for you |

## work

| Field | Example | Used for |
|---|---|---|
| `currentCompany`, `currentTitle` | `"Example Tech Pvt Ltd"`, `"Software Engineer"` | "Current company / designation" |
| `totalExperienceYears` | `4.5` | "Total experience" (4.5 = 4 years 6 months) |
| `relevantExperienceYears` | `4` | A bare "Relevant experience" box |
| `pastEmployers` | `["Example Tech"]` | "Have you worked at <this company> before?" Yes only if the company is in this list |
| `primaryStack` | `["node", "nest"]` | "Which of these is your main technology?" picks the option naming one of these |
| `noticePeriodDays` | `30` | Notice questions, when you are not serving notice |
| `officialNoticeDays` | `30` | "What is your *official* notice period?" |
| `lastWorkingDay` | `""` | Set this (`"2026-01-31"`) once you have resigned. Notice answers then count the days left to it, and "Are you serving notice?" becomes Yes |
| `individualContributor` | `true` | "Are you an individual contributor?" |

## pay

All figures are yearly, in lakhs (LPA).

| Field | Example | Used for |
|---|---|---|
| `currentLPA` | `10` | "Current CTC". A box that asks in rupees gets `1000000` |
| `expectedLPA` | `14` | "Expected CTC" when the form wants a number |
| `expectedText` | `"Negotiable"` | "Expected CTC" in a free-text box. Leave it empty (`""`) to always give the number |

Pay asked in another currency (USD, EUR and so on) is never converted. Those questions are left for you.

## education

`degree` (`"B.Tech"`), `field` (`"Computer Science"`), `college`, `graduationYear` (`2020`), and `gradePercent` (`72`, or `null` to leave grade questions for you). A 10-point CGPA question gets `gradePercent / 10`.

## location

| Field | Meaning |
|---|---|
| `willingToRelocate` | `true` or `false`. When this is `true`, a question naming a city answers Yes only if that city is in `relocateTo`. Any other city is left for you |
| `relocateTo` | Cities you would move to, for example `["Hyderabad", "Pune"]` |
| `remoteOk`, `hybridOk`, `officeOk` | Work modes you accept |
| `sixDayWeekOk`, `nightShiftOk` | Six-day weeks, and night, US or UK shifts |
| `inPersonInterviewOk` | Face-to-face interview rounds. A question about a specific day is always left for you |

## authorization

`countries`: the countries where you may work without a visa (`["India"]`). `needsSponsorship`: `true` or `false`. A question about any other country is left for you.

## consent

`tickPrivacyTerms`: `true` ticks a plain "I agree to the privacy policy / terms" box. Boxes about marketing, newsletters, WhatsApp/SMS or sharing data with third parties are never ticked.

## skills: the most important part

Each skill has a `name`, the `years` you have used it, and `aliases` (other spellings recruiters write):

```json
{ "name": "Node.js", "years": 4, "aliases": ["node", "nodejs", "node js"] }
```

- Spelling is forgiving: `Node.js`, `node js` and `NodeJS` count as the same skill, and a version number is ignored (`React 18` = `React`).
- **"A and B"** questions get the lowest of the two figures. **"A or B"** questions get the lowest among the skills you have.
- A question about a skill that is in neither `skills` nor `lacks` is left for you. Add the skill and run again.
- Do not add vague words such as `"cloud"` or `"next"` as aliases. They also appear in ordinary sentences.

## lacks

Skills you do **not** have, for example `["java", "python", "angular"]`. A question about one of these gets the honest answer (0 years / No), and the application continues. A yes/no question that mixes a skill you have with one you lack is left for you.

## answers: your own answers to any question

This is where answers to new questions go. Each entry has `match` (words or a pattern from the question, case is ignored) and `answer`:

```json
{ "match": "drug test", "answer": "Yes" },
{ "match": "english proficiency", "answer": "Professional" },
{ "match": "why do you want to join", "answer": "…your text…", "company": "acme" }
```

- These entries are checked **before** every built-in rule, so they also override built-in answers.
- When the question has options, the tool picks the option equal to `answer` or starting with it. If none fits, the question is left for you.
- `company` (optional) limits the entry to companies whose name contains that text.
- `match` is a regular expression: `a|b` means "a or b", and `\\b` marks a word boundary (write it with two backslashes in JSON).

## siteAnswers (optional): one company form's extra fields

For a field on one company's own careers page that the standard answers do not cover:

```json
"siteAnswers": [
  { "host": "acme\\.com", "label": "what interests you", "value": "…your text…" },
  { "host": "acme\\.com", "option": "^consent for this job only$" }
]
```

`host` is matched against the page address. `label` is matched against the field's label. `option` names a radio or checkbox option to choose. `value` is the text to type.

## resume

`path`: your resume PDF (`RESUME_PATH` in `.env` wins over this). `url`: a public link to the same PDF, only for forms that ask for a link. Leave it empty if you have none.

## search

- `naukri`: a list of `{ "keywords": "node js developer", "location": "bangalore", "pages": 2 }`. Add `"remote": true` for work-from-home searches; those need no location. `location` is the word Naukri uses in its own URLs: `bangalore`, `hyderabad`, `pune`, `mumbai`, `delhi-ncr`, `chennai` and so on.
- `linkedin`: a list of `{ "set": 1, "keywords": "Node.js backend developer", "location": "Bengaluru" }`. Add `"remote": true` for remote jobs. `set` splits the searches into two sessions (`--set 1` in the morning, `--set 2` in the evening). Known locations: India, Bengaluru, Hyderabad, Pune. A plain number is taken as a geoId, and you can also give `"geoId": "…"` on the search. To add a city by name, add it to the `GEO` map at the top of `linkedin/apply.js` (open a LinkedIn job search for that city and copy `geoId=` from the address bar).
- `filter`:
  - `goodTitle`: a pattern that a job title must match.
  - `badTitle`: titles that are always dropped.
  - `coreStack`: the tags a generic title such as "Software Engineer" must carry.
  - `offStack`: languages that, as the main requirement of a job description, drop the job.
  - `minYears` / `maxYears`: a job asking "6-10 Yrs" is dropped when `maxYears` is below 6 (too senior), and one asking "0-2 Yrs" is dropped when `minYears` is above 2 (too junior).
