# CLAUDE.md

Instructions for Claude Code in this repository. The full, tool-neutral version is in AGENTS.md (imported below). Follow it.

@AGENTS.md

## Claude Code specifics

- On Windows, run the PowerShell scripts with `powershell -ExecutionPolicy Bypass -File <script>.ps1`.
- Run commands that use the browser in the foreground, one at a time, and report each result. Never start two runs that use the same Chrome window in parallel.
- Before any command that sends something (see "Sends anything?" in AGENTS.md), state in one line what will be sent and to which site, and wait for the user's explicit OK.
- Never read files under the Chrome profile folder, `.env` values other than paths and limits, or `data/` mail text, unless the user asks for that file.
- Use the dry forms first: `--dry`, `--auto --preview`, `gmail/reply.js --dry`.
