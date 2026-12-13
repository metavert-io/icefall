// The icefall's seracs: the blocks the seracs op built (seracs.bin: unindexed triangles, flat normals on the blocks,
// smooth ones on their snow caps; per vertex fresh 0..1, up 0..1 from the floor, piece, snow 1 on a cap).
//   - Snow caps: white, rounded, a little blue where they turn from the sun.
//   - Old surfaces that have stood in the sun: white, granular, grey with dust low down.
//   - Crevasse walls (fresh between): weathered blue-white ice with the year layers as faint darker lines.
//   - Fresh fractures: glassy, deeper blue.
//   - Everything darker and bluer low in the gaps, where little light gets in.
// Snow layer hook: app.hooks.surface with kind 'serac' (snow on the tops, spindrift).
//   createSeracs(app, mountain, base) -> Promise<{ mesh, triangles }>
import * as THREE from 'three/webgpu';
import { Fn, If, float, vec3, vec4, attribute, varying, positionWorld, normalWorld, cameraPosition, length, mix, smoothstep, max, sin, transformNormalToView , fwidth } from 'three/tsl';
import { noise2, wallBump } from './noise.js';
import { layerOf } from '../world/mountain.js';

export async function createSeracs(app, mountain, base = 'data/mountain/') {
  const url = new URL(base, location.href);
  const [j, bin] = await Promise.all([fetch(new URL('seracs.json', url)).then(r => r.json()), fetch(new URL('seracs.bin', url)).then(r => r.arrayBuffer())]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(layerOf(bin, j.position), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(layerOf(bin, j.normal), 3));
  geo.setAttribute('fresh', new THREE.BufferAttribute(layerOf(bin, j.fresh), 1));
  geo.setAttribute('up', new THREE.BufferAttribute(layerOf(bin, j.up), 1));
  geo.setAttribute('snow', new THREE.BufferAttribute(j.snow ? layerOf(bin, j.snow) : new Float32Array(j.triangles * 3), 1));
  geo.computeBoundingSphere();
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const fresh = varying(attribute('fresh', 'float')), up = varying(attribute('up', 'float')), snow = varying(attribute('snow', 'float'));
  const color = Fn(() => {
    const p = positionWorld, n = noise2(p.x.div(2.2).add(p.y.div(3)), p.z.div(2.2), 101).mul(0.5).add(0.5), n2 = noise2(p.x.div(9), p.z.div(9).add(p.y.div(7)), 104).mul(0.5).add(0.5);
    // old surfaces: white, granular, dustier low down
    const old = mix(vec3(0.68, 0.72, 0.76), vec3(0.8, 0.83, 0.86), n).mul(mix(float(0.78), float(1), smoothstep(0.1, 0.5, up)));
    // crevasse walls: weathered blue-white; fresh fractures: glassy blue, paler where the light comes through near the top
    const wall = mix(vec3(0.6, 0.67, 0.73), vec3(0.74, 0.79, 0.83), n2.mul(0.6).add(n.mul(0.4)));
    const cut = mix(vec3(0.12, 0.34, 0.5), vec3(0.36, 0.6, 0.72), smoothstep(0.1, 0.9, up).mul(0.7).add(n.mul(0.3)));
    const ice = mix(old, mix(wall, cut, smoothstep(0.88, 1, fresh)), smoothstep(0.2, 0.45, fresh)).toVar();
    // the year layers: thin darker lines, wavy, on the walls
    // (faint, broken: they come and go along the wall)
    const layer = smoothstep(0.9, 0.99, sin(p.y.mul(0.9).add(noise2(p.x.div(11), p.z.div(11), 105).mul(5))).mul(0.5).add(0.5)).mul(smoothstep(0.55, 0.8, noise2(p.x.div(6).add(p.z.div(6)), p.y.div(4), 106).mul(0.5).add(0.5)));
    ice.mulAssign(float(1).sub(layer.mul(0.12).mul(smoothstep(0.2, 0.5, fresh))));
    // low in the gaps: darker, bluer
    ice.assign(mix(ice.mul(vec3(0.35, 0.5, 0.68)), ice, smoothstep(0.0, 0.45, up)));
    const snowC = mix(vec3(0.84, 0.87, 0.91), vec3(0.9, 0.92, 0.95), n);
    return mix(ice, snowC, snow);
  })();
  // the ice's own relief on the walls: vertical melt flutes a metre or so apart, and rougher hollows, near the camera
  const camD = length(positionWorld.sub(cameraPosition)), near = smoothstep(150, 30, camD).mul(float(1).sub(snow)), kFine = smoothstep(45, 12, camD);
  const flutes = (s2, y) => noise2(s2.div(0.9), y.div(9), 107).mul(0.4).mul(kFine).add(noise2(s2.div(2.6), y.div(2.2), 108).mul(0.45));
  const pixS = length(fwidth(positionWorld)).toVar();
  const bumped = Fn(() => { const n = normalWorld.toVar(); If(near.greaterThan(0.001), () => { n.assign(wallBump(positionWorld, normalWorld, flutes, 0.15, near.mul(0.22), 1.2, pixS)); }); return n; })();
  let col = color, rough = mix(mix(float(0.62), float(0.14), smoothstep(0.6, 1, fresh)), float(0.78), snow), N = bumped;
  for (const hook of app.hooks.surface) { const r = hook({ kind: 'serac', position: positionWorld, normal: N, color: col, roughness: rough, mountain, up }) ?? {}; col = r.color ?? col; rough = r.roughness ?? rough; N = r.normal ?? N; }
  mat.colorNode = vec4(col, 1); mat.roughnessNode = rough; mat.normalNode = transformNormalToView(N);
  // light that has come through the ice: fresh faces glow faintly blue
  mat.emissiveNode = vec3(0.015, 0.06, 0.1).mul(smoothstep(0.6, 1, fresh)).mul(max(float(0.3), up)).mul(float(1).sub(snow));
  // (little sky light reaches down into the gaps)
  mat.aoNode = mix(float(0.3), float(1), smoothstep(0.0, 0.55, up));
  if (app.terrain?.litAt) mat.receivedShadowNode = Fn(([s]) => s.mul(app.terrain.litAt(positionWorld)));
  const mesh = new THREE.Mesh(geo, mat); mesh.name = 'seracs'; mesh.castShadow = true; mesh.receiveShadow = true;
  return { mesh, triangles: j.triangles };
}
