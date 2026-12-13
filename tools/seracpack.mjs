// The serac mesh as the page draws it (seracs.json + .bin, render/seracs.js): unindexed triangles, flat normals on the blocks
// (their faces are planes: fresh fractures and crevasse walls stay crisp), the op's smooth normals on the snow caps; per
// vertex fresh (0 an old surface, 1 a fresh fracture), up (0 at the floor, 1 at the top), piece and snow (1 on a cap).
// Used by bake.mjs.
import { triangulate } from 'daedala';

export function seracEntries(S) {
  const { tri, prim } = triangulate(S), P = S.P;
  const prm = k => (S.prims.has(k) ? S.prims.data(k) : null), pt = k => (S.points.has(k) ? S.points.data(k) : null);
  const fresh = prm('fresh') ?? prm('inside'), piece = prm('piece'), snow = prm('snow'), up = pt('up'), N = pt('N');
  const nt = tri.length / 3, pos = new Float32Array(nt * 9), nrm = new Float32Array(nt * 9), fr = new Float32Array(nt * 3), upA = new Float32Array(nt * 3), pc = new Float32Array(nt * 3), sn = new Float32Array(nt * 3);
  for (let t = 0; t < nt; t++) {
    const ids = [S.vertPoint[tri[t * 3]], S.vertPoint[tri[t * 3 + 1]], S.vertPoint[tri[t * 3 + 2]]], p = prim[t], isSnow = snow ? snow[p] === 1 : false;
    const [A, B, C] = ids.map(i => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]);
    const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(n[0], n[1], n[2]) || 1;
    ids.forEach((i, j) => {
      const o = t * 9 + j * 3;
      pos.set([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], o);
      if (isSnow && N) nrm.set([N[i * 3], N[i * 3 + 1], N[i * 3 + 2]], o); else nrm.set([n[0] / l, n[1] / l, n[2] / l], o);
      fr[t * 3 + j] = fresh ? fresh[p] : 0; upA[t * 3 + j] = up ? up[i] : 0; pc[t * 3 + j] = piece ? piece[p] : 0; sn[t * 3 + j] = isSnow ? 1 : 0;
    });
  }
  return { triangles: nt, entries: [['position', pos], ['normal', nrm], ['fresh', fr], ['up', upA], ['piece', pc], ['snow', sn]] };
}
