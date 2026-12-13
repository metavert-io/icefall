// The tour framework: named tours, each a camera path (daedala/solvers/path: a centripetal Catmull-Rom through keyed eyes,
// optimised to keep clear of the ground, timed by arc length, the gaze on a critically damped spring) with captions on a
// timeline. The mountain registers the overview ('mountain'); the route layer registers the guided climb ('climb': a first-person view at a
// climber's eye height along the route) the same way. // route layer hook
//   const tours = createTours({ camera, fly, ui, clearance })
//   tours.add(name, { title, keys: [[t, eye, look], ...], captions: [[t, kicker, text], ...], clearance?, path? (a made path) })
//   tours.play(name), tours.stop(), tours.active, tours.time, tours.update(dt) (each frame), tours.list()
import { makePath, playPath } from 'daedala/solvers/path';

export function createTours({ camera, fly, ui, clearance = null, onEnd = null }) {
  const tours = new Map();
  const st = { active: null, t: 0, play: null, end: 0, cap: -1, speed: 1 };
  const api = {
    add(name, spec) { tours.set(name, { ...spec, path: spec.path ?? null }); return api; },
    list: () => [...tours.entries()].map(([name, t]) => ({ name, title: t.title ?? name })),
    get active() { return st.active; }, get time() { return st.t; }, get end() { return st.end; },
    set speed(v) { st.speed = v; },
    prepare(name) {
      const t = tours.get(name); if (!t) throw new Error(`no tour '${name}'`);
      if (!t.path) t.path = makePath({ keys: t.keys, clearance: t.clearance ?? clearance, spacing: t.spacing ?? 2, iterations: t.iterations ?? 200, passes: t.passes ?? 60, hz: 30, gaze: t.gaze ?? 1.8 });
      return t.path;
    },
    play(name, from = 0) {
      const path = api.prepare(name), t = tours.get(name);
      st.active = name; st.t = from; st.play = playPath(path); st.end = path.end; st.cap = -1; st.tour = t;
      fly.enabled = false; document.body.classList.add('touring');
    },
    stop() {
      if (!st.active) return;
      st.active = null; fly.enabled = true; ui.caption(null); document.body.classList.remove('touring'); onEnd?.();
    },
    update(dt) {
      if (!st.active) return;
      st.t += dt * st.speed;
      if (st.t >= st.end) { api.stop(); return; }
      const { eye, look } = st.play(st.t);
      fly.pose(eye, look);
      const caps = st.tour.captions ?? [];
      let k = -1; for (let i = 0; i < caps.length; i++) if (caps[i][0] <= st.t) k = i;
      if (k !== st.cap) { st.cap = k; if (k >= 0 && caps[k][1] !== null) ui.caption(caps[k][1], caps[k][2]); else ui.caption(null); }
    },
  };
  return api;
}
