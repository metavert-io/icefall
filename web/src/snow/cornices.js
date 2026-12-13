// The cornices: baked by bake-snow.mjs (daedala's cornice op on the summit ridge's drifted snow) into
// data/snow/cornice.*; drawn here in the snow's own look, their strata showing on the broken face and the underside, the
// fracture crack dark and blue, and grown in the time-lapse (each point moves out from where it grew, at the time it
// formed). corniceMask(x, z) is 1 on a cornice and back to its fracture line (corniceAt).
import * as THREE from 'three/webgpu';
import { attribute, float, vec3, uniform, mix, smoothstep, clamp, fract, normalize, abs, transformNormalToView, positionWorld, mx_noise_float } from 'three/tsl';
import { snowShading } from 'daedala/nodes/snow';
import { layerOf } from '../world/mountain.js';

export async function loadMeshPack(name, base = 'data/snow/') {
  const r = await fetch(new URL(name + '.json', new URL(base, location.href)));
  if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return null;
  const json = await r.json();
  const bin = await (await fetch(new URL(name + '.bin', new URL(base, location.href)))).arrayBuffer();
  const L = Object.fromEntries(Object.entries(json.layers).map(([k, spec]) => [k, layerOf(bin, spec)]));
  return { json, L };
}
export const loadCornices = (base = 'data/snow/', name = 'cornice') => loadMeshPack(name, base);

export function createCornices(app, pack, { windDir, depthAt = null }) {
  const { json, L } = pack;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(L.position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(L.normal, 3));
  geo.setAttribute('root', new THREE.BufferAttribute(L.root, 3));
  // strata, crack and grow, packed as one normalised vec4 of bytes (one vertex buffer)
  const n = json.points, sk = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) { sk[i * 4] = L.strata?.[i] ?? 0; sk[i * 4 + 1] = L.crack?.[i] ?? 0; sk[i * 4 + 2] = L.grow?.[i] ?? 0; }
  geo.setAttribute('sk', new THREE.BufferAttribute(sk, 4, true));
  geo.setIndex(new THREE.BufferAttribute(Uint32Array.from(L.index), 1));
  geo.computeBoundingSphere();
  const det = json.cornice ?? json.detail?.cornice ?? {};
  const U = { growth: uniform(1), layers: uniform(det.layers ?? 14) };
  const sk4 = attribute('sk', 'vec4'), strata = sk4.x, crack = sk4.y, grow = sk4.z;
  const P = attribute('position', 'vec3'), root = attribute('root', 'vec3');
  // in the time-lapse: each point out from where it grew, once the cornice has grown to its time
  const appear = smoothstep(grow.sub(0.06), grow.add(0.02), U.growth);
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.75, metalness: 0 });
  // (lifted by the snowpack's depth at its root, so it sits on the snow the crest carries)
  mat.positionNode = mix(root, P, appear).add(depthAt ? vec3(0, depthAt(root.xz), 0) : vec3(0));
  const N = normalize(attribute('normal', 'vec3'));
  // the strata: bands by when the snow arrived, plain on the top (fresh snow over all of it), showing where the face is
  // steep, broken or overhanging; a little wavy, as wind-laid layers are
  const wav = mx_noise_float(positionWorld.mul(0.35)).mul(0.6);
  const band = fract(strata.mul(U.layers).add(wav));
  const steep = smoothstep(0.75, 0.2, N.y);
  const layerShade = mix(float(1), mix(float(0.76), float(1.05), smoothstep(0.35, 0.65, band)), steep);
  const under = smoothstep(-0.1, -0.6, N.y);
  const base = snowShading({ position: positionWorld, normal: N, color: vec3(0.86, 0.88, 0.9), roughness: float(0.75), cover: float(1), depth: float(2), crust: float(0.35), slab: float(0.8), wind: windDir });
  // the crack's walls: deep blue shade, dark from a few metres off (the fracture line reads as a dark line along the crest);
  // the underside and the broken face of the lip, lit only through the snow and by the snow below: blue
  const tint = mix(vec3(1), vec3(0.62, 0.76, 0.98), under.mul(0.8)).mul(mix(vec3(1), vec3(0.18, 0.3, 0.46), clamp(crack.mul(1.6), 0, 1)));
  mat.colorNode = base.color.mul(layerShade).mul(tint);
  mat.roughnessNode = base.roughness;
  mat.normalNode = transformNormalToView(base.normal);
  mat.emissiveNode = base.emissive.add(vec3(0.03, 0.07, 0.14).mul(crack).mul(0.02));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'cornices'; mesh.castShadow = true; mesh.receiveShadow = true;
  if (app.terrain?.litAt) mat.receivedShadowNode = s => s.mul(app.terrain.litAt(positionWorld));
  // the mask: 1 from the fracture line (crackBack overhangs back from the lip's edge) to the edge, near each section
  const st = (det.crests ?? []).flatMap(c => c.stations);
  const back = 1.7;
  const mask = (x, z) => {
    for (const s of st) {
      const dx = x - s.at[0], dz = z - s.at[2], along = dx * s.lee[0] + dz * s.lee[1], side = Math.abs(-dx * s.lee[1] + dz * s.lee[0]);
      if (side < 2 && along < s.overhang && along > s.overhang * (1 - back)) return 1;
    }
    return 0;
  };
  void abs;
  return { mesh, U, mask, triangles: json.triangles, stations: st };
}
