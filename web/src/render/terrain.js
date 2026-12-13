// The ground: the massif's core grid (4 m) inside the far ring (32 m), drawn as a CDLOD quadtree (daedala/nodes/terrain:
// instanced patches that halve in size toward the camera, morphing toward the coarser level before they hand over, skirts
// as a guard) down to half-metre quads at the feet. Heights: Catmull-Rom over the core grid, bilinear over the far ring,
// blended across the core's last 200 m, plus fine relief near the camera by the surface: ridged on rock, lumpy on
// moraine, smooth on ice and firn.
// Materials by the pack's surface codes (rock, scree, moraine, ice, firn, debris, grass, water), each sample's own, blended
// between samples: granite and gneiss (foliation bands, warm oxidised patches, map lichen on stable faces, dark wet streaks
// under steps), pale scree, grey-brown till, glacier ice with dirt, firn, debris on ice, alpine turf.
// The relief's own shadow: per 8 m cell of the core, the height above which the sun is in sight (marched toward the sun
// over the grid), so anything at (x, y, z) is in the mountain's shadow when y is below it (meshes read it too: litAt).
// Snow layer hook: every surface function in app.hooks.surface runs on the colour, roughness and normal before lighting.
//   createTerrain(app, mountain) -> { mesh, U, update(camera), updateShadows(sunDir), heightNode(xz), litAt(p), heightAtCPU }
import * as THREE from 'three/webgpu';
import { Fn, If, Discard, float, int, uint, vec2, vec3, vec4, uniform, instancedArray, instanceIndex, attribute, positionWorld, cameraPosition,
  clamp, max, min, mix, smoothstep, fract, floor, length, normalize, abs, select, sqrt, pow, dot, transformNormalToView, varying, packHalf2x16, unpackHalf2x16, sin, fwidth, mx_worley_noise_float } from 'three/tsl';
import { noise2, fbm2, ridged2 } from './noise.js';
import { selectNodes, patchGeometry, createHeightBounds } from 'daedala/nodes/terrain';
import { SURF, RELIEF } from '../world/relief.js';
import { reliefNode, farReliefNode } from './relief.js';

export const PATCH = 32;
// (the surfaces' albedo, roughness and relief: world/relief.js, shared with the CPU twin)
export { SURF };

export function createTerrain(app, mountain, { crevasseNode = null } = {}) {
  const { renderer } = app, core = mountain.core, far = mountain.far;
  const nx = core.nx, nz = core.nz, dx = core.dx, ox = core.origin[0], oz = core.origin[1], N = nx * nz;
  const fnx = far.nx, fnz = far.nz, fdx = far.dx, fox = far.origin[0], foz = far.origin[1];
  const H = mountain.layers.height, codes = mountain.layers.surface, iceL = mountain.layers.ice;
  // per sample: the fine relief's amplitude, smoothed over a couple of samples so it does not step at a code's edge
  const amp = mountain.reliefAmplitude();
  const hBuf = instancedArray(Float32Array.from(H), 'float'), aBuf = instancedArray(amp, 'float');
  // (the code per sample, and in its fraction the trimline: code + 0.45 x trim, so a code still rounds to itself)
  const trimL = mountain.layers.trim, cBuf = instancedArray(Float32Array.from(codes, (c, i) => c + (trimL ? 0.45 * trimL[i] / 255 : 0)), 'float'), iBuf = instancedArray(Float32Array.from(iceL ?? new Float32Array(N)), 'float');
  // (the far ring: height and today's ice (its glaciers, scenes/far.ts) in one buffer, x and y: a fragment stage may bind
  // only 8 storage buffers)
  const farHI = new Float32Array(mountain.farHeight.length * 2); for (let i = 0; i < mountain.farHeight.length; i++) { farHI[i * 2] = mountain.farHeight[i]; farHI[i * 2 + 1] = mountain.farIce?.[i] ?? 0; }
  const fBuf = instancedArray(farHI, 'vec2');
  const nBuf = instancedArray(N, 'uint');
  // the icefall's floor: how far it lies below the surface between the seracs (glacier.json's drop, 16 m), for its shade
  const GG = mountain.glacier, dropL = GG?.layers?.drop, gD = GG?.grid;
  // (and the debris the ice brings out (glacier.json debris: the medial and lateral moraines), y of the same buffer)
  const debL = GG?.layers?.debris;
  const gDD = dropL ? new Float32Array(dropL.length * 2) : null; if (gDD) for (let i = 0; i < dropL.length; i++) { gDD[i * 2] = dropL[i]; gDD[i * 2 + 1] = debL?.[i] ?? 0; }
  const dBuf = gDD ? instancedArray(gDD, 'vec2') : null;
  const glacierAt = xz => {
    const fx = xz.x.sub(gD.origin[0]).div(gD.dx), fz = xz.y.sub(gD.origin[1]).div(gD.dx), i = floor(fx), k = floor(fz), u = fx.sub(i), v = fz.sub(k);
    const g = (a, b) => dBuf.element(clamp(int(k.add(b)), 0, gD.nz - 1).mul(gD.nx).add(clamp(int(i.add(a)), 0, gD.nx - 1)));
    return mix(mix(g(0, 0), g(1, 0), u), mix(g(0, 1), g(1, 1), u), v);
  };
  const dropAt = xz => (dBuf ? glacierAt(xz).x : float(0));
  const debrisAt = xz => (dBuf && debL ? glacierAt(xz).y : float(0));
  const SN = 1024, sdx = (nx * dx) / SN, sBuf = instancedArray(new Float32Array(SN * SN).fill(-1e4), 'float');
  const U = {
    lodK: uniform(2.2), camPos: uniform(new THREE.Vector3()), detail: uniform(1), sunDir: uniform(new THREE.Vector3(0.3, 0.8, 0.3)),
    snowline: uniform(3050),   // the far ranges' permanent snow (the mountain's own; the snow layer covers the core)
    ela: uniform(mountain.json?.ela ?? 2780),   // the Skald Glacier's equilibrium line: firn above it, bare ice below
    show: uniform(1),
  };
  const half = (nx - 1) * dx / 2, cx = ox + half, cz = oz + half;
  // ---- sampling
  const idx = (i, k) => clamp(int(k), 0, nz - 1).mul(nx).add(clamp(int(i), 0, nx - 1));
  const fidx = (i, k) => clamp(int(k), 0, fnz - 1).mul(fnx).add(clamp(int(i), 0, fnx - 1));
  const gridF = xz => vec2(xz.x.sub(ox).div(dx), xz.y.sub(oz).div(dx));
  const bilinear = (buf, xz) => { const f = gridF(xz), i = floor(f.x), k = floor(f.y), u = f.x.sub(i), v = f.y.sub(k), g = (a, b) => buf.element(idx(i.add(a), k.add(b)));
    return mix(mix(g(0, 0), g(1, 0), u), mix(g(0, 1), g(1, 1), u), v); };
  const crW = t => [t.negate().add(2).mul(t).sub(1).mul(t).div(2), t.mul(3).sub(5).mul(t).mul(t).add(2).div(2), t.mul(-3).add(4).mul(t).add(1).mul(t).div(2), t.sub(1).mul(t).mul(t).div(2)];
  const catmull = (buf, xz) => { const f = gridF(xz), i = floor(f.x), k = floor(f.y), wx = crW(f.x.sub(i)), wz = crW(f.y.sub(k)); let s = float(0);
    for (let b = 0; b < 4; b++) { let r = float(0); for (let a = 0; a < 4; a++) r = r.add(buf.element(idx(i.add(a - 1), k.add(b - 1))).mul(wx[a])); s = s.add(r.mul(wz[b])); } return s; };
  const farAt = xz => { const fx = xz.x.sub(fox).div(fdx), fz = xz.y.sub(foz).div(fdx), i = floor(fx), k = floor(fz), u = fx.sub(i), v = fz.sub(k), g = (a, b) => fBuf.element(fidx(i.add(a), k.add(b))).x;
    return mix(mix(g(0, 0), g(1, 0), u), mix(g(0, 1), g(1, 1), u), v); };
  const farIceAt = xz => { const fx = xz.x.sub(fox).div(fdx), fz = xz.y.sub(foz).div(fdx), i = floor(fx), k = floor(fz), u = fx.sub(i), v = fz.sub(k), g = (a, b) => fBuf.element(fidx(i.add(a), k.add(b))).y;
    return mix(mix(g(0, 0), g(1, 0), u), mix(g(0, 1), g(1, 1), u), v); };
  // 0 inside the core, 1 beyond it (across its last 200 m)
  const beyond = xz => smoothstep(half - RELIEF.band[0], half - RELIEF.band[1], max(abs(xz.x.sub(cx)), abs(xz.y.sub(cz))));
  const farDetail = xz => farReliefNode(xz);
  // the fine relief: ridged crests and creases on rock (3 to 20 m), lumps on moraine, a little on ice
  // (world/relief.js and render/relief.js: one formula, its CPU twin is mountain.drawnHeightAt)
  const detailAt = (xz, a) => reliefNode(xz, a);
  const baseHeight = xz => { const b = beyond(xz); return mix(catmull(hBuf, xz), farAt(xz).add(farDetail(xz).mul(b)), b); };
  const heightAt = (xz, near = float(1)) => baseHeight(xz).add(detailAt(xz, bilinear(aBuf, xz)).mul(near).mul(U.detail).mul(float(1).sub(beyond(xz))));

  // ---- normals of the core grid (central differences of Catmull-Rom's grid), packed as two halves
  const normalPass = Fn(() => {
    const i = int(instanceIndex).mod(nx), k = int(instanceIndex).div(nx);
    const hx = hBuf.element(idx(i.add(1), k)).sub(hBuf.element(idx(i.sub(1), k))), hz = hBuf.element(idx(i, k.add(1))).sub(hBuf.element(idx(i, k.sub(1))));
    const n = normalize(vec3(hx.negate(), 2 * dx, hz.negate()));
    nBuf.element(instanceIndex).assign(packHalf2x16(n.xz));
  })().compute(N);
  const coreNormal = xz => { const f = gridF(xz), i = floor(f.x), k = floor(f.y), u = f.x.sub(i), v = f.y.sub(k), g = (a, b) => unpackHalf2x16(nBuf.element(idx(i.add(a), k.add(b))));
    const n2 = mix(mix(g(0, 0), g(1, 0), u), mix(g(0, 1), g(1, 1), u), v); return vec3(n2.x, sqrt(max(float(1).sub(dot(n2, n2)), 0.0)), n2.y); };

  // ---- the relief's shadow: per shadow cell the height above which the sun is in sight
  const shadowPass = Fn(() => {
    const i = int(instanceIndex).mod(SN), k = int(instanceIndex).div(SN);
    const x = float(i).add(0.5).mul(sdx).add(ox), z = float(k).add(0.5).mul(sdx).add(oz);
    const sd = U.sunDir, horiz = max(length(sd.xz), 1e-4), dir = sd.xz.div(horiz), tanAlt = sd.y.div(horiz);
    const need = float(-1e4).toVar(), t = float(sdx).toVar();
    for (let s = 0; s < 72; s++) {
      const p = vec2(x.add(dir.x.mul(t)), z.add(dir.y.mul(t)));
      need.assign(max(need, baseHeight(p).sub(t.mul(tanAlt))));
      t.mulAssign(1.085); t.addAssign(sdx * 0.6);
    }
    sBuf.element(instanceIndex).assign(need);
  })().compute(SN * SN);
  // lit (0..1) at a world point: above the height the sun needs (soft over a few metres, more far from the ridge that casts it)
  const litAt = p => {
    const fx = p.x.sub(ox).div(sdx).sub(0.5), fz = p.z.sub(oz).div(sdx).sub(0.5), i = floor(fx), k = floor(fz), u = fx.sub(i), v = fz.sub(k);
    const g = (a, b) => sBuf.element(clamp(int(k.add(b)), 0, SN - 1).mul(SN).add(clamp(int(i.add(a)), 0, SN - 1)));
    const need = mix(mix(g(0, 0), g(1, 0), u), mix(g(0, 1), g(1, 1), u), v);
    const inCore = float(1).sub(beyond(p.xz));
    return mix(float(1), smoothstep(need.sub(6), need.add(6), p.y), inCore).mul(smoothstep(-0.02, 0.03, U.sunDir.y));
  };

  // ---- the patch
  const P = PATCH, patch = patchGeometry(P), geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(patch.position, 3));
  geo.setAttribute('guv', new THREE.BufferAttribute(patch.guv, 3));
  geo.setIndex(new THREE.BufferAttribute(patch.index, 1));
  const MAXN = 3000, nodeArr = new Float32Array(MAXN * 4), nodeAttr = new THREE.InstancedBufferAttribute(nodeArr, 4);
  geo.setAttribute('inode', nodeAttr); geo.instanceCount = 0; geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  const node = attribute('inode', 'vec4'), g = attribute('guv', 'vec3');
  const xz0 = node.xy.add(g.xy.div(P).mul(node.z)), size = node.z;
  const d0 = length(vec3(xz0.x, baseHeight(xz0), xz0.y).sub(U.camPos));
  const morph = clamp(d0.sub(size.mul(U.lodK).mul(1.6)).div(size.mul(U.lodK).mul(0.4)), 0, 1);
  const xz = xz0.sub(fract(g.xy.mul(0.5)).mul(2 / P).mul(size).mul(morph));
  // (the fine relief only on patches whose quads are fine enough to carry it)
  const nearOn = smoothstep(4.0, 1.5, size.div(P));
  const hFinal = heightAt(xz, nearOn).add((app.hooks.height ?? []).reduce((a, f) => a.add(f(xz)), float(0))), skirt = g.z.mul(size.mul(0.02).add(1.5));   // Snow layer hook: app.hooks.height (xz -> m added: snow and drifts)
  const vXZ = varying(xz, 'vXZ'), vH = varying(hFinal, 'vH');
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0 });
  mat.positionNode = vec3(xz.x, hFinal.sub(skirt), xz.y);

  // ---- the normal: the grid's (or the far ring's), plus the fine relief's near the camera
  const Nw = Fn(() => {
    const p = vXZ, camD = length(positionWorld.sub(cameraPosition)), b = beyond(p), n = coreNormal(p).toVar();
    If(b.greaterThan(0.001), () => {
      const e = float(16), hF = q => farAt(q).add(farDetail(q));
      const nF = normalize(vec3(hF(p.sub(vec2(e, 0))).sub(hF(p.add(vec2(e, 0)))), e.mul(2), hF(p.sub(vec2(0, e))).sub(hF(p.add(vec2(0, e))))));
      n.assign(normalize(mix(n, nF, b)));
    });
    If(camD.lessThan(1500).and(b.lessThan(0.999)), () => {
      const a = bilinear(aBuf, p), e = float(0.35).add(camD.mul(0.004));
      const dh = vec2(detailAt(p.add(vec2(e, 0)), a).sub(detailAt(p.sub(vec2(e, 0)), a)), detailAt(p.add(vec2(0, e)), a).sub(detailAt(p.sub(vec2(0, e)), a))).div(e.mul(2));
      n.assign(normalize(n.add(vec3(dh.x.negate(), 0, dh.y.negate()).mul(smoothstep(1500, 600, camD)).mul(U.detail))));
    });
    return n;
  })();

  // ---- the surfaces
  const surfaceColor = Fn(() => {
    const p = vXZ, h = vH, n = Nw, camD = length(positionWorld.sub(cameraPosition)), b = beyond(p);
    const slope = sqrt(max(float(1).sub(n.y.mul(n.y)), 0)).div(max(n.y, 0.05));
    const f = gridF(p), i0 = floor(f.x), k0 = floor(f.y), u = f.x.sub(i0), v = f.y.sub(k0);
    const col = vec3(0).toVar(), rough = float(0).toVar();
    // the far ring's own surfaces: rock where steep, permanent snow above the snowline, turf low down
    const farCode = select(slope.greaterThan(0.85), float(0), select(h.greaterThan(U.snowline.add(noise2(p.x.div(700), p.y.div(700), 63).mul(250))), float(4), select(h.lessThan(2350), float(6), float(1))));
    const codeAt = (a, c) => mix(cBuf.element(idx(i0.add(a), k0.add(c))), farCode, step01(b));
    const add = (code, w) => {
      for (let s = 0; s < SURF.length; s++) {
        const S = SURF[s], ws = select(code.round().equal(s), w, float(0));
        col.addAssign(vec3(...S.albedo).mul(ws)); rough.addAssign(float(S.rough).mul(ws));
      }
    };
    add(codeAt(0, 0), float(1).sub(u).mul(float(1).sub(v))); add(codeAt(1, 0), u.mul(float(1).sub(v)));
    add(codeAt(0, 1), float(1).sub(u).mul(v)); add(codeAt(1, 1), u.mul(v));
    const c = col.toVar();
    // weights of rock and ice round here (for their own variety)
    const rockW = Fn(() => { const w = float(0).toVar(); for (const [a, cc, ww] of [[0, 0, float(1).sub(u).mul(float(1).sub(v))], [1, 0, u.mul(float(1).sub(v))], [0, 1, float(1).sub(u).mul(v)], [1, 1, u.mul(v)]]) w.addAssign(select(codeAt(a, cc).round().equal(0), ww, float(0))); return w; })();
    // large-scale variety: warmer oxidised rock, darker bands, the gneiss's foliation dipping across the faces
    const big = fbm2(p.x.div(420), p.y.div(420), 71, 3), mid = noise2(p.x.div(37), p.y.div(37), 72);
    // (the foliation as irregular pale and dark streaks, not a ruled stripe: warped hard, at a slant, faint, and fainter still
    // on the steep faces where the beds and joints carry the pattern)
    // (the fine colour noises fade where a pixel covers a good part of a metre: on steep ground seen from below, or far)
    const pixK = smoothstep(0.9, 0.25, length(fwidth(positionWorld)));
    // (the rock's own variety only where there is rock: a branch, so the glacier and the snow do not pay for it)
    If(rockW.greaterThan(0.001), () => {
      const fol = sin(h.mul(0.21).add(p.x.mul(0.09)).add(p.y.mul(0.05)).add(fbm2(p.x.div(45), p.y.div(45), 73, 3).mul(9))).mul(0.5).add(0.5).mul(smoothstep(-0.2, 0.4, noise2(p.x.div(160), p.y.div(160), 79))).mul(float(1).sub(smoothstep(0.8, 1.6, slope).mul(0.75)));
      const rockVar = mix(vec3(0.9, 0.93, 0.97), vec3(1.25, 1.05, 0.86), smoothstep(-0.1, 0.55, big)).mul(mid.mul(0.12).add(1)).mul(mix(float(0.94), float(1.04), fol));
      const near = smoothstep(320, 60, camD);
      // iron: warm brown patches where the rock has weathered (tens of metres), and rust streaks down the fall line below
      // ledges and seams on steep rock
      const ironP = smoothstep(0.25, 0.7, fbm2(p.x.div(70).add(3.1), p.y.div(70), 84, 3).mul(0.5).add(0.5));
      const rust = smoothstep(0.62, 0.86, noise2(p.x.div(2.2).add(p.y.div(2.2)), h.div(28), 85).mul(0.5).add(0.5)).mul(smoothstep(0.8, 1.5, slope)).mul(smoothstep(0.4, 0.7, noise2(p.x.div(40), p.y.div(40), 86).mul(0.5).add(0.5)));
      // lichens on stable rock: yellow-green map lichen on faces to the sky, black lichen in streaks where water runs, small
      // orange patches on the tops of blocks and ledges; none on the polished rock the glacier left
      const stable = smoothstep(3500, 2600, h).mul(near);
      const lichen = smoothstep(0.35, 0.75, fbm2(p.x.div(2.3), p.y.div(2.3), 74, 3).add(0.15)).mul(smoothstep(1.6, 0.5, slope)).mul(stable);
      const blackL = smoothstep(0.55, 0.8, noise2(p.x.div(1.6), h.div(14), 87).mul(0.5).add(0.5)).mul(smoothstep(0.7, 1.4, slope)).mul(smoothstep(3700, 2800, h)).mul(near);
      const orange = smoothstep(0.78, 0.92, noise2(p.x.div(1.1).add(9.3), p.y.div(1.1), 88).mul(0.5).add(0.5)).mul(smoothstep(0.9, 0.35, slope)).mul(stable);
      const streak = smoothstep(0.55, 0.85, noise2(p.x.div(3.5), h.div(60), 75).mul(0.5).add(0.5)).mul(smoothstep(0.9, 1.6, slope));
      // the trimline: rock the Little Ice Age glacier polished and today's has left: paler, smoother, cleaner
      const trimW = Fn(() => { const w = float(0).toVar(); for (const [a, cc, ww] of [[0, 0, float(1).sub(u).mul(float(1).sub(v))], [1, 0, u.mul(float(1).sub(v))], [0, 1, float(1).sub(u).mul(v)], [1, 1, u.mul(v)]]) { const k = cBuf.element(idx(i0.add(a), k0.add(cc))); w.addAssign(clamp(k.sub(k.round()).div(0.45), 0, 1).mul(ww)); } return w.mul(float(1).sub(step01(b))); })();
      const rc = c.mul(rockVar).toVar();
      rc.assign(mix(rc, rc.mul(vec3(1.3, 1.0, 0.72)), ironP.mul(0.45)));
      rc.assign(mix(rc, vec3(0.36, 0.19, 0.09), rust.mul(0.45).mul(pixK)));
      const unpolished = float(1).sub(trimW);
      rc.assign(mix(rc, vec3(0.42, 0.42, 0.2), lichen.mul(0.5).mul(unpolished).mul(pixK)));
      rc.assign(mix(rc, vec3(0.04, 0.04, 0.035), blackL.mul(0.6).mul(unpolished).mul(pixK)));
      rc.assign(mix(rc, vec3(0.62, 0.3, 0.06), orange.mul(0.7).mul(unpolished).mul(pixK)));
      rc.assign(mix(rc, vec3(0.07, 0.07, 0.07), streak.mul(0.5).mul(unpolished)));
      rc.assign(mix(rc, mix(vec3(0.3, 0.3, 0.29), vec3(0.36, 0.355, 0.34), mid.mul(0.5).add(0.5)), trimW.mul(0.6)));
      c.assign(mix(c, rc, rockW));
    });
    // the glacier's surface: firn above the equilibrium line and bare ice below it, parted by one clean line (with
    // gentle lobes) rather than sample by sample. Bare ice: weathered white-grey crust, grey-blue where wet, dust in streaks
    // along the flow and in cryoconite specks, ogives below the icefall, greyer low down where it has melted longest, and the
    // medial and lateral moraines as dark stripes along the flow where the ice brings its rock out (glacier.json debris).
    // Firn: grey-white old snow, dusty, mottled by its suncups.
    const glacW = Fn(() => { const w = float(0).toVar(); for (const [a, cc, ww] of [[0, 0, float(1).sub(u).mul(float(1).sub(v))], [1, 0, u.mul(float(1).sub(v))], [0, 1, float(1).sub(u).mul(v)], [1, 1, u.mul(v)]]) { const k = codeAt(a, cc).round(); w.addAssign(select(k.equal(3).or(k.equal(4)), ww, float(0))); } return w.mul(float(1).sub(step01(b))); })();
    If(glacW.greaterThan(0.001), () => {
      const lobe = noise2(p.x.div(180), p.y.div(180), 409).mul(22).add(noise2(p.x.div(55), p.y.div(55), 410).mul(7));
      const firn = smoothstep(U.ela.sub(10), U.ela.add(10), h.add(lobe));
      const streaks = smoothstep(0.25, 0.75, fbm2(p.x.div(7), p.y.div(70), 76, 3).mul(0.5).add(0.5)).mul(0.35);
      const ogive = smoothstep(0.3, 0.7, sin(p.y.add(p.x.mul(p.x).div(900)).div(26)).mul(0.5).add(0.5)).mul(smoothstep(-650, -900, p.y)).mul(smoothstep(-2300, -1500, p.y)).mul(0.3);
      const melt = smoothstep(2750, 2300, h).mul(0.4);
      // (cryoconite: dark dust in small round melt holes, the same pits as the relief's)
      const specks = smoothstep(0.13, 0.06, mx_worley_noise_float(p.div(0.3), 0.9)).mul(smoothstep(60, 8, camD)).mul(pixK);
      // (bare ice is a good deal darker than snow: a weathered white-grey crust over grey-blue, albedo 0.3 to 0.45)
      const iceC = mix(mix(vec3(0.27, 0.3, 0.32), vec3(0.2, 0.22, 0.24), melt), vec3(0.13, 0.13, 0.13), streaks.add(ogive).mul(0.8)).mul(mix(float(0.9), float(1.06), mid)).toVar();
      iceC.assign(mix(iceC, vec3(0.08, 0.075, 0.07), specks.mul(0.6)));
      // (the moraines on the ice: debris brought out below the ELA, a rubble of grey and brown stones)
      const deb = debrisAt(p).mul(smoothstep(U.ela.add(40), U.ela.sub(120), h));
      const rubble = noise2(p.x.div(1.3), p.y.div(1.3), 412).mul(0.5).add(noise2(p.x.div(4), p.y.div(4), 413).mul(0.5));
      iceC.assign(mix(iceC, mix(vec3(0.09, 0.085, 0.08), vec3(0.2, 0.18, 0.16), rubble.mul(0.5).add(0.5)), smoothstep(0.1, 0.4, deb.add(rubble.mul(0.08)))));
      const firnC = mix(vec3(0.66, 0.66, 0.65), vec3(0.52, 0.5, 0.46), smoothstep(0.55, 0.8, noise2(p.x.div(0.45), p.y.div(0.45), 414).mul(0.5).add(0.5)).mul(smoothstep(80, 10, camD)).mul(pixK).mul(0.6)).mul(mix(float(0.95), float(1.03), mid));
      const g = mix(iceC, firnC, firn);
      c.assign(mix(c, g, glacW)); rough.assign(mix(rough, mix(float(0.84), float(0.88), firn), glacW));
      // the icefall's floor between the seracs: deep and narrow, in their shade: blue-grey, darker the deeper it lies
      const drop = dropAt(p);
      c.assign(mix(c, mix(vec3(0.3, 0.38, 0.46), vec3(0.06, 0.1, 0.16), smoothstep(6, 22, drop)), smoothstep(1.5, 6, drop).mul(glacW)));
    });
    // stony ground (scree, moraine, debris on ice): stones and boulders, light and dark, a metre or three across, near
    const stonyW = Fn(() => { const w = float(0).toVar(); for (const [a, cc, ww] of [[0, 0, float(1).sub(u).mul(float(1).sub(v))], [1, 0, u.mul(float(1).sub(v))], [0, 1, float(1).sub(u).mul(v)], [1, 1, u.mul(v)]]) { const k = codeAt(a, cc).round(); w.addAssign(select(k.equal(1).or(k.equal(2)).or(k.equal(5)), ww, float(0))); } return w; })();
    If(stonyW.greaterThan(0.001), () => {
      const stones = noise2(p.x.div(1.7), p.y.div(1.7), 81).mul(0.6).add(noise2(p.x.div(5.5), p.y.div(5.5), 82).mul(0.4));
      c.assign(c.mul(mix(float(1), stones.mul(0.45).add(1), stonyW.mul(smoothstep(400, 40, camD)).mul(pixK))).mul(mix(float(1), mid.mul(0.2).add(0.95), stonyW)));
    });
    // forest on the valley sides low down (the core's turf below about 2,050 m, not too steep), dark, in clumps
    const grassW = Fn(() => { const w = float(0).toVar(); for (const [a, cc, ww] of [[0, 0, float(1).sub(u).mul(float(1).sub(v))], [1, 0, u.mul(float(1).sub(v))], [0, 1, float(1).sub(u).mul(v)], [1, 1, u.mul(v)]]) w.addAssign(select(codeAt(a, cc).round().equal(6), ww, float(0))); return w.mul(float(1).sub(step01(b))); })();
    If(grassW.greaterThan(0.001), () => {
      const clump = noise2(p.x.div(35), p.y.div(35), 415).mul(0.6).add(noise2(p.x.div(9), p.y.div(9), 416).mul(0.4));
      const fo = smoothstep(2080, 1980, h.add(clump.mul(60))).mul(smoothstep(0.95, 0.6, slope)).mul(smoothstep(-0.35, 0.05, clump));
      c.assign(mix(c, vec3(0.03, 0.048, 0.027).mul(clump.mul(0.3).add(1)), fo.mul(grassW)));
    });
    // a little of everything's own grain, near
    c.assign(c.mul(noise2(p.x.div(0.9), p.y.div(0.9), 77).mul(0.06).mul(smoothstep(120, 20, camD)).mul(pixK).add(1)));
    // the far ranges: their own surfaces, as an alpine range in summer reads from a summit: glaciers and
    // snowfields (today's ice from the far land's solve; permanent snow above a snowline lower on the shady north faces,
    // held in the couloirs and on the ledges of the steep faces, none on the steepest rock), grey rock banded by its beds,
    // scree fans under the cliffs, alpine meadows, and dark forest on the valley sides
    If(b.greaterThan(0.001), () => {
      const fi = farIceAt(p), nz = n.z, warm = noise2(p.x.div(900), p.y.div(900), 401);
      const line = U.snowline.add(nz.mul(300)).add(warm.mul(160)).add(noise2(p.x.div(160), p.y.div(160), 402).mul(60));
      const steepR = smoothstep(0.6, 1.0, slope);
      // (snow in the couloirs: streaks down the fall line on the steep ground near and above the line)
      const couloir = smoothstep(0.62, 0.8, noise2(p.x.mul(nz.abs().add(0.3)).div(45).add(p.y.mul(n.x.abs().add(0.3)).div(45)), h.div(240), 403).mul(0.5).add(0.5)).mul(smoothstep(line.sub(350), line, h));
      const snow = max(smoothstep(line.sub(50), line.add(80), h).mul(float(1).sub(steepR.mul(0.85))), couloir.mul(steepR).mul(0.85));
      const iceS = smoothstep(2, 12, fi);
      // (rock: grey, warmer patches, banded by its beds on the faces)
      // (patches of darker and paler rock down the faces, tens of metres: not stripes, which read as contour lines from afar)
      const patchR = noise2(p.x.div(60).add(h.div(90)), p.y.div(60).sub(h.div(140)), 404);
      const rockF = vec3(0.2, 0.2, 0.2).mul(mix(vec3(0.96, 0.98, 1.02), vec3(1.1, 1.02, 0.92), smoothstep(0.1, 0.7, warm))).mul(mix(float(0.8), float(1.1), patchR.mul(0.5).add(0.5)));
      const scree = vec3(0.3, 0.29, 0.27).mul(noise2(p.x.div(70), p.y.div(70), 405).mul(0.08).add(1));
      const meadow = mix(vec3(0.11, 0.13, 0.055), vec3(0.16, 0.15, 0.08), smoothstep(2100, 2500, h));
      const forest = vec3(0.03, 0.05, 0.028).mul(noise2(p.x.div(40), p.y.div(40), 406).mul(0.25).add(1));
      const ground = mix(mix(forest, meadow, smoothstep(1950, 2150, h.add(noise2(p.x.div(300), p.y.div(300), 407).mul(120)))), scree, smoothstep(2350, 2700, h)).toVar();
      ground.assign(mix(ground, scree, smoothstep(0.55, 0.85, slope)));
      ground.assign(mix(ground, rockF, smoothstep(0.75, 1.05, slope)));
      ground.assign(mix(ground, forest, smoothstep(2050, 1900, h).mul(smoothstep(0.9, 0.6, slope))));
      // (the glaciers: firn above their snowline, bare grey-blue ice below, dirt along them)
      const glacierC = mix(vec3(0.5, 0.56, 0.6).mul(noise2(p.x.div(25), p.y.div(220), 408).mul(0.1).add(0.95)), vec3(0.8, 0.83, 0.87), smoothstep(line.sub(250), line.sub(50), h));
      const snowC = vec3(0.82, 0.85, 0.89);
      const farC = mix(mix(ground, snowC, snow), glacierC, iceS.mul(float(1).sub(steepR.mul(0.6))));
      const farR = mix(mix(float(0.9), float(0.75), snow), float(0.6), iceS);
      c.assign(mix(c, farC, b)); rough.assign(mix(rough, farR, b));
    });
    // far off: the same colours, flatter
    return vec4(c, rough);
  });
  const step01 = x => smoothstep(0.5, 0.5001, x);
  const sc = surfaceColor();
  // Snow layer hook: the surface functions run here, in order: ({ kind, position, normal, color, roughness, code }) -> { color?, roughness?, normal? }
  // the bare ice's own relief near: the ablation surface's hummocks a few centimetres high, cryoconite holes (small
  // round pits where dark dust melts in), runnels down the fall line; faded where a pixel covers them
  const pixT = length(fwidth(positionWorld));
  const iceN = Fn(() => {
    const n = Nw.toVar(), p = vXZ, camD = length(positionWorld.sub(cameraPosition));
    const f = gridF(p), i0 = floor(f.x), k0 = floor(f.y), u = f.x.sub(i0), v = f.y.sub(k0);
    const gw = float(0).toVar();
    for (const [a, cc, ww] of [[0, 0, float(1).sub(u).mul(float(1).sub(v))], [1, 0, u.mul(float(1).sub(v))], [0, 1, float(1).sub(u).mul(v)], [1, 1, u.mul(v)]]) gw.addAssign(select(cBuf.element(idx(i0.add(a), k0.add(cc))).round().equal(3), ww, float(0)));
    const bare = gw.mul(float(1).sub(smoothstep(U.ela.sub(30), U.ela.add(10), vH))).mul(smoothstep(60, 6, camD)).mul(smoothstep(0.25, 0.04, pixT));
    If(bare.greaterThan(0.001), () => {
      // (the runnels run down the glacier: it flows north, -z; the local normal would swirl them into rings)
      const down = vec2(0.08, 1), side = vec2(-1, 0.08);
      const relief = q => {
        const hum = noise2(q.x.div(0.55), q.y.div(0.55), 421).mul(0.035).add(noise2(q.x.div(0.17), q.y.div(0.17), 422).mul(0.01));
        const pit = mx_worley_noise_float(q.div(0.3), 0.9), hole = smoothstep(0.12, 0.05, pit).mul(-0.04);
        const along = q.x.mul(down.x).add(q.y.mul(down.y)), across = q.x.mul(side.x).add(q.y.mul(side.y));
        const runnel = sin(across.div(1.4).mul(6.283).add(noise2(along.div(3), across.div(3), 423).mul(2.5))).mul(0.5).add(0.5).pow(6).mul(-0.035);
        return hum.add(hole).add(runnel);
      };
      const e = max(pixT, 0.01), h0 = relief(p), dx = relief(p.add(vec2(e, 0))).sub(h0).div(e), dz = relief(p.add(vec2(0, e))).sub(h0).div(e);
      n.assign(normalize(n.sub(vec3(dx, 0, dz).mul(bare))));
    });
    return n;
  })();
  let color = sc.rgb, roughness = sc.a, normal = iceN, emissive = null;
  for (const hook of app.hooks.surface) {
    const r = hook({ kind: 'terrain', position: positionWorld, normal, color, roughness, xz: vXZ, height: vH, mountain }) ?? {};
    color = r.color ?? color; roughness = r.roughness ?? roughness; normal = r.normal ?? normal; emissive = r.emissive ?? emissive;   // snow layer hook: emissive (glints)
  }
  if (emissive) mat.emissiveNode = emissive;   // snow layer hook
  // the glacier's crevasses and bergschrund: no ice drawn in their gaps (render/glacier.js draws their walls)
  // (and round them: near, the snow at a lip sags and darkens a little toward the gap; far off, where a gap is narrower
  // than a pixel, the ground within about a pixel of it darkens instead, so the crevasse field still reads as its pattern
  // of dark arcs from the air and does not shimmer)
  mat.colorNode = crevasseNode ? Fn(() => {
    const cd = crevasseNode(vXZ).toVar();
    If(cd.lessThan(0), () => { Discard(); });
    const camD = length(positionWorld.sub(cameraPosition)), px = camD.mul(0.0013);
    const farW = float(1).sub(smoothstep(0, px.mul(1.6), cd)).mul(smoothstep(60, 260, camD)).mul(smoothstep(100, 99.9, cd));
    const lipW = float(1).sub(smoothstep(0, 1.4, cd)).mul(smoothstep(250, 80, camD));
    const c = mix(color, color.mul(vec3(0.42, 0.55, 0.72)), lipW.mul(0.3)).toVar();
    c.assign(mix(c, vec3(0.04, 0.09, 0.15), farW.mul(0.8)));
    return vec4(c, 1);
  })() : vec4(color, 1);
  mat.roughnessNode = roughness;
  mat.normalNode = transformNormalToView(normal);
  mat.receivedShadowNode = Fn(([s]) => s.mul(litAt(positionWorld)));
  const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.castShadow = false; mesh.name = 'terrain';

  // ---- CPU: choosing the patches
  const S = (a, x, z, n0, ox0, oz0, d) => { const fx = Math.min(n0 - 1.001, Math.max(0, (x - ox0) / d)), fz = Math.min(n0 - 1.001, Math.max(0, (z - oz0) / d)), i = Math.floor(fx), k = Math.floor(fz), u = fx - i, v = fz - k, c = k * n0 + i; return (a[c] * (1 - u) + a[c + 1] * u) * (1 - v) + (a[c + n0] * (1 - u) + a[c + n0 + 1] * u) * v; };
  const heightAtCPU = (x, z) => (Math.max(Math.abs(x - cx), Math.abs(z - cz)) < half ? S(H, x, z, nx, ox, oz, dx) : S(mountain.farHeight, x, z, fnx, fox, foz, fdx));
  const bounds = createHeightBounds(H, nx, nz), farBounds = createHeightBounds(mountain.farHeight, fnx, fnz);
  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), box = new THREE.Box3();
  const ROOT = fnx * fdx, LEAF = 16;
  const visible = (x0, z0, x1, z1) => {
    const inside = x0 >= ox && z0 >= oz && x1 <= ox + nx * dx && z1 <= oz + nz * dx;
    const r = inside ? bounds.range(Math.floor((x0 - ox) / dx) - 2, Math.floor((z0 - oz) / dx) - 2, Math.ceil((x1 - ox) / dx) + 2, Math.ceil((z1 - oz) / dx) + 2)
      : farBounds.range(Math.floor((x0 - fox) / fdx) - 2, Math.floor((z0 - foz) / fdx) - 2, Math.ceil((x1 - fox) / fdx) + 2, Math.ceil((z1 - foz) / fdx) + 2);
    box.min.set(x0, r[0] - 40 - (x1 - x0) * 0.02, z0); box.max.set(x1, r[1] + 40, z1);
    return frustum.intersectsBox(box);
  };
  let cull = true;
  function update(camera) {
    const c = camera.position; U.camPos.value.copy(c);
    camera.updateMatrixWorld(); pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); frustum.setFromProjectionMatrix(pv);
    const nodes = selectNodes({ root: [fox - fdx / 2, foz - fdx / 2, ROOT], leaf: LEAF, K: U.lodK.value, camera: [c.x, c.y, c.z], heightAt: heightAtCPU, maxNodes: MAXN, visible: cull ? visible : null });
    nodeArr.set(nodes); nodeAttr.clearUpdateRanges(); nodeAttr.addUpdateRange(0, Math.max(4, nodes.length)); nodeAttr.needsUpdate = true; geo.instanceCount = nodes.length / 4;
    return nodes.length / 4;
  }
  renderer.compute(normalPass);
  return {
    mesh, U, update, heightAtCPU, litAt, heightNode: xz => heightAt(xz), baseHeightNode: baseHeight, beyond,
    updateShadows(sunDir) { U.sunDir.value.copy(sunDir); renderer.compute(shadowPass); },
    get nodes() { return geo.instanceCount; }, set cull(v) { cull = v; },
    buffers: { height: hBuf, codes: cBuf, ice: iBuf, normal: nBuf, shadow: sBuf },
  };
}
