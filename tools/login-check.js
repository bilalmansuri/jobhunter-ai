// Read-only: are you still signed in to Naukri, LinkedIn and Gmail in the Chrome window the tool uses?
// It only opens each site's home page and reads where it lands; it never types anything or signs in for you.
// Usage: node tools/login-check.js [--no-gmail]
const { settings } = require('../lib/config');
const { attach, sleep } = require('../lib/browser');

async function visit(ctx, match, url) {
  const page = ctx.pages().find((p) => match.test(p.url())) || (await ctx.newPage());
  let code = 0;
  try {
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    code = resp ? resp.status() : 0;
  } catch (e) { console.log(`  (could not open ${url}: ${e.message.split('\n')[0]})`); }
  await sleep(5000);
  return { url: page.url(), code };
}

async function main() {
  const { browser, ctx } = await attach();
  try {
    const n = await visit(ctx, /naukri\.com/, 'https://www.naukri.com/mnjuser/homepage');
    console.log('NAUKRI  ', n.code === 403 ? 'HTTP 403 (site refused: leave it for today)' : /nlogin|login/i.test(n.url) ? 'SIGNED OUT: sign in yourself in the Chrome window' : 'signed in', '|', n.url.slice(0, 90));

    const l = await visit(ctx, /linkedin\.com/, 'https://www.linkedin.com/feed/');
    console.log('LINKEDIN', l.code === 403 ? 'HTTP 403 (site refused: leave it for today)' : /login|authwall|checkpoint|uas\//i.test(l.url) ? 'SIGNED OUT / CHECKPOINT: deal with it yourself in the Chrome window' : 'signed in', '|', l.url.slice(0, 90));

    if (!process.argv.includes('--no-gmail')) {
      const base = `https://mail.google.com/mail/u/${settings.gmailAccountIndex}/`;
      const g = await visit(ctx, new RegExp('^' + base.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')), base + '#inbox');
      console.log('GMAIL   ', g.url.startsWith(base) ? `signed in (account ${settings.gmailAccountIndex})` : `SIGNED OUT (account ${settings.gmailAccountIndex}): sign in yourself, or set GMAIL_ACCOUNT_INDEX in .env`, '|', g.url.slice(0, 90));
    }
  } finally {
    await browser.close().catch(() => {});
  }
}

if (require.main === module) main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
