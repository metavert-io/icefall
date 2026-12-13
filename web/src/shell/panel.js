// The page's controls in the console's look: the side panel (sections other layers add to), the top bar, captions, a card
// (a click on something: an anchor, a crevasse, a face), a toast and the start screen. Plain DOM (style.css); no browser
// alert, confirm or prompt anywhere.
//   const ui = createPanel()
//   const s = ui.section('Weather')                       a section of the side panel, in order of creation (or { order })
//   s.slider(label, { min, max, step, value, fmt }, on)   -> { set(v), get(), el }
//   s.select(label, [[value, text]], value, on)           -> { set(v), get(), el }
//   s.toggle(label, on0, on)                              -> { set(b), get(), el }   (a button that stays on)
//   s.buttons([[text, on]])                               -> [button]
//   s.note(text)                                          -> { set(text), el }
//   ui.top(text, on) a button in the top bar; ui.caption(k, t); ui.card({ title, rows: [[k, v]], note, actions: [[text, on]] }) or
//   ui.card(null); ui.toast(t); ui.hint(t); ui.status(t); ui.progress(f, label); ui.ready(); ui.hideStart(); ui.showStart()
export function createPanel() {
  const $ = id => document.getElementById(id);
  const panel = $('panel');
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const sections = [];
  function section(title, { order = sections.length * 10 } = {}) {
    const s = el('div', 'sec'); s.dataset.order = order;
    if (title) s.appendChild(el('h3', '', title));
    const after = sections.find(o => +o.el.dataset.order > order);
    panel.insertBefore(s, after ? after.el : null);
    const api = {
      el: s,
      slider(label, { min = 0, max = 1, step = 0.01, value = 0, fmt = v => String(v) } = {}, on = () => {}, onEnd = null) {
        const l = el('label', 'ctl'), row = el('div', 'row'), name = el('span', '', label), v = el('span', 'v'), input = document.createElement('input');
        Object.assign(input, { type: 'range', min, max, step, value });
        row.append(name, v); l.append(row, input); s.appendChild(l);
        const show = () => { v.textContent = fmt(+input.value); };
        input.addEventListener('input', () => { show(); on(+input.value); });
        if (onEnd) input.addEventListener('change', () => onEnd(+input.value));
        show();
        return { el: l, input, set(x) { input.value = x; show(); }, get: () => +input.value };
      },
      select(label, options, value, on = () => {}) {
        const l = el('label', 'ctl'), row = el('div', 'row'), sel = document.createElement('select');
        for (const [val, text] of options) { const o = document.createElement('option'); o.value = val; o.textContent = text; sel.appendChild(o); }
        sel.value = value; row.append(el('span', '', label), sel); l.appendChild(row); s.appendChild(l);
        sel.addEventListener('change', () => on(sel.value));
        return { el: l, set(v) { sel.value = v; }, get: () => sel.value };
      },
      toggle(label, on0, on = () => {}) {
        const b = el('button', on0 ? 'on' : '', label); let state = !!on0;
        b.onclick = () => { state = !state; b.classList.toggle('on', state); on(state); };
        const r = el('div', 'btnrow'); r.appendChild(b); s.appendChild(r);
        return { el: b, set(v) { state = !!v; b.classList.toggle('on', state); }, get: () => state };
      },
      buttons(list) {
        const r = el('div', 'btnrow'); s.appendChild(r);
        return list.map(([text, on]) => { const b = el('button', '', text); b.onclick = () => on(b); r.appendChild(b); return b; });
      },
      note(text) { const n = el('div', 'note', text); s.appendChild(n); return { el: n, set(t) { n.textContent = t; } }; },
    };
    sections.push(api);
    return api;
  }
  let toastT = 0;
  function card(c) {
    const e = $('card');
    if (!c) { e.classList.remove('on'); e.replaceChildren(); return; }
    e.replaceChildren();
    e.appendChild(el('h4', '', c.title ?? ''));
    if (c.rows?.length) { const kv = el('div', 'kv'); for (const [k, v] of c.rows) { kv.appendChild(el('b', '', k)); kv.appendChild(el('span', '', String(v))); } e.appendChild(kv); }
    if (c.note) { const n = el('div', 'note', c.note); n.style.marginTop = '8px'; n.style.color = 'var(--soft)'; e.appendChild(n); }
    const r = el('div', 'btnrow'); r.style.marginTop = '10px'; r.style.display = 'flex'; r.style.gap = '6px';
    for (const [text, on] of [...(c.actions ?? []), ['Close', () => card(null)]]) { const b = el('button', '', text); b.onclick = on; r.appendChild(b); }
    e.appendChild(r); e.classList.add('on');
  }
  return {
    section, card,
    top(text, on) { const b = el('button', '', text); b.onclick = () => on(b); $('top').appendChild(b); return b; },
    caption(k, t) { const c = $('caption'); if (!k && !t) { c.classList.remove('on'); return; } $('cap-k').textContent = k ?? ''; $('cap-t').textContent = t ?? ''; c.classList.add('on'); },
    toast(t, ms = 2200) { const e = $('toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('on'), ms); },
    hint(t) { $('hint').textContent = t; },
    status(t) { $('status').textContent = t; },
    progress(f, label) { $('fill').style.width = `${(f * 100).toFixed(1)}%`; if (label) $('load').textContent = label; },
    ready() { for (const id of ['go-tour', 'go-explore']) $(id).disabled = false; $('load').textContent = 'Ready.'; },
    onStart(fn) { $('go-tour').onclick = () => fn('tour'); $('go-explore').onclick = () => fn('explore'); },
    hideStart() { $('start').classList.add('gone'); },
    showStart() { $('start').classList.remove('gone'); },
    showPanel(on) { panel.classList.toggle('hidden', !on); },
    error(t) { const e = $('err'); e.textContent = t; e.style.display = 'flex'; },
  };
}
