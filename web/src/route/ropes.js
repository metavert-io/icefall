// The fixed lines and the handline, live. Each line starts from the bake's settled nodes (pinned at its anchors) and
// runs in daedala/solvers/rope with the weather (wind with gusts and the rope's own turbulence, snow on it, rime into the
// wind, burial under drift), drawn by daedala/nodes/rope in one draw. Only lines near the camera are simulated (within
// `near` m of any of their nodes); the rest stay as they were, asleep. A still line costs nothing and uploads nothing.
//   createRopes(app, route) -> { mesh, step(dt, env), report(), lines, rope, view, pick(ray) }
import { createRope } from 'daedala/solvers/rope';
import { createRopeView } from 'daedala/nodes/rope';

export function createRopes(app, route, { near = 160, ground: drawn = null } = {}) {
  const lines = route.lines.map(L => {
    const pts = []; for (let i = 0; i < L.nodes.length; i += 3) pts.push([L.nodes[i], L.nodes[i + 1], L.nodes[i + 2]]);
    return { id: L.id, points: pts, anchors: L.pins, model: L.model, slack: 0 };
  });
  const ground = drawn ?? (app.mountain ? {
    // the ground the lines lie on: the mountain's height (its sdf where it has one) with the rope's radius kept off it
    distance: (x, y, z) => (app.mountain.sdfAt ? app.mountain.sdfAt(x, y, z) : y - app.mountain.heightAt(x, z)),
    normal: (x, y, z) => (app.mountain.sdfNormalAt ? app.mountain.sdfNormalAt(x, y, z) : app.mountain.normalAt(x, z)),
  } : null);
  const rope = createRope({ lines, segment: 0.5, ground, damping: 0.25, substeps: 16, iterations: 3 });
  const view = createRopeView(rope, { sides: 7, rings: 3 });
  // each line's box, for choosing the near ones
  const boxes = rope.lines.map(L => { const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (let i = L.first; i < L.first + L.count; i++) for (let c = 0; c < 3; c++) { b[c] = Math.min(b[c], rope.positions[i * 3 + c]); b[c + 3] = Math.max(b[c + 3], rope.positions[i * 3 + c]); } return b; });
  const distTo = (b, p) => Math.hypot(Math.max(b[0] - p.x, 0, p.x - b[3]), Math.max(b[1] - p.y, 0, p.y - b[4]), Math.max(b[2] - p.z, 0, p.z - b[5]));
  let active = 0, ms = 0;
  function step(dt, env) {
    const t0 = performance.now(), cam = app.camera.position;
    active = 0;
    rope.lines.forEach((L, k) => { const on = distTo(boxes[k], cam) < near; if (on !== L.active) rope.setActive(k, on); if (on) active++; });
    // drawn: lines within 350 m (a rimed rope is under a pixel beyond); the list changes only when one crosses that
    view.setLines(boxes.map(b => distTo(b, cam) < 350));
    // (a long frame is taken as a few short steps, at most three)
    const h = Math.min(dt, 1 / 20), n = Math.min(3, Math.max(1, Math.round(dt / h)));
    for (let k = 0; k < n; k++) rope.step(h, env);
    view.update();
    ms = performance.now() - t0;
  }
  // the nearest rope to a ray (within `tol` m of it): { line, node, at, distance }
  function pick(o, d, tol = 0.25) {
    let best = null; const P = rope.positions;
    for (const L of rope.lines) for (let i = L.first; i + 1 < L.first + L.count; i++) {
      const ax = P[i * 3] - o[0], ay = P[i * 3 + 1] - o[1], az = P[i * 3 + 2] - o[2], t = ax * d[0] + ay * d[1] + az * d[2];
      if (t < 0.3) continue;
      const ex = ax - d[0] * t, ey = ay - d[1] * t, ez = az - d[2] * t, dist = Math.hypot(ex, ey, ez);
      if (dist < tol * Math.max(1, t / 20) && (!best || t < best.t)) best = { line: L.id, node: i, at: [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], t, distance: dist };
    }
    return best;
  }
  return { mesh: view.mesh, step, pick, rope, view, lines: rope.lines, get drawn() { return view.drawn; }, get active() { return active; }, get ms() { return ms; }, report: () => rope.report() };
}
