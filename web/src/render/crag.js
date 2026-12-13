// The crag: the craggy rock and its ice along the route up the headwall, baked by Daedala's crag op (crag.json +
// .bin, bake.mjs): blocks cut by the beds and the joints, cracks between them, roofs over fallen-out blocks, water ice in the
// flows down the gullies and corners, icicles under the roofs. Two levels of detail sorted along the route: the fine level
// (0.25 m) within 14 m of the line, drawn only along the stretch of the route near the camera; the coarse level (0.6 m)
// everywhere else to 54 m (its inner part, under the fine one, drawn outside that stretch). The faces pack leaves out what
// the crag covers.
// The rock: gneiss, each block a little its own (paler fresh breaks where one has fallen, warmer weathered ones), grain and
// crystals near, cracks and niches dark, the wet rock darker and glossy with verglas (a thin glassy film) below seeps and
// round the ice; map lichen and black lichen on dry faces, rust down from some beds. The ice: thin ice glassy over the rock it
// shows through, thicker ice blue-grey and translucent, the thickest white-blue and bubbly with frozen drips down it.
// Snow layer hook: app.hooks.surface with kind 'face' (snow on the ledges, rime facing the wind).
//   createCrag(app, mountain, base) -> Promise<{ group, update(camera), triangles, stats } | null>
import * as THREE from 'three/webgpu';
import { Fn, If, float, vec3, vec4, attribute, varying, positionWorld, positionGeometry, normalWorld, mix, smoothstep, max, min, abs, clamp, cameraPosition, length, transformNormalToView, fwidth, normalize, dot, pow, sin, mx_noise_float } from 'three/tsl';
import { noise2, fbm2 } from './noise.js';
import { layerOf } from '../world/mountain.js';

// a bump in 3D without uvs: the gradient of a 3D noise field (by differences) tipped into the normal, faded where a pixel
// covers its scale
const bump3 = (p, n, f, e, amp) => {
  // (forward differences: four evaluations, not six)
  const f0 = f(p), dx = f(p.add(vec3(e, 0, 0))).sub(f0), dy = f(p.add(vec3(0, e, 0))).sub(f0), dz = f(p.add(vec3(0, 0, e))).sub(f0);
  const g = vec3(dx, dy, dz).div(e);
  return normalize(n.sub(g.sub(n.mul(dot(g, n))).mul(amp)));
};

// (?cragpo= the coarse level's polygon offset, to try)
const PO = +(new URLSearchParams(globalThis.location?.search ?? '').get('cragpo') ?? 2);

export async function createCrag(app, mountain, base = 'data/mountain/') {
  const url = new URL(base, location.href);
  const r = await fetch(new URL('crag.json', url)); if (!r.ok || (r.headers.get('content-type') ?? '').includes('text/html')) return null;
  const [j, bin] = [await r.json(), await fetch(new URL('crag.bin', url)).then(q => q.arrayBuffer())];
  // (version 2: positions u16 over the box, normals signed bytes; the shader expands them)
  const q = j.version >= 2, B = j.box;
  // (three wants a position attribute of its own; the shader takes cragP)
  const posDummy = q ? new THREE.BufferAttribute(new Float32Array(3 * (j.points ?? 1)), 3) : null;
  const pos = new THREE.BufferAttribute(layerOf(bin, j.position), q ? 4 : 3, q), nrm = new THREE.BufferAttribute(layerOf(bin, j.normal), q ? 4 : 3, q);
  const a1 = new THREE.BufferAttribute(layerOf(bin, j.a1), 4, true), a2 = new THREE.BufferAttribute(layerOf(bin, j.a2), 4, true);
  const index = new THREE.BufferAttribute(layerOf(bin, j.index), 1);
  const geoOf = () => { const g = new THREE.BufferGeometry(); if (q) { g.setAttribute('cragP', pos); g.setAttribute('cragN', nrm); g.setAttribute('position', posDummy); } else { g.setAttribute('position', pos); g.setAttribute('normal', nrm); } g.setAttribute('a1', a1); g.setAttribute('a2', a2); g.setIndex(index); return g; };
  const A1 = varying(attribute('a1', 'vec4')), A2 = varying(attribute('a2', 'vec4'));
  const iceT = A1.x.mul(0.5), wet = A1.y, crack = A1.z, recess = A1.w.mul(1.5), proud = A2.x.mul(1.5), blockId = A2.y, edge = A2.z, gone = A2.w;
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  if (q) {
    mat.positionNode = vec3(B[0][0], B[0][1], B[0][2]).add(attribute('cragP', 'vec4').xyz.mul(vec3(B[1][0] - B[0][0], B[1][1] - B[0][1], B[1][2] - B[0][2])));
  }
  const nGeo = q ? normalize(attribute('cragN', 'vec4').xyz) : null;
  const p = positionWorld, camD = length(p.sub(cameraPosition)), pix = length(fwidth(positionWorld)).toVar();
  const nearK = smoothstep(14, 4, camD), midK = smoothstep(70, 20, camD);
  // ---- the normal: the mesh's, plus the rock's crystalline roughness near (centimetres) and its hackly fracture (decimetres),
  // and on the ice, frozen drips down it
  const baseN = q ? normalize(varying(nGeo, 'vCragN')) : normalWorld;
  const Nw = Fn(() => {
    const n = baseN.toVar();
    If(midK.greaterThan(0.001), () => {
      // (true 3D gradient noise: hackly fracture a few decimetres across, and crystals near)
      // (gentle undulations a metre across and small hackly steps: a broken face is planar overall, rough in detail)
      const rockF = q => mx_noise_float(q.mul(1.1)).mul(0.7).add(abs(mx_noise_float(q.mul(4.3).add(3.1))).mul(-0.3));
      const kR = smoothstep(0.4, 0.05, pix).mul(midK).mul(float(1).sub(smoothstep(0.02, 0.1, iceT)));
      n.assign(bump3(p, n, rockF, 0.05, kR.mul(0.025)));
      const fineF = q => mx_noise_float(q.mul(26));
      const kF = smoothstep(0.06, 0.012, pix).mul(nearK).mul(float(1).sub(smoothstep(0.02, 0.1, iceT)));
      n.assign(bump3(p, n, fineF, 0.01, kF.mul(0.0025)));
      // (the ice: smooth, with frozen drips and ripples down it)
      const iceF = q => mx_noise_float(vec3(q.x.mul(2.2), q.y.mul(0.5), q.z.mul(2.2))).mul(0.6).add(mx_noise_float(q.mul(1.2).add(7.7)).mul(0.4));
      const kI = smoothstep(0.02, 0.12, iceT).mul(midK).mul(smoothstep(0.3, 0.05, pix));
      n.assign(bump3(p, n, iceF, 0.06, kI.mul(0.06)));
    });
    return n;
  })();
  // ---- the colour and roughness
  const shade = Fn(() => {
    const n = Nw;
    // the gneiss: grey with a faint warmth, each block a little its own; banded faintly along its foliation
    const big = fbm2(p.x.div(31).add(p.y.div(47)), p.z.div(31), 311, 3);
    const tint = mix(vec3(0.92, 0.95, 1.0), vec3(1.16, 1.03, 0.88), smoothstep(-0.2, 0.5, big.add(blockId.sub(0.5).mul(0.5))));
    const fol = mx_noise_float(vec3(p.x.mul(0.9), p.y.mul(2.8), p.z.mul(0.9))).mul(0.5).add(0.5);
    // (darker than a plain grey, each block its own shade: the joints read as a mosaic of slightly different rocks)
    const rock = vec3(0.17, 0.165, 0.158).mul(tint).mul(mix(float(0.72), float(1.22), blockId)).mul(mix(float(0.9), float(1.08), fol)).toVar();
    // fresh breaks (where a block has fallen, and a few faces): paler, cleaner, a little pink-grey
    const fresh = max(gone.mul(0.9), smoothstep(0.9, 0.97, blockId)).mul(min(smoothstep(-0.2, 0.2, n.y).add(0.4), 1));
    rock.assign(mix(rock, vec3(0.38, 0.35, 0.33), fresh.mul(0.75)));
    // grain: feldspar and quartz specks, dark mica, near
    // (the detail near only: grain, lichens, rust; far off the block tints carry it)
    const dry = float(1).sub(smoothstep(0.1, 0.5, wet));
    If(camD.lessThan(60), () => {
      const g1 = mx_noise_float(p.mul(9)), g2 = mx_noise_float(p.mul(31).add(5.3));
      // (crystals: pale feldspar and quartz and dark mica in a fine speckle, near; mottling a decimetre or two across)
      const g3 = mx_noise_float(p.mul(70).add(9.7));
      rock.assign(rock.mul(float(1).add(g1.mul(0.16).add(g2.mul(0.1)).mul(smoothstep(0.12, 0.02, pix)))));
      rock.assign(mix(rock, vec3(0.04, 0.04, 0.04), smoothstep(0.35, 0.6, g3).mul(0.45).mul(smoothstep(0.02, 0.005, pix))));
      rock.assign(mix(rock, vec3(0.42, 0.41, 0.39), smoothstep(0.4, 0.65, g3.negate()).mul(0.35).mul(smoothstep(0.02, 0.005, pix))));
      // weathered tops warmer, the lichens on dry faces that see the sky: yellow-green map lichen in rounded patches, black lichen
      const lich = smoothstep(0.5, 0.66, mx_noise_float(p.mul(1.3).add(9.1)).mul(0.5).add(0.5).add(mx_noise_float(p.mul(4.1)).mul(0.12))).mul(smoothstep(0.0, 0.6, n.y)).mul(dry).mul(float(1).sub(fresh)).mul(smoothstep(3650, 3200, p.y));
      rock.assign(mix(rock, mix(vec3(0.34, 0.36, 0.17), vec3(0.24, 0.26, 0.12), g1.mul(0.5).add(0.5)), lich.mul(0.4)));
      const blackL = smoothstep(0.55, 0.75, mx_noise_float(vec3(p.x.mul(0.8), p.y.mul(0.1), p.z.mul(0.8))).mul(0.5).add(0.5)).mul(smoothstep(0.5, 0.0, n.y)).mul(dry);
      rock.assign(mix(rock, vec3(0.04, 0.04, 0.038), blackL.mul(0.45)));
      // rust down from some beds
      const rust = smoothstep(0.66, 0.86, mx_noise_float(vec3(p.x.mul(0.7), p.y.mul(0.07), p.z.mul(0.7)).add(2.2)).mul(0.5).add(0.5)).mul(smoothstep(0.4, 0.7, mx_noise_float(p.mul(0.06)).mul(0.5).add(0.5)));
      rock.assign(mix(rock, rock.mul(vec3(1.35, 0.95, 0.65)), rust.mul(0.6)));
    });
    // cracks and niches: dark (little sky gets in); proud faces catch more
    const cav = float(1).sub(smoothstep(0.05, 0.9, recess.mul(crack.mul(0.6).add(0.4))).mul(0.7)).mul(mix(float(1), float(0.55), crack.mul(smoothstep(0.1, 0.5, recess))));
    rock.assign(rock.mul(cav).mul(float(1).add(proud.mul(0.12))));
    // the wet rock: darker; verglas over it where it is steep (a glassy film, ice-cold all summer on a north face)
    const verg = wet.mul(smoothstep(0.85, 0.45, n.y)).mul(float(1).sub(smoothstep(0.005, 0.03, iceT)));
    rock.assign(rock.mul(mix(float(1), float(0.55), wet.mul(0.8))));
    rock.assign(mix(rock, rock.mul(vec3(0.75, 0.86, 1.0)), verg.mul(0.7)));
    const rockRough = mix(mix(float(0.86), float(0.42), wet), float(0.07), verg);
    // the ice: thin ice glassy over the rock it shows; thicker, blue-grey and translucent; the thickest white-blue, bubbly,
    // with frozen drip streaks down it
    const thin = smoothstep(0.004, 0.05, iceT), thick = smoothstep(0.06, 0.3, iceT);
    // (water ice: glassy and grey-blue where it is thin over dark rock, blue-white and milky where thick, bubbles in streaks
    // down the flow, darker where meltwater refroze clear)
    const bubbles = smoothstep(0.55, 0.75, mx_noise_float(p.mul(9).add(1.7)).mul(0.5).add(0.5)).mul(smoothstep(0.08, 0.02, pix));
    const streaks = smoothstep(0.3, 0.8, mx_noise_float(vec3(p.x.mul(2.4), p.y.mul(0.22), p.z.mul(2.4))).mul(0.5).add(0.5));
    const clear = smoothstep(0.55, 0.8, mx_noise_float(vec3(p.x.mul(0.8), p.y.mul(0.3), p.z.mul(0.8)).add(4.4)).mul(0.5).add(0.5));
    const iceDeep = mix(vec3(0.24, 0.38, 0.48), vec3(0.48, 0.62, 0.72), streaks.mul(0.7)).add(vec3(0.18, 0.2, 0.2).mul(bubbles)).mul(mix(float(1), float(0.7), clear));
    const iceC = mix(mix(rock.mul(vec3(0.55, 0.68, 0.82)), iceDeep, smoothstep(0.03, 0.14, iceT)), vec3(0.6, 0.72, 0.82).mul(mix(float(0.85), float(1.08), streaks)).mul(mix(float(1), float(0.78), clear)), thick.mul(0.6));
    const c = mix(rock, iceC, thin);
    const rough = mix(rockRough, mix(float(0.06), float(0.16), thick.mul(bubbles.add(0.3))), thin);
    return vec4(c, rough);
  })();
  let col = shade.rgb, rough = shade.a, N = Nw;
  const ledge = smoothstep(0.6, 0.85, Nw.y).mul(float(1).sub(smoothstep(0.02, 0.1, iceT)));
  for (const hook of app.hooks.surface) { const q = hook({ kind: 'face', position: positionWorld, normal: N, color: col, roughness: rough, mountain, ledge, overhang: smoothstep(-0.05, -0.45, Nw.y) }) ?? {}; col = q.color ?? col; rough = q.roughness ?? rough; N = q.normal ?? N; }
  mat.colorNode = vec4(col, 1); mat.roughnessNode = rough; mat.normalNode = transformNormalToView(N);
  // (a little blue light through thick ice in the shade)
  mat.emissiveNode = vec3(0.01, 0.03, 0.05).mul(smoothstep(0.08, 0.35, iceT)).mul(0.4);
  if (app.terrain?.litAt) mat.receivedShadowNode = Fn(([s]) => s.mul(app.terrain.litAt(positionWorld)));
  // ---- the parts
  const G = j.groups, group = new THREE.Group(); group.name = 'crag';
  // (the coarse level drawn pushed back a little: where it overlaps the fine one's edge, the fine one is in front)
  const matCoarse = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  for (const k of ['positionNode', 'colorNode', 'roughnessNode', 'normalNode', 'emissiveNode', 'receivedShadowNode']) matCoarse[k] = mat[k];
  matCoarse.polygonOffset = true; matCoarse.polygonOffsetFactor = PO; matCoarse.polygonOffsetUnits = PO;
  const part = (name, cast, m0 = mat) => { const g = geoOf(); g.boundingSphere = null; const m = new THREE.Mesh(g, m0); m.name = name; m.castShadow = cast; m.receiveShadow = true; m.frustumCulled = false; group.add(m); return m; };
  const fine = part('crag-fine', true), innerA = part('crag-inner', false, matCoarse), innerB = part('crag-inner', false, matCoarse), outer = part('crag-outer', false, matCoarse);
  outer.geometry.setDrawRange(G.outer.start, G.outer.count);
  // (where along the route the camera is: the nearest point of the path)
  const path = j.path, cum = [0]; for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1], path[i][2] - path[i - 1][2]));
  const along = c => { let best = Infinity, bs = 0; for (let i = 0; i + 1 < path.length; i++) { const A = path[i], B = path[i + 1], ex = B[0] - A[0], ey = B[1] - A[1], ez = B[2] - A[2], l2 = ex * ex + ey * ey + ez * ez || 1, t = Math.max(0, Math.min(1, ((c.x - A[0]) * ex + (c.y - A[1]) * ey + (c.z - A[2]) * ez) / l2)), d = Math.hypot(c.x - A[0] - ex * t, c.y - A[1] - ey * t, c.z - A[2] - ez * t); if (d < best) { best = d; bs = cum[i] + (cum[i + 1] - cum[i]) * t; } } return [bs, best]; };
  const markAt = (g, s) => { const k = Math.max(0, Math.min(g.marks.length - 1, Math.floor(s / g.every))); return g.marks[k]; };
  const FINE = 75, last = { s0: NaN, s1: NaN };
  let fineOn = true;
  function update(camera) {
    const [s, d] = along(camera.position), half = fineOn && d < FINE ? Math.sqrt(FINE * FINE - d * d) : 0;
    const s0 = half > 0 ? Math.max(0, s - half) : 0, s1 = half > 0 ? s + half : 0;
    if (Math.abs(s0 - last.s0) < 1 && Math.abs(s1 - last.s1) < 1) return;
    last.s0 = s0; last.s1 = s1;
    // (the coarse inner part overlaps the fine stretch by 2 m at each end, pushed back behind it)
    const f0 = markAt(G.fine, s0), f1 = half > 0 ? markAt(G.fine, s1 + G.fine.every) : f0, i0 = markAt(G.inner, half > 0 ? s0 + 2 : s0), i1 = half > 0 ? markAt(G.inner, s1 - 2) : i0;
    fine.geometry.setDrawRange(G.fine.start + f0, f1 - f0);
    innerA.geometry.setDrawRange(G.inner.start, i0);
    innerB.geometry.setDrawRange(G.inner.start + i1, G.inner.count - i1);
  }
  // ---- the icicles
  let icicles = null;
  if (j.icicles?.position) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(layerOf(bin, j.icicles.position), 3)); g.setAttribute('normal', new THREE.BufferAttribute(layerOf(bin, j.icicles.normal), 3));
    g.setAttribute('along', new THREE.BufferAttribute(layerOf(bin, j.icicles.along), 1)); g.setIndex(new THREE.BufferAttribute(layerOf(bin, j.icicles.index), 1)); g.computeBoundingSphere();
    const im = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.08 });
    const al = attribute('along', 'float');
    // (glassy, white where it is thick at the root, clearer toward the tip, ribbed)
    im.colorNode = mix(vec3(0.78, 0.86, 0.93), vec3(0.42, 0.58, 0.7), smoothstep(0.2, 1, al)).mul(float(0.92).add(noise2(positionWorld.x.mul(40), positionWorld.y.mul(60), 321).mul(0.08)));
    im.emissiveNode = vec3(0.02, 0.05, 0.08).mul(0.5);
    if (app.terrain?.litAt) im.receivedShadowNode = Fn(([s]) => s.mul(app.terrain.litAt(positionWorld)));
    icicles = new THREE.Mesh(g, im); icicles.name = 'crag-icicles'; icicles.castShadow = true; icicles.receiveShadow = true;
    group.add(icicles);
  }
  void abs; void clamp; void min; void pow;
  return {
    group, update, icicles, json: j, triangles: j.triangles,
    set fine(v) { fineOn = v; last.s0 = NaN; },
  };
}
