// The snow bridges: baked by bake-snow.mjs (daedala's snowbridge op over glacier.json's crevasses): full slabs over
// the crevasses near the route (bridges.*: thin snow lit blue from below, broken edges at the holes, thinned to a budget),
// light ribbons over the rest (bridges-far.*: the sagging top only). Both sit on the snow: lifted by the snowpack's depth
// at their place.
import * as THREE from 'three/webgpu';
import { attribute, float, vec3, mix, smoothstep, exp, normalize, transformNormalToView, positionWorld, positionLocal } from 'three/tsl';
import { snowShading } from 'daedala/nodes/snow';
import { loadMeshPack } from './cornices.js';

export async function loadBridges(base = 'data/snow/') {
  const [near, far] = await Promise.all([loadMeshPack('bridges', base).catch(() => null), loadMeshPack('bridges-far', base).catch(() => null)]);
  return { near, far };
}

export function bridgeMesh(pack, { windDir, depthAt = null, name = 'snow-bridges', suncups = null, freshLine = null }) {
  const { L } = pack, geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(L.position, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(L.normal, 3));
  geo.setAttribute('thick', new THREE.BufferAttribute(L.thickness, 1));
  geo.setAttribute('hole', new THREE.BufferAttribute(L.hole ? Float32Array.from(L.hole, v => v / 255) : new Float32Array(L.thickness.length), 1));
  geo.setIndex(new THREE.BufferAttribute(Uint32Array.from(L.index), 1));
  geo.computeBoundingSphere();
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.8 });
  const th = attribute('thick', 'float'), hole = attribute('hole', 'float'), N = normalize(attribute('normal', 'vec3'));
  if (depthAt) m.positionNode = positionLocal.add(vec3(0, depthAt(positionLocal.xz), 0));
  // (in summer the bridges are old snow like the firn round them: suncups and their dust, on the top only)
  const cups = suncups ? suncups.mul(smoothstep(0.55, 0.85, N.y)).mul(freshLine ? smoothstep(freshLine.add(60), freshLine.sub(120), positionWorld.y) : float(1)) : float(0);
  const sh = snowShading({ position: positionWorld, normal: N, color: vec3(0.86, 0.88, 0.9), roughness: float(0.8), cover: float(1), depth: th, crust: float(0.15), slab: float(0.9), wind: windDir, suncups: cups, dirt: cups.mul(0.6) });
  // thin snow lets the light through, blue; broken edges at the holes are greyer
  const thin = exp(th.div(-0.35));
  m.colorNode = sh.color.mul(mix(vec3(1), vec3(0.8, 0.88, 1.0), thin.mul(0.5))).mul(mix(float(1), float(0.78), hole));
  m.roughnessNode = sh.roughness; m.normalNode = transformNormalToView(sh.normal);
  m.emissiveNode = sh.emissive.add(vec3(0.08, 0.22, 0.45).mul(thin).mul(smoothstep(0.2, -0.6, N.y)).mul(0.25));
  m.side = THREE.DoubleSide;
  const mesh = new THREE.Mesh(geo, m); mesh.name = name; mesh.castShadow = true; mesh.receiveShadow = true;
  return mesh;
}
