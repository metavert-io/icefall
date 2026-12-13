// The mountain's views and its overview tour ('mountain'): from the valley up the glacier, past the icefall and the face, round
// the summit. Keys are made from the pack's landmarks, so they follow the massif as it is baked.
//   views(mountain) -> { name: { eye, look } }    mountainTour(mountain) -> a tour spec for tours.add
const add = (a, b) => a.map((v, i) => v + b[i]);
export function views(m) {
  const L = m.landmarks, up = (p, dy) => [p[0], p[1] + dy, p[2]];
  return {
    valley: { eye: add(L.hut, [-300, 160, -700]), look: up(L.summit, -600) },
    hut: { eye: add(L.hut, [-20, 2, -30]), look: up(L.icefallFoot, 0) },
    glacier: { eye: add(L.crevasseField, [-140, 25, -160]), look: up(L.icefallFoot, 40) },
    icefall: { eye: add(L.icefallFoot, [-200, 70, -260]), look: L.icefallTop },
    basin: { eye: add(L.basin, [-60, 12, -120]), look: up(L.bergschrund, 60) },
    face: { eye: add(L.bergschrund, [-120, 40, -260]), look: up(L.headwallTop, -60) },
    ridge: { eye: add(L.ridge, [-90, 40, -60]), look: L.summit },
    summit: { eye: add(L.summit, [0, 2, 0]), look: add(L.summit, [-2000, -900, -3000]) },
    air: { eye: add(L.summit, [-2600, 600, -3600]), look: up(L.icefallTop, 0) },
  };
}
export function mountainTour(m) {
  const V = views(m), L = m.landmarks;
  const keys = [
    [0, V.valley.eye, V.valley.look],
    [14, add(L.moraineTop, [-260, 120, -200]), add(L.icefallFoot, [0, 60, 0])],
    [26, V.icefall.eye, V.icefall.look],
    [38, add(L.basin, [-260, 160, -260]), add(L.headwallTop, [0, -40, 0])],
    [50, add(L.headwallTop, [-420, 120, -160]), L.summit],
    [62, add(L.summit, [-500, 140, 200]), L.summit],
    [74, add(L.summit, [200, 180, 600]), add(L.summit, [0, -400, -2400])],
    [86, add(L.summit, [700, 300, -900]), add(L.icefallTop, [0, -200, -1200])],
  ];
  return {
    title: 'The mountain', keys,
    captions: [[0, m.json.names?.massif ?? 'The massif', 'An invented peak, grown over deep time: uplift, rivers, then ice.'],
      [24, 'The icefall', 'The glacier breaks up where its bed steps down.'],
      [48, 'The north face', 'Rock and ice above the bergschrund.'],
      [70, m.json.names?.peak ?? 'The summit', `${Math.round(L.summit[1]).toLocaleString('en')} m`]],
  };
}
