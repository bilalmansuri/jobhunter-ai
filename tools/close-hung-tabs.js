// Close the Chrome tabs whose page does not answer over the debugging port (one hung tab blocks every script from
// attaching). Tabs that answer are left alone. If every tab would be closed, a blank tab is opened first so Chrome
// stays open. Needs Node.js 22 or newer (built-in WebSocket).
// Usage: node tools/close-hung-tabs.js
const { settings } = require('../lib/config');

const call = (ws, id, method, params, ms) => new Promise((resolve) => {
  const t = setTimeout(() => resolve({ timeout: true }), ms);
  const on = (ev) => { let m; try { m = JSON.parse(ev.data); } catch (e) { return; } if (m.id === id) { clearTimeout(t); ws.removeEventListener('message', on); resolve(m); } };
  ws.addEventListener('message', on);
  ws.send(JSON.stringify({ id, method, params: params || {} }));
});

async function answers(t) {
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  const opened = await new Promise((r) => { const k = setTimeout(() => r(false), 8000); ws.addEventListener('open', () => { clearTimeout(k); r(true); }); ws.addEventListener('error', () => { clearTimeout(k); r(false); }); });
  const ev = opened ? await call(ws, 1, 'Runtime.evaluate', { expression: '1+1', returnByValue: true }, 10000) : { timeout: true };
  try { ws.close(); } catch (e) { /* ignore */ }
  return !ev.timeout;
}

async function main() {
  if (typeof WebSocket === 'undefined' || typeof fetch === 'undefined') { console.log('This needs Node.js 22 or newer (node --version). Alternative: close the stuck tab by hand.'); process.exit(1); }
  const base = settings.cdpUrl;
  let list;
  try { list = await (await fetch(base + '/json/list')).json(); } catch (e) { console.log(`Cannot reach Chrome at ${base}: start it first (npm run chrome).`); process.exit(1); }
  const pages = list.filter((t) => t.type === 'page');
  const hung = [];
  for (const t of pages) {
    if (!t.webSocketDebuggerUrl) { console.log('in use by another tool, left alone:', t.url.slice(0, 100)); continue; }
    if (await answers(t)) console.log('answers, kept   :', t.url.slice(0, 100));
    else hung.push(t);
  }
  if (!hung.length) { console.log('no hung tab'); return; }
  if (hung.length === pages.length) {
    const r = await fetch(`${base}/json/new?about:blank`, { method: 'PUT' });
    console.log('opened a blank tab first so Chrome stays open:', r.status);
  }
  for (const t of hung) {
    const r = await fetch(`${base}/json/close/${t.id}`);
    console.log('no answer, closed:', t.url.slice(0, 100), '|', (await r.text()).slice(0, 60));
  }
}

if (require.main === module) main().then(() => process.exit(0)).catch((e) => { console.log('ERR', e.message); process.exit(1); });
