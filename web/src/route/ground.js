// The ground the anchors and ropes sit on, as the terrain draws it (the mountain's m.drawnHeightAt / m.drawnNormalAt:
// Catmull-Rom over the core plus the fine relief, world/relief.js), cached for the ropes, and the route moved onto it.
// The same ground cached on a fine lattice (cell m) filled as it is asked for: ropes ask it thousands of times a frame
// near the same places. -> { heightAt, normalAt, distance(x, y, z), normal(x, y, z) } (distance: over the slope's secant)
export function cachedGround(g, cell = 0.25) {
  const cache = new Map();
  const corner = (i, k) => { const key = i * 1048576 + k; let v = cache.get(key); if (v === undefined) { v = g.heightAt(i * cell, k * cell); cache.set(key, v); } return v; };
  const heightAt = (x, z) => {
    const fx = x / cell, fz = z / cell, i = Math.floor(fx), k = Math.floor(fz), u = fx - i, v = fz - k;
    const a = corner(i, k), b = corner(i + 1, k), c = corner(i, k + 1), d = corner(i + 1, k + 1);
    return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
  };
  const grad = (x, z) => [(heightAt(x + cell * 0.5, z) - heightAt(x - cell * 0.5, z)) / cell, (heightAt(x, z + cell * 0.5) - heightAt(x, z - cell * 0.5)) / cell];
  return {
    heightAt,
    normalAt: (x, z) => { const [gx, gz] = grad(x, z), l = Math.hypot(gx, 1, gz); return [-gx / l, 1 / l, -gz / l]; },
    distance: (x, y, z) => { const [gx, gz] = grad(x, z); return (y - heightAt(x, z)) / Math.hypot(gx, 1, gz); },
    normal: (x, y, z) => { const [gx, gz] = grad(x, z), l = Math.hypot(gx, 1, gz); return [-gx / l, 1 / l, -gz / l]; },
    get size() { return cache.size; },
  };
}

// The route's anchors and lines moved onto the drawn ground: each piece to the drawn surface under it with the drawn
// normal, its tie-in point again in its new frame (a station's ring under its two points), and each line's nodes moved
// by the ground's own change under them, its pins on the new tie-ins.
export function onDrawnGround(route, ground, { anchorFrame, toWorld, ropePoint, throughPoint }) {
  const A = route.anchors;
  for (const a of A) {
    // (on the headwall's face the bake put it on the face mesh itself: it stays)
    if (a.kind === 'station' || a.onFace) continue;
    const y = ground.heightAt(a.at[0], a.at[2]), n = a.kind === 'wand' || a.kind === 'cairn' ? [0, 1, 0] : ground.normalAt(a.at[0], a.at[2]);
    a.at = [a.at[0], y, a.at[2]]; a.normal = n;
    const F = anchorFrame(n, a.fall ?? [0, 0, 1]); a.fall = F[2];
    a.rope = toWorld(F, a.at, ropePoint(a.kind));
    if (a.through) a.through = toWorld(F, a.at, throughPoint(a.kind));
  }
  for (const a of A) {
    if (a.kind !== 'station' || a.onFace) continue;
    const y = ground.heightAt(a.at[0], a.at[2]); a.at = [a.at[0], y, a.at[2]];
    const n = ground.normalAt(a.at[0], a.at[2]), F = anchorFrame(n, a.fall ?? [0, 0, 1]); a.normal = n; a.fall = F[2];
    const tie = (a.parts ?? []).slice(0, 2).map(id => A[id].rope), mid = tie.length > 1 ? tie[0].map((v, i) => (v + tie[1][i]) / 2) : tie[0] ?? a.at;
    a.rope = mid.map((v, i) => v + F[2][i] * 0.22 + F[1][i] * 0.02);
  }
  for (const L of route.lines) {
    const N = L.nodes, base = route.baseHeight, face = route.faces;
    for (let i = 0; i < N.length; i += 3) { if (face?.at(N[i], N[i + 1], N[i + 2])) continue; const dy = ground.heightAt(N[i], N[i + 2]) - base(N[i], N[i + 2]); N[i + 1] += dy; }
    // (each pin on its anchor's tie-in, or a redirect's quickdraw)
    const ids = L.pinIds ?? L.anchors;
    L.pins.forEach((p, k) => { const a = A[ids[k]], r = L.anchors.includes(a.id) ? a.rope : a.through ?? a.rope; N[p * 3] = r[0]; N[p * 3 + 1] = r[1]; N[p * 3 + 2] = r[2]; });
  }
}

// The headwall's face under the fixed lines (the bake's points of the mountain's face mesh, with their normals): over the face
// the drawn terrain is the sunk ground behind the mesh, so ropes there lie on these points instead. A hash of 1 m cells.
// -> { at(x, y, z) -> [px, py, pz, nx, ny, nz] | null (the nearest within 1.2 m), wrap(ground) (a ground that uses them) }
export function faceGround(route) {
  const cells = new Map(), key = (i, j, k) => (i * 73856093) ^ (j * 19349663) ^ (k * 83492791);
  let count = 0;
  for (const L of route.lines) {
    const F = L.face ?? [];
    for (let q = 0; q < F.length; q += 6) { const kk = key(Math.floor(F[q]), Math.floor(F[q + 1]), Math.floor(F[q + 2])); if (!cells.has(kk)) cells.set(kk, []); cells.get(kk).push(q, L.id); count++; }
  }
  const at = (x, y, z) => {
    let best = null, bd = 1.44;
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) for (let dk = -1; dk <= 1; dk++) {
      const list = cells.get(key(Math.floor(x) + di, Math.floor(y) + dj, Math.floor(z) + dk)); if (!list) continue;
      for (let m = 0; m < list.length; m += 2) { const F = route.lines[list[m + 1]].face, q = list[m], d = (F[q] - x) ** 2 + (F[q + 1] - y) ** 2 + (F[q + 2] - z) ** 2; if (d < bd) { bd = d; best = F.slice(q, q + 6); } }
    }
    return best;
  };
  const wrap = g => ({
    ...g,
    distance: (x, y, z) => { const f = at(x, y, z); return f ? (x - f[0]) * f[3] + (y - f[1]) * f[4] + (z - f[2]) * f[5] : g.distance(x, y, z); },
    normal: (x, y, z) => { const f = at(x, y, z); return f ? [f[3], f[4], f[5]] : g.normal(x, y, z); },
  });
  return { at, wrap, count };
}
