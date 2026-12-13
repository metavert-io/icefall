// The stand-in's drifts, drawn (until the snow layer's snowpack is mounted): a mound of snow over each run of a line's buried
// nodes, long as the run and as deep as the drift there, so the line visibly goes under the snow and comes out again.
// Rebuilt only when the burial changes.
import * as THREE from 'three/webgpu';

export function createDrifts(ropes, snowSurfaceAt, groundAt, { capacity = 256 } = {}) {
  const geo = new THREE.SphereGeometry(1, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  const mat = new THREE.MeshStandardNodeMaterial({ color: new THREE.Color(0.86, 0.89, 0.94), roughness: 0.82 });
  const mesh = new THREE.InstancedMesh(geo, mat, capacity); mesh.count = 0; mesh.receiveShadow = true; mesh.castShadow = true; mesh.name = 'route-drifts';
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  let sig = '';
  function update() {
    const R = ropes.rope, st = R.state, P = R.positions, runs = [];
    for (const L of R.lines) {
      let a = -1;
      for (let i = L.first; i <= L.first + L.count; i++) {
        const b = i < L.first + L.count && st[i * 4 + 2] > 0.5;
        if (b && a < 0) a = i;
        if (!b && a >= 0) { runs.push([a, i - 1]); a = -1; }
      }
    }
    const key = runs.map(r => r.join(':')).join(',');
    if (key === sig) return; sig = key;
    let n = 0;
    for (const [a, b] of runs) {
      if (n >= capacity) break;
      const c = (a + b) >> 1, x = P[c * 3], z = P[c * 3 + 2], dx = P[b * 3] - P[a * 3], dz = P[b * 3 + 2] - P[a * 3 + 2], len = Math.hypot(dx, dz) + 1.4;
      const g = groundAt(x, z), depth = Math.max(0.12, snowSurfaceAt(x, z) - g + 0.05);
      q.setFromAxisAngle(up, Math.atan2(-dz, dx)); s.set(len / 2, depth, 0.7 + depth * 0.8); p.set(x, g - 0.03, z);
      mesh.setMatrixAt(n++, m.compose(p, q, s));
    }
    mesh.count = n; mesh.instanceMatrix.clearUpdateRanges(); mesh.instanceMatrix.addUpdateRange(0, Math.max(1, n) * 16); mesh.instanceMatrix.needsUpdate = true;
  }
  return { mesh, update };
}
