// The guided climb, "as if I were there": a first-person camera at a climber's eye height (1.65 m) along the route,
// at a believable pace compressed to a few minutes (the bake's climb keys, daedala/solvers/route's climbKeys), through the
// shell's tour framework: its captions name each section as it starts, and a card shows the section's grade, ground and
// anchors at each stop; at each belay it holds and looks down the exposure. Its moments: a snowbridge crossed slowly with a
// pause to look down into the crevasse both ways, the cornice framed from below on the approach, and at the top a slow full
// turn with each thing named as it comes round; each with its card. // route layer hook: app.tours.add('climb', ...)
import { sectionCard } from './cards.js';

export function addClimb(app, route) {
  const C = route.climb, keys = C.keys.map(k => [k[0], k[1], k[2]]);
  // captions: each section's name and grade as it starts; at belays, the pitch; the moments' own
  const secCaps = C.cards.filter(c => c.kind !== 'view').map(c => [c.t, c.title, [c.grade, c.ground, `${c.length.toLocaleString('en')} m`, c.rise > 5 ? `${c.rise} m up` : null].filter(Boolean).join(' · ')]);
  const caps = [...secCaps];
  for (const h of C.holds ?? []) { const p = route.pitches[h.pitch]; caps.push([h.t, 'Belay', p ? `Pitch ${h.pitch + 1}: ${p.length} m, ${p.grade}. Two points, equalised.` : 'A belay station.']); }
  for (const c of C.captions ?? []) caps.push([c[0], c[1], c[2]]);
  // (after a moment on the way, the section's caption again)
  const views = C.cards.filter(c => c.kind === 'view');
  for (const v of views) { const end = v.t + v.hold, sec = secCaps.filter(c => c[0] <= end).pop(); if (sec && !secCaps.some(c => c[0] > v.t && c[0] <= end + 0.5) && end < (C.panorama?.t ?? Infinity)) caps.push([end + 0.01, sec[1], sec[2]]); }
  caps.sort((a, b) => a[0] - b[0]);
  app.tours.add('climb', { title: 'The climb', keys, captions: caps, spacing: 1.5, iterations: 120, passes: 40, gaze: 2.6 });
  let shown = null;
  // the card for where the tour is: a section's at its stop, a moment's while it holds there
  return function frame() {
    if (app.tours.active !== 'climb') { if (shown) { app.ui.card(null); shown = null; } return; }
    const t = app.tours.time;
    let card = null;
    for (const c of C.cards) if (c.t <= t && t - c.t < (c.kind === 'view' ? c.hold : 3.4)) card = c;
    if (card && shown !== card) { shown = card; app.ui.card(card.kind === 'view' ? { title: card.title, rows: card.rows, note: card.note ?? undefined } : sectionCard(route, route.sections[card.section])); }
    if (!card && shown) { app.ui.card(null); shown = null; }
  };
}
