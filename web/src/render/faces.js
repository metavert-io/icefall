// The steep rock faces: the headwall above the bergschrund and the icefall's side walls, as meshes from the
// rockface op (faces.bin: triangles with position, normal, ledge, overhang, crack, bed, steep). Gneiss: grey, faintly
// streaked by its foliation, warmer where it has weathered, rust streaks down from ledges and seams; map lichen and small
// orange patches on the tops of ledges that face the sky, black lichen down the steep rock; dark wet streaks down from the
// ledges; water ice in the cracks and gullies where melt runs and freezes (white-blue smears) and
// verglas over the shaded slabs: a thin glassy film that darkens the rock and catches the light.
// Snow layer hook: app.hooks.surface with kind 'face' (snow on ledges, rime on the windward side).
//   createFaces(app, mountain, base) -> Promise<{ mesh, triangles } | null>
import * as THREE from 'three/webgpu';
import { Fn, If, float, vec3, vec4, attribute, varying, positionWorld, normalWorld, mix, smoothstep, max, sin, abs, cameraPosition, length, transformNormalToView, fwidth, normalize, dot } from 'three/tsl';
import { noise2, fbm2, noise3 } from './noise.js';
import { layerOf } from '../world/mountain.js';

export async function createFaces(app, mountain, base = 'data/mountain/') {
  const url = new URL(base, location.href);
  const r = await fetch(new URL('faces.json', url)); if (!r.ok || (r.headers.get('content-type') ?? '').includes('text/html')) return null;
  const [j, bin] = [await r.json(), await fetch(new URL('faces.bin', url)).then(q => q.arrayBuffer())];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(layerOf(bin, j.position), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(layerOf(bin, j.normal), 3));
  for (const k of ['ledge', 'overhang', 'crack', 'steep']) geo.setAttribute(k, new THREE.BufferAttribute(layerOf(bin, j[k]), 1));
  geo.setIndex(new THREE.BufferAttribute(layerOf(bin, j.index), 1));
  geo.computeBoundingSphere();
  const ledge = varying(attribute('ledge', 'float')), over = varying(attribute('overhang', 'float')), crack = varying(attribute('crack', 'float')), steep = varying(attribute('steep', 'float'));
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const shade = Fn(() => {
    const p = positionWorld, n = normalWorld, camD = length(p.sub(cameraPosition));
    // the gneiss: faintly streaked by its foliation (warped, broken, not a ruled stripe), patchy, warmer where it has weathered
    const fol = sin(p.y.mul(0.37).add(p.x.mul(0.21)).add(p.z.mul(0.09)).add(fbm2(p.x.div(14), p.z.div(14).add(p.y.div(20)), 201, 3).mul(7))).mul(0.5).add(0.5).mul(smoothstep(-0.1, 0.5, noise2(p.x.div(60).add(p.y.div(80)), p.z.div(60), 209)));
    const big = fbm2(p.x.div(90).add(p.y.div(140)), p.z.div(90), 202, 3), grain = noise2(p.x.div(0.7).add(p.y.div(0.9)), p.z.div(0.7), 203).mul(smoothstep(60, 10, camD));
    const rock = mix(vec3(0.22, 0.215, 0.205), vec3(0.3, 0.29, 0.275), fol.mul(0.6).add(noise2(p.x.div(6).add(p.y.div(5)), p.z.div(6), 210).mul(0.2).add(0.2))).mul(mix(vec3(0.95, 0.98, 1.02), vec3(1.25, 1.05, 0.85), smoothstep(-0.1, 0.5, big))).mul(grain.mul(0.08).add(1)).toVar();
    // iron: warm brown patches, and rust streaks running down from the ledges and seams
    const ironP = smoothstep(0.3, 0.75, fbm2(p.x.div(35).add(p.y.div(50)), p.z.div(35), 211, 3).mul(0.5).add(0.5));
    const rust = smoothstep(0.6, 0.85, noise2(p.x.div(1.8).add(p.z.div(1.8)), p.y.div(22), 212).mul(0.5).add(0.5)).mul(steep).mul(smoothstep(0.35, 0.7, noise2(p.x.div(25), p.z.div(25).add(p.y.div(30)), 213).mul(0.5).add(0.5)));
    rock.assign(mix(rock, rock.mul(vec3(1.3, 1.0, 0.72)), ironP.mul(0.4)));
    rock.assign(mix(rock, vec3(0.34, 0.18, 0.09), rust.mul(0.45)));
    // lichens: yellow-green map lichen and small orange patches on the ledges' tops that face the sky, black lichen in
    // streaks down the steep rock where water runs
    const lich = smoothstep(0.45, 0.75, fbm2(p.x.div(1.6).add(p.y.div(2)), p.z.div(1.6), 204, 3).mul(0.5).add(0.5)).mul(smoothstep(0.3, 0.8, n.y)).mul(0.7);
    const orange = smoothstep(0.8, 0.93, noise2(p.x.div(0.9).add(p.y.div(1.1)), p.z.div(0.9), 214).mul(0.5).add(0.5)).mul(smoothstep(0.5, 0.85, n.y));
    const blackL = smoothstep(0.58, 0.82, noise2(p.x.div(1.3).add(p.z.div(1.3)), p.y.div(10), 215).mul(0.5).add(0.5)).mul(steep).mul(float(1).sub(ledge));
    rock.assign(mix(rock, vec3(0.4, 0.42, 0.18), lich.mul(0.55)));
    rock.assign(mix(rock, vec3(0.6, 0.29, 0.06), orange.mul(0.7)));
    rock.assign(mix(rock, vec3(0.035, 0.035, 0.03), blackL.mul(0.5)));
    // wet streaks: down from the ledges, dark
    const streak = smoothstep(0.6, 0.85, noise2(p.x.div(2.5).add(p.z.div(2.5)), p.y.div(40), 205).mul(0.5).add(0.5)).mul(steep).mul(float(1).sub(ledge));
    rock.assign(rock.mul(float(1).sub(streak.mul(0.55))));
    // ice: smears in the cracks and gullies (white-blue), verglas on steep shaded slabs (a thin film: darker, glassy)
    // (ice only in some of the cracks, in patches down them: where melt runs and freezes)
    const smear = smoothstep(0.5, 0.85, crack.add(noise2(p.x.div(6), p.y.div(9), 206).mul(0.25))).mul(float(1).sub(over)).mul(smoothstep(0.55, 0.75, fbm2(p.x.div(22).add(p.z.div(22)), p.y.div(30), 208, 2).mul(0.5).add(0.5)));
    const verglas = smoothstep(0.55, 0.85, fbm2(p.x.div(14).add(p.y.div(25)), p.z.div(14), 207, 3).mul(0.5).add(0.5)).mul(steep).mul(float(1).sub(smear));
    const c = mix(rock, vec3(0.62, 0.74, 0.82), smear.mul(0.85)).toVar();
    c.assign(mix(c, c.mul(vec3(0.62, 0.7, 0.8)), verglas.mul(0.8)));
    const rough = mix(mix(float(0.85), float(0.08), verglas), float(0.3), smear);
    return vec4(c, rough);
  })();
  // the rock's own relief near the camera (the mesh's cells are a metre and a half): creases along the foliation and the
  // joints, flakes, and grain, so it reads as broken rock and not as a smooth cast
  // (each scale only where a pixel is well under it: the grain within 12 m, the creases within 60, the flakes within 140)
  const camDf = length(positionWorld.sub(cameraPosition)), kG = smoothstep(14, 5, camDf), kC = smoothstep(70, 20, camDf), kF = smoothstep(150, 50, camDf);
  // (a bump in 3D, from noise in world space: the wall's own horizontal coordinate came from the per-pixel normal,
  // which turns from triangle to triangle on a 1.5 m mesh, and drew the noise as chevrons across them)
  const rockH = q => abs(noise3(q.div(3.1), 218)).mul(-0.5).mul(kF).add(abs(noise3(q.div(1.5), 216)).mul(-0.4).mul(kC)).add(noise3(q.div(0.5), 217).mul(0.12).mul(kG));
  const pixF = length(fwidth(positionWorld)).toVar();
  const Nb = Fn(() => {
    const n = normalWorld.toVar();
    If(kF.greaterThan(0.001), () => {
      const p = positionWorld, e = 0.1, k = smoothstep(0.55, 0.13, pixF).mul(kF).mul(0.4);
      const g = vec3(rockH(p.add(vec3(e, 0, 0))).sub(rockH(p.sub(vec3(e, 0, 0)))), rockH(p.add(vec3(0, e, 0))).sub(rockH(p.sub(vec3(0, e, 0)))), rockH(p.add(vec3(0, 0, e))).sub(rockH(p.sub(vec3(0, 0, e))))).div(2 * e);
      n.assign(normalize(n.sub(g.sub(n.mul(dot(g, n))).mul(k))));
    });
    return n;
  })();
  let col = shade.rgb, rough = shade.a, N = Nb;
  for (const hook of app.hooks.surface) { const q = hook({ kind: 'face', position: positionWorld, normal: N, color: col, roughness: rough, mountain, ledge, overhang: over }) ?? {}; col = q.color ?? col; rough = q.roughness ?? rough; N = q.normal ?? N; }
  mat.colorNode = vec4(col, 1); mat.roughnessNode = rough; mat.normalNode = transformNormalToView(N);
  if (app.terrain?.litAt) mat.receivedShadowNode = Fn(([s]) => s.mul(app.terrain.litAt(positionWorld)));
  const mesh = new THREE.Mesh(geo, mat); mesh.name = 'faces'; mesh.castShadow = true; mesh.receiveShadow = true;
  void abs; void max;
  // (near the crag the page draws only the face it does not cover (the index's first `near` triangles); far off all of it)
  const near = j.near ?? j.triangles;
  return { mesh, triangles: j.triangles, near, setCrag(on) { mesh.geometry.setDrawRange(0, on ? near * 3 : Infinity); } };
}
