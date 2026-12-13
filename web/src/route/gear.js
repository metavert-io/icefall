// The hardware on the mountain, instanced: every anchor's piece in its own frame (the normal out of the surface, the
// fall line down it), stations with their chains to a ring, quickdraws hanging from the protection, figure-eights where
// the fixed lines are tied off, slings at the rock edges, wands on the glacier and cairns on the moraine path. Models from
// daedala/gear; one instanced mesh per model (its materials as groups), culled to what is near the camera (a kilometre:
// beyond that a bolt is under a pixel), so the far ones cost nothing.
//   createGear(app, route) -> { group, update(camera), pickables: [{ id, at, r }], counts }
import * as THREE from 'three/webgpu';
import { gearArrays, chainLinks, anchorFrame, toWorld, clipPoint } from 'daedala/gear';

// materials by the models' names (linear colours; generic anodised aluminium, stainless steel, nylon)
const MAT = {
  steel: { color: [0.55, 0.56, 0.56], metalness: 0.9, roughness: 0.33 },
  steelOld: { color: [0.3, 0.26, 0.22], metalness: 0.65, roughness: 0.62 },
  alu: { color: [0.7, 0.71, 0.73], metalness: 0.85, roughness: 0.42 },
  aluRed: { color: [0.5, 0.05, 0.035], metalness: 0.6, roughness: 0.38 },
  aluBlue: { color: [0.05, 0.16, 0.5], metalness: 0.6, roughness: 0.38 },
  aluGold: { color: [0.62, 0.44, 0.12], metalness: 0.75, roughness: 0.35 },
  sling: { color: [0.06, 0.1, 0.32], metalness: 0, roughness: 0.85 },
  slingRed: { color: [0.48, 0.04, 0.03], metalness: 0, roughness: 0.85 },
  cord: { color: [0.08, 0.32, 0.09], metalness: 0, roughness: 0.8 },
  cable: { color: [0.5, 0.5, 0.5], metalness: 0.9, roughness: 0.45 },
  cane: { color: [0.5, 0.4, 0.18], metalness: 0, roughness: 0.7 },
  flag: { color: [1.0, 0.22, 0.02], metalness: 0, roughness: 0.6, emissive: [0.25, 0.05, 0] },
  hole: { color: [0.02, 0.02, 0.025], metalness: 0, roughness: 1 },
  stone: { color: [0.27, 0.26, 0.245], metalness: 0, roughness: 0.92 },
  knot: { color: [0.75, 0.73, 0.68], metalness: 0, roughness: 0.85 },
};
const materials = new Map();
const material = name => { if (!materials.has(name)) { const m = MAT[name] ?? MAT.steel, mat = new THREE.MeshStandardNodeMaterial({ color: new THREE.Color(...m.color), metalness: m.metalness, roughness: m.roughness }); if (m.emissive) mat.emissive = new THREE.Color(...m.emissive); materials.set(name, mat); } return materials.get(name); };

function geometryOf(kind, seed = 0) {
  const a = gearArrays(kind, { seed }), g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(a.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(a.normal, 3));
  g.setIndex(new THREE.BufferAttribute(a.index, 1));
  a.groups.forEach((gr, k) => g.addGroup(gr.start, gr.count, k));
  g.computeBoundingSphere();
  return { geometry: g, mats: a.groups.map(gr => material(gr.mat)) };
}

const m4 = new THREE.Matrix4();
// a matrix from a frame's columns and a position, scaled
function frameMatrix(frame, at, s = 1) {
  const [x, y, z] = frame;
  return m4.set(x[0] * s, y[0] * s, z[0] * s, at[0], x[1] * s, y[1] * s, z[1] * s, at[1], x[2] * s, y[2] * s, z[2] * s, at[2], 0, 0, 0, 1).clone();
}
const norm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
// a frame hanging from a point: its -y along the fall line (down the surface), its plane square to the surface
function hangFrame(frame) { const out = frame[1], up = frame[2].map(v => -v), side = cross(up, out); return [out, up, side]; }

export function createGear(app, route) {
  const group = new THREE.Group(); group.name = 'route-gear';
  const items = new Map();   // model key -> [{ matrix, at, id }]
  const put = (key, matrix, at, id = -1) => { if (!items.has(key)) items.set(key, []); items.get(key).push({ matrix, at, id }); };
  const A = route.anchors, fixedAt = new Set(route.lines.flatMap(L => L.anchors));
  const frameOf = a => anchorFrame(a.normal, a.fall ? a.fall : [0, 0, 1]);
  for (const a of A) {
    const F = frameOf(a);
    switch (a.kind) {
      case 'station': {
        // the ring below the two points, a chain from each point's hanger to it
        const ring = a.rope;
        put('ring', frameMatrix([F[0], F[2].map(v => -v), F[1]], ring), ring, a.id);
        for (const pid of (a.parts ?? []).slice(0, 2)) {
          const p = A[pid], PF = frameOf(p), clip = toWorld(PF, p.at, clipPoint(p.kind));
          for (const l of chainLinks(clip, ring, { sag: 0.01 })) {
            const d = l.dir, side = norm(cross(d, F[1])), out = norm(cross(side, d)), tw = l.twist ? [out, d, side] : [side, d, out];
            put('link', frameMatrix(tw, l.at), l.at);
          }
        }
        break;
      }
      case 'wand': put('wand0', frameMatrix([[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((v, k) => k === 1 ? v : rotY(v, a.id * 2.3)), a.at), a.at, a.id); break;
      case 'cairn': put('cairn' + (a.id % 2), frameMatrix([[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((v, k) => k === 1 ? v : rotY(v, a.id * 1.7)), a.at), a.at, a.id); break;
      case 'sling': {
        // a deviation at an edge: a bolt, a sling from its hanger out to the rope's carabiner
        put('bolt', frameMatrix(F, a.at), a.at, a.id);
        const clip = toWorld(F, a.at, clipPoint('bolt')), d = a.rope.map((v, i) => v - clip[i]), L = Math.hypot(...d);
        const down = norm(d.map(v => -v)), side = norm(cross(down, F[1])), out = cross(side, down);
        put('slingShort', frameMatrix([side, down.map(v => -v), out], clip, 1).multiply(new THREE.Matrix4().makeScale(1, Math.max(0.15, L / 0.41), 1)), clip);
        break;
      }
      default: {
        put(a.kind, frameMatrix(F, a.at), a.at, a.id);
        // a piece the fixed line is tied off at: a carabiner and the knot; protection alone: a quickdraw hanging
        const clip = toWorld(F, a.at, clipPoint(a.kind));
        if (['bolt', 'piton', 'screw'].includes(a.kind)) {
          if (fixedAt.has(a.id)) { put('carabiner', frameMatrix(hangFrame(F), clip), clip); put('knot', frameMatrix(F, a.rope), a.rope); }
          else if (a.role === 'protection') put('quickdraw', frameMatrix(hangFrame(F), clip), clip);
        } else if (fixedAt.has(a.id)) put('knot', frameMatrix(F, a.rope), a.rope);
      }
    }
  }
  // the knots: a figure-eight on a bight is a fist-sized lump of the rope's colour
  const knotGeo = new THREE.SphereGeometry(0.022, 10, 8); knotGeo.scale(1, 0.8, 1.7);
  const meshes = [];
  for (const [key, list] of items) {
    let geo, mats;
    if (key === 'knot') { geo = knotGeo; mats = material('knot'); }
    else if (key === 'slingShort') ({ geometry: geo, mats } = geometryOf('sling'));
    else if (key.startsWith('wand')) ({ geometry: geo, mats } = geometryOf('wand', +key.slice(4)));
    else if (key.startsWith('cairn')) ({ geometry: geo, mats } = geometryOf('cairn', +key.slice(5) + 1));
    else ({ geometry: geo, mats } = geometryOf(key));
    const mesh = new THREE.InstancedMesh(geo, mats, list.length);
    list.forEach((it, k) => mesh.setMatrixAt(k, it.matrix));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = !key.startsWith('link') && key !== 'knot'; mesh.receiveShadow = true; mesh.name = 'gear-' + key;
    mesh.userData.list = list; mesh.count = 0;
    group.add(mesh); meshes.push(mesh);
  }
  // only what is near is drawn: each mesh's instances reordered nearest first within reach (slots kept while drawn would be
  // better for motion vectors; there is no velocity pass here)
  const reach = { cairn: 2500, wand: 2500, default: 900 }, lastCam = new THREE.Vector3(1e9, 0, 0);
  function update(camera) {
    if (camera.position.distanceToSquared(lastCam) < 4) return;
    lastCam.copy(camera.position);
    const c = camera.position;
    for (const mesh of meshes) {
      const list = mesh.userData.list, key = mesh.name.slice(5), R = key.startsWith('cairn') || key.startsWith('wand') ? reach.cairn : reach.default;
      let n = 0;
      for (const it of list) { const d = Math.hypot(it.at[0] - c.x, it.at[1] - c.y, it.at[2] - c.z); if (d < R) mesh.setMatrixAt(n++, it.matrix); }
      if (n !== mesh.count || n) {
        mesh.count = n; mesh.instanceMatrix.clearUpdateRanges(); mesh.instanceMatrix.addUpdateRange(0, Math.max(1, n) * 16); mesh.instanceMatrix.needsUpdate = true;
        // (the bounds are worked out again from the instances now drawn, else the frustum test uses the first view's)
        mesh.boundingSphere = null; mesh.boundingBox = null;
      }
    }
  }
  const pickables = A.filter(a => a.kind !== 'station' || true).map(a => ({ id: a.id, at: a.kind === 'station' ? a.rope : a.at, r: a.kind === 'cairn' ? 0.5 : a.kind === 'wand' ? 0.4 : a.kind === 'station' ? 0.25 : 0.12 }));
  const counts = Object.fromEntries([...items].map(([k, l]) => [k, l.length]));
  return { group, update, pickables, counts, meshes };
}
function rotY(v, a) { const c = Math.cos(a), s = Math.sin(a); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; }
