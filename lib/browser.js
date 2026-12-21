// Attach to the user's own Chrome (started by tools/start-chrome.ps1 with a remote-debugging port), plus human-pace pauses.
// The tool never logs in for you: you sign in to each site yourself, once, in that Chrome window.
const { chromium } = require('playwright-core');
const { settings } = require('./config');

async function attach() {
  let browser;
  try {
    browser = await chromium.connectOverCDP(settings.cdpUrl, { timeout: 30000 });
  } catch (e) {
    throw new Error(`Cannot reach Chrome at ${settings.cdpUrl}. Start it first: powershell -ExecutionPolicy Bypass -File tools\\start-chrome.ps1 (${e.message.split('\n')[0]})`);
  }
  const ctx = browser.contexts()[0];
  return { browser, ctx };
}

async function getPage(ctx, match) {
  const pages = ctx.pages();
  let page = pages.find((p) => (match ? p.url().includes(match) : true)) || pages[0];
  if (!page) page = await ctx.newPage();
  return page;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => Math.floor(a + Math.random() * (b - a));
const pause = (a = 800, b = 2200) => sleep(rand(a, b));

module.exports = { attach, getPage, sleep, rand, pause };
