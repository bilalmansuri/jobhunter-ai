// Tick a LinkedIn Easy Apply radio/checkbox and prove it took.
//
// The visible control is the (empty) <label for>; the input itself is 0x0, opacity 0, pointer-events none.
// Pressing the label can re-render the whole group, and every input then comes back with a NEW id, so "is the input
// with the old id checked?" would say no even when the press worked. The control is therefore identified by its
// WORDING (question + option text) and looked up again after every press. `ref` = { kind: 'radio'|'checkbox', q, label }.
// Each step is written to `trace` so that a failure can be read from the log.
const { sleep } = require('../lib/browser');

// Runs in the page: where is the control now, and is it on?
const locate = ({ id, ref }) => {
  const dlg = [...document.querySelectorAll('dialog')].find((d) => d.open);
  if (!dlg) return { found: false, why: 'no open dialog' };
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const out = (e, how) => {
    const l = e.id ? dlg.querySelector(`label[for="${CSS.escape(e.id)}"]`) : null;
    const r = (l || e).getBoundingClientRect();
    return { found: true, how, id: e.id, on: !!e.checked, hasLabel: !!l, box: { x: r.x, y: r.y, w: r.width, h: r.height } };
  };
  if (ref && ref.kind === 'radio' && ref.q && ref.label) {
    const radios = [...dlg.querySelectorAll('input[type="radio"]')];
    const qOf = (r) => {
      const fsEl = r.closest('fieldset');
      return clean(fsEl && fsEl.querySelector('legend') ? fsEl.querySelector('legend').textContent : '') || clean(r.getAttribute('aria-label')) || clean(fsEl && fsEl.previousElementSibling ? fsEl.previousElementSibling.innerText : '');
    };
    const group = radios.filter((r) => qOf(r) === ref.q);
    const optText = (r) => {
      const l = r.id ? dlg.querySelector(`label[for="${CSS.escape(r.id)}"]`) : null;
      const lt = clean(l ? l.textContent : '');
      if (lt) return lt;
      let node = r.parentElement, best = '';
      while (node && node !== dlg) { if (group.some((o) => o !== r && node.contains(o))) break; const t = clean(node.innerText); if (t) best = t; node = node.parentElement; }
      return best;
    };
    const hits = group.filter((r) => optText(r) === ref.label);
    if (hits.length === 1) return out(hits[0], 'wording');
    return { found: false, why: `question matched ${group.length} radios, option "${ref.label}" matched ${hits.length}` };
  }
  if (ref && ref.kind === 'checkbox') {
    const boxes = [...dlg.querySelectorAll('input[type="checkbox"]')];
    const labOf = (c) => { const l = c.id ? dlg.querySelector(`label[for="${CSS.escape(c.id)}"]`) : null; return clean(l ? l.textContent : '') || clean(c.getAttribute('aria-label')); };
    const hits = ref.q ? boxes.filter((c) => labOf(c) === ref.q) : boxes;
    if (hits.length === 1) return out(hits[0], ref.q ? 'wording' : 'only checkbox');
    const byId = id ? document.getElementById(id) : null;
    if (byId && dlg.contains(byId)) return { ...out(byId, 'id'), index: boxes.indexOf(byId), total: boxes.length };
    // A checkbox without wording next to another one: after a press the form re-renders and the id is new, so it is
    // found again by its place among the same number of checkboxes.
    if (Number.isInteger(ref.index) && ref.index >= 0 && ref.total === boxes.length && boxes[ref.index]) return { ...out(boxes[ref.index], 'position'), index: ref.index, total: boxes.length };
    return { found: false, why: `checkbox wording matched ${hits.length}` };
  }
  const e = id ? document.getElementById(id) : null;
  return e && dlg.contains(e) ? out(e, 'id') : { found: false, why: 'no reference and the id is gone' };
};

async function setChecked(page, id, trace, ref) {
  const note = (s) => { if (trace) trace.push(s); };
  let st = await page.evaluate(locate, { id, ref });
  note(`start ${JSON.stringify({ ref, ...st })}`);
  if (!st.found) return false;
  if (st.on) return true;
  // remember where an id-only checkbox sits, for the look-up after the press
  if (ref && ref.kind === 'checkbox' && Number.isInteger(st.index)) ref = { ...ref, index: st.index, total: st.total };
  const tries = [
    ['label click', (s) => page.locator(`dialog[open] label[for="${s.id}"]`).first().click({ timeout: 4000 })],
    ['mouse on the control', async (s) => { if (!s.box.w) throw new Error('control has no size'); await page.mouse.move(s.box.x + s.box.w / 2, s.box.y + s.box.h / 2, { steps: 8 }); await page.mouse.click(s.box.x + s.box.w / 2, s.box.y + s.box.h / 2); }],
    ['focus + Space', async (s) => { await page.evaluate((i) => { const e = document.getElementById(i); if (e) e.focus(); }, s.id); await sleep(200); await page.keyboard.press('Space'); }],
  ];
  for (const [name, fn] of tries) {
    let err = '';
    await fn(st).catch((e) => { err = e.message.split('\n')[0].slice(0, 90); });
    await sleep(700);
    const now = await page.evaluate(locate, { id: st.id, ref });
    note(`${name}: ${now.found ? (now.on ? 'ON' : 'off') : 'lost (' + now.why + ')'}${now.found && now.id !== st.id ? ` (id ${st.id} -> ${now.id})` : ''}${err ? ` (${err})` : ''}`);
    if (!now.found) return false; // the control can no longer be identified: do not press anything blindly
    if (now.on) return true;
    st = now;
  }
  return false;
}

module.exports = { setChecked, locate };
