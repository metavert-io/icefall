// The cards: what an anchor is (its hardware, what it is in, what it protects, its pitch), what a rope is (its model,
// its length and anchors, its tension, rime and snow now), and what a section is (its grade, ground, length, height gained,
// its anchors). In the page's own panel (app.ui.card); no browser dialogs.
import { ROPE_MODELS, workingLimit } from 'daedala/solvers/rope';

const NAMES = {
  station: 'Belay station', bolt: 'Bolt', piton: 'Piton', screw: 'Ice screw', vthread: 'V-thread', picket: 'Snow picket', deadman: 'Deadman',
  sling: 'Edge sling', wand: 'Wand', cairn: 'Cairn',
};
const WHAT = {
  bolt: 'An expansion bolt with a stainless hanger, drilled into sound rock.',
  piton: 'A blade piton hammered into a crack.',
  screw: 'A tubular ice screw turned into hard ice, its hanger clipped.',
  vthread: 'A V-thread: two holes drilled to meet inside the ice, 7 mm cord threaded through and tied.',
  picket: 'A 60 cm aluminium T-section picket driven into firm snow, a sling girth-hitched at the surface.',
  deadman: 'An aluminium plate buried at an angle in soft snow; its cable comes out down the slope.',
  sling: 'A sling on a bolt that holds the fixed line off a rock edge, so it cannot saw over it.',
  wand: 'A cane with fluorescent tape, marking the safe line across the glacier.',
  cairn: 'Stones stacked to mark the path over the moraine.',
};
const ROLE = { belay: 'belay', protection: 'protection on the pitch', fixed: 'fixed-line anchor', handline: 'handline anchor', marker: 'marker' };
const KINDS = { piton: 'pitons', bolt: 'bolts', screw: 'ice screws', vthread: 'V-threads', picket: 'pickets', deadman: 'deadmen', sling: 'edge slings', wand: 'wands', cairn: 'cairns', station: 'belay stations' };

export function anchorCard(route, a) {
  const rows = [['What', NAMES[a.kind] ?? a.kind], ['Role', ROLE[a.role] ?? a.role], ['In', a.ground], ['Along the route', `${Math.round(a.s).toLocaleString('en')} m`], ['Altitude', `${Math.round(a.at[1]).toLocaleString('en')} m`]];
  if (a.pitch !== undefined) { const p = route.pitches[a.pitch]; if (p) rows.push(['Pitch', `${p.index + 1} of ${route.pitches.length}: ${p.length} m, ${p.grade}`]); }
  if (a.kind === 'station') rows.push(['Hardware', a.hardware]);
  if (a.draw) rows.push(['Clipped with', a.draw === 'sling' ? 'a sling and carabiner' : 'a quickdraw']);
  const lines = route.lines.filter(L => L.anchors.includes(a.id));
  if (lines.length) rows.push(['Fixed line', lines.map(L => `${L.kind === 'handline' ? 'handline' : 'line'} ${L.id + 1} (${ROPE_MODELS[L.model]?.label ?? L.model})`).join(', ')]);
  return { title: NAMES[a.kind] ?? a.kind, rows, note: `${WHAT[a.kind] ?? ''} It is here for ${a.protects}.`.trim() };
}

export function ropeCard(route, ropes, hit) {
  const L = route.lines[hit.line], M = ROPE_MODELS[L.model], rep = ropes.report()[hit.line], st = ropes.rope.state, i = hit.node;
  const rows = [['Rope', M.label], ['Kind', L.kind === 'handline' ? 'handline over the bergschrund' : `fixed line (${L.why})`], ['Length', `${L.length} m, ${L.anchors.length} anchors`],
    ['Weight', `${Math.round(M.mass * 1000)} g/m`], ['Stretch', M.stretch], ['Strength', `${(M.strength / 1000).toFixed(0)} kN new; working limit ${(workingLimit(L.model) / 1000).toFixed(1)} kN`],
    ['Tension now', `${Math.round(Math.max(...ropes.rope.tension(hit.line)))} N (peak ${Math.round(rep.peakTension)} N)`],
    ['Rime here', st[i * 4] > 0.0005 ? `${(st[i * 4] * 100).toFixed(1)} cm into the wind` : 'none'],
    ['Snow on it', st[i * 4 + 1] > 0.0005 ? `${(st[i * 4 + 1] * 100).toFixed(1)} cm` : 'none'], ['Buried', st[i * 4 + 2] > 0.5 ? 'here, under the drift' : `${rep.buried} of ${rep.nodes} nodes`]];
  return { title: L.kind === 'handline' ? 'Handline' : `Fixed line ${L.id + 1}`, rows, note: `A kernmantle rope: a braided sheath over a core. ${M.use[0].toUpperCase() + M.use.slice(1)}.` };
}

export function sectionCard(route, sec) {
  const on = route.anchors.filter(a => a.s >= sec.s0 - 1 && a.s <= sec.s1 + 1), c = {};
  for (const a of on) if (a.kind !== 'station' || true) c[a.kind] = (c[a.kind] ?? 0) + 1;
  const pitches = route.pitches.filter(p => p.s0 >= sec.s0 - 1 && p.s1 <= sec.s1 + 1);
  const rows = [['Grade', sec.grade || '-'], ['Ground', sec.ground], ['Length', `${Math.round(sec.length)} m`], ['Height gained', `${Math.round(sec.rise)} m`], ['Steepest', `${Math.round(sec.maxSlope)}°`]];
  if (pitches.length) rows.push(['Pitches', pitches.map(p => `${p.length} m ${p.grade}`).join(', ')]);
  const list = Object.entries(c).filter(([, n]) => n).map(([k, n]) => `${n} ${KINDS[k] ?? k}`).join(', ');
  if (list) rows.push(['Anchors', list]);
  return { title: sec.name, rows };
}
