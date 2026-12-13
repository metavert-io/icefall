// The 4 m core: the grid the page draws and the other layers query, built from the massif's 16 m stages.
//   aux16: on the 16 m grid, the ice of every glacier (the Skald Glacier's window at 16 m, the cirque glaciers round the
//     massif from a 32 m solve over the whole core), the icefall's lowered floor, how steep the rock is round each cell
//     (blurred: where scree gathers), and the signed distance to the Little Ice Age glacier's margin (its moraines).
//   core: Catmull-Rom up to 4 m, then the detail a 16 m grid cannot hold: gullies down the fall line of steep faces and
//     ribs between them, ledges where the rock is bedded, the lateral and terminal moraines the Little Ice Age glacier left
//     (sharp crests, steep inner flanks), a hummocky forefield, the ice surface smooth over its bed; and the surface codes
//     (rock, scree, moraine, ice, firn, debris, grass).
import { CORE, GLACIER, ARETES } from './plan.ts';
import { buildGlacier } from './massif.ts';

export function buildCore(g: any) {
  return g.once('core', () => {
    const G = buildGlacier(g);
    // the cirque glaciers round the massif: the same mass balance over the whole core at 32 m
    const g32 = g.heightfield('others_grid', { size: [CORE.size, CORE.size], dx: 32, center: CORE.center, layers: { height: 0 } });
    const bed32 = g.fieldwrangle('others_bed', [g32, G.sculpt], { reads: [], writes: ['height'], code: ({ n, x, z, height, input }: any) => { const r = input(1); for (let i = 0; i < n; i++) height[i] = r.sample('height', x[i], z[i]); } });
    const others = g.glacier('others', bed32, { ela: GLACIER.othersEla, beta: GLACIER.beta, maxAcc: GLACIER.maxAcc, maxAbl: GLACIER.maxAbl, shed: GLACIER.shed, years: 1200, minYears: 150, crevasses: { off: true }, schrund: { off: true } });
    // (the serac blocks' field is today's glacier with the icefall's lowered floor added)
    const aux = g.fieldwrangle('aux16', [G.sculpt, G.blocks, G.lia, others], {
      reads: ['height'], writes: ['iceAll', 'surfAll', 'drop', 'steepNear', 'liaDist', 'today'], params: { win: GLACIER.window, ela: GLACIER.ela },
      code: ({ n, nx, nz, dx, x, z, height, iceAll, surfAll, drop, steepNear, liaDist, today, input, smooth, params }: any) => {
        const T = input(1).geo.fields.get('terrain'), L = input(2).geo.fields.get('terrain'), O = input(3).geo.fields.get('terrain'), B = T;
        const bil = (f: any, name: string, X: number, Z: number) => { const a = f.layer(name), [fx0, fz0] = [(X - f.origin[0]) / f.dx - 0.5, (Z - f.origin[2]) / f.dx - 0.5], fnx = f.dims[0], fnz = f.dims[1];
          const fx = Math.max(0, Math.min(fnx - 1.0001, fx0)), fz = Math.max(0, Math.min(fnz - 1.0001, fz0)), i = Math.floor(fx), k = Math.floor(fz), u = fx - i, v = fz - k, c = k * fnx + i;
          return (a[c] * (1 - u) + a[c + 1] * u) * (1 - v) + (a[c + fnx] * (1 - u) + a[c + fnx + 1] * u) * v; };
        const [[wx0, wz0], [wx1, wz1]] = params.win;
        const lia = new Uint8Array(n);
        for (let i = 0; i < n; i++) {
          const X = x[i], Z = z[i], inWin = X > wx0 + 64 && X < wx1 - 64 && Z > wz0 + 64 && Z < wz1 - 64;
          // inside the window the Skald Glacier's 16 m solve, elsewhere the 32 m one (blended over the window's last 300 m)
          const w = inWin ? smooth(0, 300, Math.min(X - wx0 - 64, wx1 - 64 - X, Z - wz0 - 64, wz1 - 64 - Z)) : 0;
          const hT = inWin ? bil(T, 'ice', X, Z) : 0, hO = bil(O, 'ice', X, Z);
          iceAll[i] = w * hT + (1 - w) * hO; surfAll[i] = height[i] + iceAll[i]; today[i] = w * hT;
          drop[i] = inWin ? bil(B, 'icefallDrop', X, Z) * w : 0;
          lia[i] = inWin && bil(L, 'ice', X, Z) > 2 ? 1 : 0;
        }
        // the ice's margins: no thicker than 0.45 m for every metre in from its edge (a tongue's convex flank, about 25 deg;
        // a coarse solve otherwise ends its ice in a cliff a cell wide)
        {
          const inIce = new Float32Array(n).fill(1e9);
          for (let c = 0; c < n; c++) if (iceAll[c] < 1) inIce[c] = 0;
          for (let pass = 0; pass < 2; pass++) for (let q = 0; q < n; q++) {
            const c = pass === 0 ? q : n - 1 - q, i = c % nx, k = (c - i) / nx;
            for (const [a, b, wgt] of pass === 0 ? [[-1, 0, 1], [0, -1, 1], [-1, -1, 1.4142], [1, -1, 1.4142]] : [[1, 0, 1], [0, 1, 1], [1, 1, 1.4142], [-1, 1, 1.4142]]) {
              const ii = i + a, kk = k + b; if (ii < 0 || kk < 0 || ii >= nx || kk >= nz) continue; const v = inIce[kk * nx + ii] + wgt; if (v < inIce[c]) inIce[c] = v;
            }
          }
          for (let c = 0; c < n; c++) { iceAll[c] = Math.min(iceAll[c], 0.45 * inIce[c] * dx + 0.5); surfAll[c] = height[c] + iceAll[c]; }
        }
        // how steep the rock is round each cell (the share of cells steeper than 40 deg within about 100 m, uphill weighted)
        const st = new Float32Array(n);
        for (let k = 1; k < nz - 1; k++) for (let i = 1; i < nx - 1; i++) { const c = k * nx + i, gx = (height[c + 1] - height[c - 1]) / (2 * dx), gz = (height[c + nx] - height[c - nx]) / (2 * dx); st[c] = Math.hypot(gx, gz) > 0.84 ? 1 : 0; }
        const r = 6, tmp = new Float32Array(n);
        for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) { let s = 0, m = 0; for (let j = -r; j <= r; j++) { const ii = i + j; if (ii < 0 || ii >= nx) continue; s += st[k * nx + ii]; m++; } tmp[k * nx + i] = s / m; }
        for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) { let s = 0, m = 0; for (let j = -r; j <= r; j++) { const kk = k + j; if (kk < 0 || kk >= nz) continue; s += tmp[kk * nx + i]; m++; } steepNear[k * nx + i] = s / m; }
        // signed distance (m) to the Little Ice Age margin: negative inside it (chamfer, two passes each way)
        const din = new Float32Array(n).fill(1e9), dout = new Float32Array(n).fill(1e9);
        for (let c = 0; c < n; c++) { if (lia[c]) dout[c] = 0; else din[c] = 0; }
        for (const D of [din, dout]) for (let pass = 0; pass < 2; pass++) {
          const fwd = pass === 0;
          for (let q = 0; q < n; q++) {
            const c = fwd ? q : n - 1 - q, i = c % nx, k = (c - i) / nx;
            for (const [a, b, wgt] of fwd ? [[-1, 0, 1], [0, -1, 1], [-1, -1, 1.4142], [1, -1, 1.4142]] : [[1, 0, 1], [0, 1, 1], [1, 1, 1.4142], [-1, 1, 1.4142]]) {
              const ii = i + a, kk = k + b; if (ii < 0 || kk < 0 || ii >= nx || kk >= nz) continue; const v = D[kk * nx + ii] + wgt; if (v < D[c]) D[c] = v;
            }
          }
        }
        for (let c = 0; c < n; c++) liaDist[c] = (lia[c] ? -din[c] : dout[c]) * dx;
      },
    });
    const grid = g.heightfield('core_grid', { size: [CORE.size, CORE.size], dx: CORE.dx, center: CORE.center, layers: { height: 0 } });
    const core = g.fieldwrangle('core', [grid, aux], {
      reads: [], writes: ['height', 'ice', 'surface', 'moraine', 'trim'], seed: 11, params: { ela: GLACIER.ela, liaEla: GLACIER.ela - GLACIER.liaDrop, aretes: ARETES, leeLeft: true, icefall: GLACIER.seracs.region },
      code: ({ n, x, z, height, ice, surface, moraine, trim, input, noise, cellular, smooth, params }: any) => {
        const A = input(1).geo.fields.get('terrain'), fnx = A.dims[0], fnz = A.dims[1], fdx = A.dx, fox = A.origin[0], foz = A.origin[2];
        const L = (name: string) => A.layer(name), H16 = L('height'), ICE = L('iceAll'), DROP = L('drop'), STN = L('steepNear'), LD = L('liaDist'), TODAY = L('today');
        const crW = (t: number) => [((-t + 2) * t - 1) * t / 2, ((t * 3 - 5) * t * t + 2) / 2, ((t * -3 + 4) * t + 1) * t / 2, (t - 1) * t * t / 2];
        const at = (a: Float32Array, i: number, k: number) => a[Math.min(Math.max(k, 0), fnz - 1) * fnx + Math.min(Math.max(i, 0), fnx - 1)];
        const cat = (a: Float32Array, X: number, Z: number) => { const fx = (X - fox) / fdx - 0.5, fz = (Z - foz) / fdx - 0.5, i = Math.floor(fx), k = Math.floor(fz), wx = crW(fx - i), wz = crW(fz - k); let s = 0; for (let b = 0; b < 4; b++) { let r = 0; for (let q = 0; q < 4; q++) r += at(a, i + q - 1, k + b - 1) * wx[q]; s += r * wz[b]; } return s; };
        const bil = (a: Float32Array, X: number, Z: number) => { const fx = Math.max(0, Math.min(fnx - 1.0001, (X - fox) / fdx - 0.5)), fz = Math.max(0, Math.min(fnz - 1.0001, (Z - foz) / fdx - 0.5)), i = Math.floor(fx), k = Math.floor(fz), u = fx - i, v = fz - k, c = k * fnx + i; return (a[c] * (1 - u) + a[c + 1] * u) * (1 - v) + (a[c + fnx] * (1 - u) + a[c + fnx + 1] * u) * v; };
        const N3 = (X: number, Y: number, Z: number) => noise(X, Y, Z) * 2 - 1;
        // the aretes' crests as they stand on the ground: along each drawn line every 8 m, the highest point within 70 m
        // across it, smoothed along the crest
        const crests = (params.aretes as number[][][]).map(C => {
          const pts: number[][] = [];
          for (let j = 0; j + 1 < C.length; j++) {
            const [ax, az] = C[j], [bx, bz] = C[j + 1], L = Math.hypot(bx - ax, bz - az), nxv = -(bz - az) / L, nzv = (bx - ax) / L;
            for (let d = 0; d < L; d += 8) { const px = ax + (bx - ax) * d / L, pz = az + (bz - az) * d / L; let bo = 0, bh = -Infinity; for (let o = -70; o <= 70; o += 4) { const hh = cat(H16, px + nxv * o, pz + nzv * o); if (hh > bh) { bh = hh; bo = o; } } pts.push([px + nxv * bo, pz + nzv * bo]); }
          }
          pts.push(C[C.length - 1]);
          return pts.map((p, k) => { let sx = 0, sz = 0, w = 0; for (let q = Math.max(0, k - 3); q <= Math.min(pts.length - 1, k + 3); q++) { sx += pts[q][0]; sz += pts[q][1]; w++; } return [sx / w, sz / w]; });
        });
        // an integer hash to [0, 1)
        const hsh = (k: number, sd: number) => { let q = (Math.imul(k | 0, 0x27d4eb2d) ^ Math.imul(sd | 0, 0x165667b1)) >>> 0; q = Math.imul(q ^ (q >>> 15), 0x85ebca6b) >>> 0; q = Math.imul(q ^ (q >>> 13), 0xc2b2ae35) >>> 0; return ((q ^ (q >>> 16)) >>> 0) / 4294967296; };
        // beds along the bedding coordinate c: thick and thin (log-normal about `mean` m, spread `vary`), in packets of `per`
        // -> [bed index, how far up it 0..1, its thickness]
        const packets = new Map<number, number[]>();
        const beds = (c: number, mean: number, per: number, vary: number) => {
          const P = mean * per, pk = Math.floor(c / P), u = c / P - pk, key = pk * 1000 + mean;
          let bd = packets.get(key);
          if (!bd) { const w: number[] = []; let t = 0; for (let j = 0; j < per; j++) { const id = pk * per + j, gs = Math.sqrt(-2 * Math.log(1 - 0.999 * hsh(id, 101 + mean))) * Math.cos(2 * Math.PI * hsh(id, 102 + mean)), v = Math.exp(vary * gs); w.push(v); t += v; } bd = [0]; let acc = 0; for (const v of w) { acc += v / t; bd.push(acc); } bd[per] = 1; packets.set(key, bd); }
          let j = 0; while (j + 1 < per && bd[j + 1] <= u) j++;
          return [pk * per + j, (u - bd[j]) / Math.max(1e-6, bd[j + 1] - bd[j]), (bd[j + 1] - bd[j]) * P];
        };
        // a couloir at (X, Z): the fall line's frame from the 16 m ground smoothed over 40 m; couloir lines every 140 m across it
        // (jittered), 62 % of them cut, each along stretches of its length, 7 to 19 m wide (plus `widen`: its scree fan's cone
        // below), 10 to 26 m deep on steep ground -> { cut (m), on, steepC, dist (m from its line), w (m), SP, hk }
        const couloir = (X: number, Z: number, widen: number) => {
          const E = 40, sx = (cat(H16, X + E, Z) - cat(H16, X - E, Z)) / (2 * E), sz = (cat(H16, X, Z + E) - cat(H16, X, Z - E)) / (2 * E), sl2 = Math.hypot(sx, sz);
          const cdx = sl2 > 1e-4 ? sx / sl2 : 0, cdz = sl2 > 1e-4 ? sz / sl2 : 1, ac = -X * cdz + Z * cdx + 40 * N3(X / 260, 51, Z / 260), al = X * cdx + Z * cdz;
          const SP = 140, ci = Math.floor(ac / SP), hk = hsh(ci, 61), centre = (ci + 0.5 + (hsh(ci, 62) - 0.5) * 0.5) * SP, dist = Math.abs(ac - centre);
          const on = hk < 0.62 ? smooth(-0.35, 0.1, N3(al / 380, 52 + ci * 0.37, ci * 1.7)) : 0, w = 7 + 12 * hsh(ci, 63) + 4 * N3(al / 90, 53, ci) + widen;
          const steepC = smooth(0.6, 1.0, sl2), t = dist / w, prof = t < 1 ? (1 - t * t) ** 2 : 0;
          return { cut: (10 + 16 * hsh(ci, 64)) * prof * on * steepC, on, steepC, dist, w, SP, hk, prof };
        };
        // the bedding's normal (dip 22 deg toward 100 deg, as the faces' strata) and the faults [nx, nz, spacing, throw, seed]
        const dipR = 22 * Math.PI / 180, dirR = 100 * Math.PI / 180, BN = [Math.sin(dipR) * Math.cos(dirR), Math.cos(dipR), Math.sin(dipR) * Math.sin(dirR)];
        const FAULTS = [[Math.cos(0.61), Math.sin(0.61), 190, 24, 111], [Math.cos(2.09), Math.sin(2.09), 270, 18, 112]];
        for (let i = 0; i < n; i++) {
          const X = x[i], Z = z[i];
          const b = cat(H16, X, Z), e = 8, gx = (cat(H16, X + e, Z) - cat(H16, X - e, Z)) / (2 * e), gz = (cat(H16, X, Z + e) - cat(H16, X, Z - e)) / (2 * e), sl = Math.hypot(gx, gz);
          const steep = smooth(0.5, 1.1, sl), dxn = sl > 1e-4 ? gx / sl : 0, dzn = sl > 1e-4 ? gz / sl : 1;
          // the fall line's frame: across it gullies, along it they run (the couloirs take a smoother frame, 40 m, so they bend
          // with the face and do not break where it turns)
          const across = -X * dzn + Z * dxn, along = X * dxn + Z * dzn;
          const gully = 1 - Math.abs(N3(across / 42, along / 300, 1.3)), rib = 1 - Math.abs(N3(across / 17, along / 90, 4.1));
          let h = b - gully ** 3 * 7 * steep + (rib ** 2 - 0.4) * 2.5 * steep;
          // couloirs: deep gullies straight down the fall line every 80 to 200 m, some long and some short, narrow at their
          // heads and wider below; the ground between them stands as buttresses
          {
            const C = couloir(X, Z, 0);
            if (C.cut > 0) h -= C.cut;
            h += 4 * C.steepC * smooth(30, 70, Math.min(C.dist, C.SP - C.dist)) * (C.hk < 0.62 ? 1 : 0.3);
          }
          // crags and buttresses: ridged octaves at 40 to 300 m, strongest on the steepest ground
          let rg = 0, ra = 1, rn = 0; for (let o = 0; o < 4; o++) { const f = 2 ** o, r1 = 1 - Math.abs(N3(X * f / 300 + o * 3.1, 15 + o, Z * f / 300)); rg += r1 * r1 * ra; rn += ra; ra *= 0.55; }
          h += (rg / rn - 0.45) * 26 * steep ** 1.3;
          // facets: the rock breaks along its joints into planes, here the borders of jittered cells stand out as edges
          const [c1, c2] = cellular(X / 34, 0.37, Z / 34, 1);
          h += (1 - smooth(0, 0.3, c2 - c1)) * 4.5 * steep - 2 * steep;
          // the bedding (the faces' own: dipping 22 deg toward 100 deg, scenes/landmarks.ts): a tilted plane, folded a little,
          // offset across two sets of steep faults (each block between two faults its own throw), so its beds and bands run
          // across the face at a slant and break off at the faults, not along the height
          let bedC = X * BN[0] + h * BN[1] + Z * BN[2] + 22 * N3(X / 700, 71, Z / 700) + 8 * N3(X / 160, 72, Z / 160);
          for (const [fx2, fz2, fsp, thr, sd] of FAULTS) { const fq = (X * fx2 + Z * fz2 + 25 * N3(X / 300, sd, Z / 300)) / fsp, fk = Math.floor(fq); bedC += (hsh(fk, sd) - 0.5) * 2 * thr; }
          // ledges: thin beds (4 to 30 m) as benches and risers where the face is steep enough to show them, patchy
          {
            const [bi, fb, T] = beds(bedC, 12, 4, 0.6);
            h += (smooth(0.3, 0.75, fb) - fb) * T * 0.35 * smooth(0.6, 1.0, sl) * smooth(0.55, 0.75, N3(X / 500, 11, Z / 500) * 0.5 + 0.5) * smooth(0.2, 0.6, N3(X / 90, 12, Z / 90) * 0.5 + 0.5) * (hsh(bi, 81) < 0.65 ? 1 : 0.3);
          }
          // cliff bands on the high faces: thick beds (12 to 90 m, log-normal about 38 m) as steep risers over gentler ledges
          // where snow lies, each band its own strength (strong ones stand as cliffs, weak ones as broken slopes), breaking off
          const hiFace = smooth(0.72, 1.05, sl) * smooth(2860, 3020, b) * smooth(0.38, 0.6, N3(X / 220, 21, Z / 220) * 0.5 + 0.5) * smooth(0.25, 0.55, N3(X / 70, 24, Z / 70) * 0.5 + 0.5);
          if (hiFace > 0.01) {
            const [bi, fb, T] = beds(bedC + 1000, 38, 5, 0.55), strong = hsh(bi, 91), riseAt = 0.45 + 0.25 * hsh(bi, 92);
            const prof = smooth(riseAt, Math.min(0.98, riseAt + 0.25 + 0.15 * hsh(bi, 93)), fb), stair = (prof - fb) * T;
            h += stair * (strong < 0.6 ? 0.45 + 0.3 * strong : 0.12) * hiFace;
          }
          // a general roughness
          h += N3(X / 60, 3, Z / 60) * 2.2 + N3(X / 23, 5, Z / 23) * 0.9 * (0.3 + steep);
          // the summit's aretes: within 140 m of a crest the flanks are cut to a knife edge, 55 deg on the lee (south and
          // south-west, where the cornices grow), 47 deg on the other side, from the crest's own height
          if (b > 3300) {
            for (const C of crests) {
              let bd = Infinity, bt = 0, bj = 0, side = 0;
              for (let j = 0; j + 1 < C.length; j++) { const [ax, az] = C[j], [bx, bz] = C[j + 1], ex = bx - ax, ez = bz - az, L2 = ex * ex + ez * ez, t = Math.max(0, Math.min(1, ((X - ax) * ex + (Z - az) * ez) / L2)), dx2 = X - ax - ex * t, dz2 = Z - az - ez * t, d = Math.hypot(dx2, dz2); if (d < bd) { bd = d; bt = t; bj = j; side = Math.sign(ex * dz2 - ez * dx2); } }
              if (bd > 140) continue;
              const [ax, az] = C[bj], [bx, bz] = C[bj + 1], cx0 = ax + (bx - ax) * bt, cz0 = az + (bz - az) * bt;
              // the crest's height: the highest ground across it within 30 m
              let hc = -Infinity; const nxv = -(bz - az), nzv = bx - ax, nl = Math.hypot(nxv, nzv) || 1;
              for (let o = -30; o <= 30; o += 6) hc = Math.max(hc, cat(H16, cx0 + nxv / nl * o, cz0 + nzv / nl * o));
              // (side > 0 is left of the crest's direction: for these crests, drawn west to east and north-west to the
              // summit, the south and south-west flank, the lee)
              const lee = side > 0 ? (params.leeLeft ? 1 : 0) : (params.leeLeft ? 0 : 1), tanA = lee ? 1.6 : 1.15;
              const cut = hc + 2 - bd * tanA - 0.0006 * bd * bd;
              const w = 1 - smooth(100, 140, bd);
              // (a smooth minimum, 3 m wide: the crest itself stays a ridge, not a seam)
              const smin = (a: number, c: number, k: number) => (a + c - Math.sqrt((a - c) ** 2 + k * k)) / 2;
              h = h + (smin(h, cut, 3) - h) * w;
            }
          }
          // the Little Ice Age's moraines: a ridge just outside its margin, below its equilibrium line, highest at the snout
          const d = bil(LD, X, Z), low = smooth(params.liaEla + 60, params.liaEla - 280, b), today = bil(TODAY, X, Z);
          const crest = 12 + 4 * N3(X / 120, 13, Z / 120), wdt = d < crest ? 13 : 26;
          const mor = (26 + 10 * N3(X / 300, 17, Z / 300)) * low * Math.exp(-(((d - crest) / wdt) ** 2)) * (today > 1 ? 0 : 1);
          // the forefield inside the old margin, where today's glacier has gone: hummocky till
          const fore = d < crest && today < 1 ? low : 0;
          h += mor + fore * (N3(X / 35, 19, Z / 35) * 2.5 + N3(X / 12, 23, Z / 12) * 0.8);
          moraine[i] = Math.min(1, mor / 8) + (fore > 0.2 && mor < 4 ? 0.5 : 0);
          // scree fans: from gentle ground off the ice, up the fall line (20 m steps, 240 m at most) to where the ground turns
          // steep; if a couloir comes out there (its width widened by the way come down: a cone), this is its fan, raised a little
          let fan = 0;
          if (sl < 0.8 && bil(ICE, X, Z) < 1 && b < 3500) {
            let px = X, pz = Z, trav = 0;
            for (let k = 0; k < 12; k++) {
              const gx2 = bil(H16, px + 8, pz) - bil(H16, px - 8, pz), gz2 = bil(H16, px, pz + 8) - bil(H16, px, pz - 8), gl = Math.hypot(gx2, gz2);
              if (gl / 16 > 0.9) { const C = couloir(px, pz, trav * 0.45); fan = C.on * C.steepC * C.prof * (1 - trav / 280); break; }
              if (gl / 16 < 0.04) break;
              px += gx2 / gl * 20; pz += gz2 / gl * 20; trav += 20;
            }
            h += 2.5 * fan;
          }
          // the ice: its surface smooth over the bed (Catmull-Rom of the 16 m surface), lowered in the icefall between the seracs
          let iceH = bil(ICE, X, Z);
          // (the highest ground holds a skin of snow and ice over its crests, not a dome: the arete's shape shows through)
          iceH = Math.min(iceH, iceH + (2.5 - iceH) * smooth(3480, 3650, b));
          // steep faces hold no more than a veneer: where the bed is steeper than about 37 deg the ice is a thin skin over
          // rock (smears and verglas, the faces' own), not a snowfield
          const steepBed = smooth(0.7, 0.85, sl);
          // (not in the icefall, among its seracs or in the route's lane between them: there the steep bed is the point, and
          // the glacier runs over it)
          const inIcefall = (params.icefall as number[][][]).some(([[a0, b0], [a1, b1]]) => X >= Math.min(a0, a1) && X <= Math.max(a0, a1) && Z >= Math.min(b0, b1) && Z <= Math.max(b0, b1)) && today > 8;
          if (iceH > 0.3 && steepBed > 0 && bil(DROP, X, Z) < 0.5 && !inIcefall) iceH = iceH * (1 - steepBed) + Math.min(iceH, 1.5) * steepBed;
          let s = h;
          if (iceH > 0.3) {
            // (lowered between the seracs, but never to the bed: the icefall's floor is ice)
            // (smooth maxima: a hard max leaves kinks along the grid's cells that catch the sun as a lattice)
            const smax = (a: number, c: number, k: number) => (a + c + Math.sqrt((a - c) ** 2 + k * k)) / 2;
            const surf16 = smax(cat(H16, X, Z) + 3, cat(H16, X, Z) + cat(ICE, X, Z) - cat(DROP, X, Z), 4) + N3(X / 40, 29, Z / 40) * 0.6;
            s = Math.max(h, surf16 * smooth(0.3, 6, iceH) + h * (1 - smooth(0.3, 6, iceH)));
          }
          height[i] = s; ice[i] = Math.max(0, s - h);
          // the surface
          const hh = s, slope = sl + steep * 0.3 * Math.abs(N3(X / 30, 31, Z / 30));
          let code = 1;
          if (bil(DROP, X, Z) > 0.5 && iceH > 3) code = 3;
          else if (steepBed > 0.5 && ice[i] < 6 && bil(DROP, X, Z) < 0.5 && !inIcefall) code = 0;
          else if (ice[i] > 0.8) code = hh > params.ela + 40 * N3(X / 250, 37, Z / 250) ? 4 : (today > 1 && today < 18 && hh < params.liaEla - 350 ? 5 : 3);
          else if (slope > 0.82 || (slope > 0.62 && hh > 3350)) code = 0;
          else if (moraine[i] > 0.15) code = 2;
          // (scree: the fans below the couloirs, and a narrower apron at the foot of the cliffs)
          else if (slope < 0.82 && (fan > 0.25 + 0.15 * N3(X / 25, 55, Z / 25) || bil(STN, X, Z) > 0.24 + 0.06 * N3(X / 60, 56, Z / 60))) code = 1;
          else if (hh < 2420 + 120 * N3(X / 300, 43, Z / 300) && slope < 0.65) code = 6;
          else code = hh > 2650 ? 1 : (slope < 0.5 ? 6 : 1);
          surface[i] = code;
          // the trimline: rock the Little Ice Age glacier covered and today's has left, on the trough's walls: polished pale
          // rock with no lichen yet (0..1, fading over 30 m inside the old margin)
          trim[i] = code === 0 || code === 1 ? smooth(0, -30, d) * (ice[i] < 0.5 ? 1 : 0) * smooth(0.3, 0.6, sl) : 0;
        }
      },
    });
    return { ...G, others, aux, core };
  });
}
