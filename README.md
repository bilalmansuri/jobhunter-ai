# jobhunter-ai

A helper for your job search in India. It applies to jobs on **Naukri**, **LinkedIn (Easy Apply)** and **company career pages**, and it reads recruiter mail in **Gmail**. It works in a Chrome window on your own PC, where you are signed in with your own accounts.

It answers recruiters' screening questions **only from facts you wrote down** in one file (`profile.json`). It never guesses. When a question needs something you have not written down, it leaves that job alone and lists the question for you. You add the answer once, and from then on the same question is answered for you.

> **No AI service, no API key, no password.** All answers come from simple rules plus your own `profile.json`. You sign in to each website yourself, by hand, in the tool's Chrome window.

---

## ⚠️ Read this first

- **Job sites' terms of use.** LinkedIn's User Agreement and Naukri's terms do not allow bots or automated access. Using this tool can get your account warned, limited or banned. **You use it at your own risk.** The tool goes slowly on purpose, caps how many jobs it applies to per run, and stops at the first "403 / too many requests" or LinkedIn warning. Do not raise the limits. If a site ever warns you, stop using the tool on that site.
- **Never share your sign-ins or your files.** There are no API keys. Your sign-ins live in the `chrome-profile` folder: whoever has that folder is signed in as you, like with a password. Never send, upload or commit `chrome-profile/`, `.env`, `profile.json`, your resume or the `data/` folder. `.gitignore` already keeps them out of git. Still, never run `git add -f` on them.
- **You are responsible for what gets sent.** Read your `profile.json` carefully. Every answer it gives goes to real recruiters under your name. Start with the dry runs (below).

## What it does

- Searches Naukri with your keywords and drops jobs that do not fit you (wrong stack, too junior or too senior).
- Applies on Naukri and answers the chat-style screening questions. It confirms each application with Naukri's own "Applied" badge.
- Applies with LinkedIn Easy Apply. It walks every step, checks that the right resume is attached, and confirms on LinkedIn's "Applied" list.
- Collects "Apply on company site" links from Naukri and LinkedIn, and fills simple company forms (Lever, Greenhouse, Ashby, Workable, Keka and the like).
- Lists and reads job-related Gmail threads, and sends a reply only when you run it with `--send`.
- Writes CSV reports of everything it did, and a **pending questions** list of everything it could not answer.

## What it does NOT do

- It never types a password, creates an account or signs in for you.
- It never solves or skips a captcha. It stops and leaves that job to you.
- It never answers a question it has no fact for. It never invents salary, notice or skill figures.
- It never fills sites that need an account on their own portal (Workday, Darwinbox, Taleo …). It lists those for you to do by hand.
- It sends no mail on its own. Replies go out only with `--send`, after you have read the dry run.
- It runs no AI model. Cover letters and essays are yours to write. Put them in `profile.json` → `answers` or `siteAnswers`.

---

## Setup on Windows (about 20 minutes, once)

### 1. Install the tools

1. **Google Chrome**: you probably have it. If not, get it from <https://www.google.com/chrome>.
2. **Node.js 22 or newer**: open PowerShell and run
   ```powershell
   winget install OpenJS.NodeJS.LTS
   ```
   or download the **LTS** installer from <https://nodejs.org>. Close PowerShell and open a new one afterwards.
3. **Git** (optional, only to download with `git clone`): `winget install Git.Git`.

### 2. Get the code

With Git:
```powershell
cd $HOME\Documents
git clone https://github.com/neeraj1112/jobhunter-ai.git
cd jobhunter-ai
```
Without Git: on the GitHub page click **Code → Download ZIP**, unzip it to `Documents\jobhunter-ai`, and open PowerShell in that folder (in Explorer: **File → Open Windows PowerShell**, or type `powershell` in the address bar).

### 3. Run the one-command setup

```powershell
powershell -ExecutionPolicy Bypass -File setup.ps1
```

This installs the one dependency, creates your private `.env` and `profile.json` from the examples, runs the built-in tests and checks your setup. You can run it again at any time. It never overwrites your files.

### 4. Fill in your facts

Open `profile.json` in a text editor (Notepad works, VS Code is nicer) and replace **every** example value with your own: contact details, experience, pay, notice, cities, and above all **your skills with years**. Every field is explained in **[docs/profile.md](docs/profile.md)**.

When you are done, delete the line `"_example": true,`. Until you do, the tool refuses to apply anywhere, so that a made-up example never reaches a recruiter.

### 5. Set your resume and check the settings

Open `.env` and set `RESUME_PATH` to your resume PDF, for example `RESUME_PATH=C:/Users/you/Documents/My_Resume.pdf`. The other settings have working defaults; each one is explained in `.env` itself.

### 6. Open the tool's Chrome and sign in (once)

```powershell
npm run chrome
```

A **separate** Chrome window opens, with its own profile; your normal Chrome is not touched. Its tabs show the Naukri, LinkedIn and Gmail sign-in pages. **Sign in to each one yourself.** Your sign-ins stay in the `chrome-profile` folder, so next time you only need `npm run chrome` again.

### 7. Check everything

```powershell
npm run doctor
npm run login-check
```

`doctor` checks your files and settings. `login-check` checks that the Chrome window is signed in to Naukri and LinkedIn.

---

## Keys and settings: what you need and where it comes from

| Setting | Where it comes from |
|---|---|
| AI / API keys | **None.** The tool uses no AI service and no paid API. |
| Google / Gmail | Your own Google account. Sign in to Gmail in the tool's Chrome window. There is no Google Cloud project, OAuth client or token file. |
| Naukri, LinkedIn | Your own accounts. Sign in by hand in the tool's Chrome window. |
| `CHROME_PATH` | Where `chrome.exe` is. The default fits most PCs. If not, open `chrome://version` in Chrome and copy "Executable Path". |
| `CHROME_PROFILE_DIR` | Any empty folder. It is created for you. Keep it private: it holds your sign-ins. |
| `CHROME_DEBUG_PORT` | Any free port. The default `9222` is fine. Only your own PC can reach it. |
| `RESUME_PATH` | Your resume PDF. |
| `GMAIL_ACCOUNT_INDEX` | `0` unless you signed in to several Google accounts in that window. Then `1` is the second one, and so on. |
| `MAX_*` limits | How many jobs per run. Keep them low. |

---

## Daily use

Start the Chrome window first (`npm run chrome`), then run the steps you want. Each step prints what it did and stops on its own.

### Naukri
```powershell
npm run naukri:search            # collect fresh jobs for your searches (read-only)
npm run naukri:filter            # keep the ones that fit your profile, ranked
npm run naukri:apply             # apply to the best ones (default: at most 10 per run)
npm run naukri:report            # CSV of everything, in data\reports\
```
Options: `node naukri/apply.js --max-apply 5 --max-open 15`.

### LinkedIn Easy Apply
```powershell
node linkedin/apply.js --set 1 --dry   # walk the forms WITHOUT sending (try this first)
node linkedin/apply.js --set 1         # morning searches (at most 5 per run)
node linkedin/apply.js --set 2         # evening searches
npm run linkedin:verify                # confirm against LinkedIn's own "Applied" list
npm run linkedin:report
```

### Company career pages
```powershell
npm run sites:collect                        # LinkedIn jobs that apply on the company's own site (read-only)
npm run sites:survey                         # what kind of form each link leads to (read-only)
node company-sites/apply.js --auto --preview # fill without sending, and show what WOULD be sent
node company-sites/apply.js --auto           # send only forms that need nothing but standard fields
npm run sites:report
```
A form with an unusual question, a captcha or a sign-in is never sent. It is marked `NEEDS_YOUR_OK` and listed for you.

### Gmail
```powershell
npm run gmail:list                      # job-related threads of the last 14 days (opens nothing, marks nothing read)
node gmail/thread.js list "<sender or subject words>"          # read those threads (from the last list)
node gmail/reply.js <threadId> reply.txt --to=<address> --dry  # preview a reply (discarded)
node gmail/reply.js <threadId> reply.txt --to=<address> --send # send it
```
Rows that look like sign-in or verification codes are hidden. Treat such codes like passwords.

### Questions the tool could not answer
```powershell
npm run pending
```
This writes `data\pending-questions-<date>.csv` with every question that stopped a job and a hint for each. Add the fact to `profile.json` (a skill's years, or an `answers` entry), then reopen the job:
```powershell
node naukri/reopen.js <jobId>
node linkedin/reopen.js "<company>"
```

### Today's count
```powershell
npm run today
```

---

## Common errors

| Message | Cause | Fix |
|---|---|---|
| `Cannot reach Chrome at http://127.0.0.1:9222` | The tool's Chrome window is not open | `npm run chrome` |
| `profile.json still holds the MADE-UP example` | You have not replaced the example yet | Fill in `profile.json`, then delete `"_example": true,` |
| `No profile found` | Setup not run | `powershell -ExecutionPolicy Bypass -File setup.ps1` |
| `profile is not valid JSON` | A missing comma or quote | `npm run doctor` names the line |
| `node` / `npm` is not recognized | Node.js missing, or the window is older than the install | Install Node.js LTS and open a **new** PowerShell |
| `running scripts is disabled on this system` | PowerShell policy | Use the `powershell -ExecutionPolicy Bypass -File …` form shown above |
| `LOGIN_REQUIRED` / `logged out` | The site signed you out | Sign in again in the tool's Chrome window |
| `BLOCKED_403` / "site refused the request" | The site is rate-limiting you | **Stop for today.** Do not retry |
| "LinkedIn is stopped for today" | A 403, captcha, checkpoint or warning was seen, and `data/linkedin-stop.json` was written | Wait until tomorrow. Delete that file only if you are sure it was a false alarm |
| `CAPTCHA` / `NEEDS_YOUR_OK` | A captcha, sign-in or unusual question on that form | Do that one by hand, or answer it in `profile.json` |
| `connectOverCDP` timeout | A tab in the tool's Chrome hangs | `node tools/close-hung-tabs.js`, or close that Chrome and run `npm run chrome` again |
| Port 9222 already in use | Another program uses the port | Set another `CHROME_DEBUG_PORT` in `.env` |
| Many jobs `UNANSWERED` | Facts missing from `profile.json` | `npm run pending` and add them |

---

## How your data is handled

- Everything stays on your PC. There is no server, no telemetry and no third-party API.
- Your files (`.env`, `profile.json`, `chrome-profile/`, `data/`, resumes, screenshots, logs) are listed in `.gitignore`. Do not change that.
- If you fork this project, run `git status` before every commit and make sure none of those files is listed.

## For AI coding assistants

`AGENTS.md` (also used by Codex and other agents), `CLAUDE.md` (Claude Code) and `.cursor/rules/` (Cursor) hold step-by-step setup and run instructions. With them, an assistant can set the tool up for a new user without ever touching that user's sign-ins or secrets.

## License

MIT, see [LICENSE](LICENSE).
