// The free camera: fly anywhere. Drag to look (or the arrow keys), W A S D to move, E or Space up, Q or C down, Shift to go
// faster, the wheel to change the speed. It keeps a little above the ground (groundAt) and inside the world. glideTo(eye,
// look, seconds) eases there; pose(eye, look) sets it at once (the tour drives the camera through pose).
//   createFly(camera, dom, { groundAt(x, z), clearance, bounds }) -> { update(dt), glideTo, pose, enabled, speed, yaw, pitch }
import * as THREE from 'three/webgpu';

export function createFly(camera, dom, { groundAt = () => -1e9, clearance = 1.7, bounds = 15000 } = {}) {
  const keys = new Set();
  const st = { enabled: true, speed: 40, yaw: 0, pitch: 0, glide: null, dragging: false };
  const look = () => { const cp = Math.cos(st.pitch); return new THREE.Vector3(Math.sin(st.yaw) * cp, Math.sin(st.pitch), -Math.cos(st.yaw) * cp); };
  const fromDir = d => { st.yaw = Math.atan2(d.x, -d.z); st.pitch = Math.asin(Math.max(-1, Math.min(1, d.y / d.length()))); };
  const apply = () => { camera.lookAt(camera.position.clone().add(look())); };
  const typing = e => ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target?.tagName);
  addEventListener('keydown', e => { if (!typing(e)) keys.add(e.code); });
  addEventListener('keyup', e => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());
  let lx = 0, ly = 0;
  dom.addEventListener('pointerdown', e => { if (e.button !== 0 && e.button !== 2) return; st.dragging = true; lx = e.clientX; ly = e.clientY; st.downAt = [e.clientX, e.clientY]; dom.setPointerCapture(e.pointerId); });
  dom.addEventListener('pointerup', e => { st.dragging = false; try { dom.releasePointerCapture(e.pointerId); } catch { /* not captured */ } });
  dom.addEventListener('pointermove', e => {
    if (!st.dragging || !st.enabled) return;
    const k = 0.0032 * (camera.fov / 55);
    st.yaw += (e.clientX - lx) * k; st.pitch = Math.max(-1.45, Math.min(1.45, st.pitch - (e.clientY - ly) * k)); lx = e.clientX; ly = e.clientY; st.glide = null; apply();
  });
  dom.addEventListener('contextmenu', e => e.preventDefault());
  dom.addEventListener('wheel', e => { e.preventDefault(); st.speed = Math.max(2, Math.min(2000, st.speed * Math.exp(-e.deltaY * 0.0012))); }, { passive: false });
  const api = {
    get enabled() { return st.enabled; }, set enabled(v) { st.enabled = v; if (!v) st.glide = null; },
    get speed() { return st.speed; }, set speed(v) { st.speed = v; },
    get yaw() { return st.yaw; }, get pitch() { return st.pitch; },
    get dragging() { return st.dragging; }, get downAt() { return st.downAt; },
    pose(eye, target) { camera.position.set(...eye); fromDir(new THREE.Vector3(...target).sub(camera.position)); apply(); },
    glideTo(eye, target, seconds = 3) {
      const e0 = camera.position.clone(), d0 = look(), e1 = new THREE.Vector3(...eye), d1 = new THREE.Vector3(...target).sub(e1).normalize();
      st.glide = { t: 0, T: seconds, e0, e1, d0, d1 };
    },
    update(dt) {
      if (st.glide) {
        const g = st.glide; g.t += dt; const u = Math.min(1, g.t / g.T), s = u * u * (3 - 2 * u);
        camera.position.lerpVectors(g.e0, g.e1, s); fromDir(g.d0.clone().lerp(g.d1, s).normalize()); apply();
        if (u >= 1) st.glide = null;
        return;
      }
      if (!st.enabled) return;
      const f = look(), r = new THREE.Vector3(Math.cos(st.yaw), 0, Math.sin(st.yaw)), v = new THREE.Vector3();
      if (keys.has('KeyW')) v.add(f); if (keys.has('KeyS')) v.sub(f);
      if (keys.has('KeyD')) v.add(r); if (keys.has('KeyA')) v.sub(r);
      if (keys.has('KeyE') || keys.has('Space')) v.y += 1; if (keys.has('KeyQ') || keys.has('KeyC')) v.y -= 1;
      const turn = 1.4 * dt;
      if (keys.has('ArrowLeft')) st.yaw -= turn; if (keys.has('ArrowRight')) st.yaw += turn;
      if (keys.has('ArrowUp')) st.pitch = Math.min(1.45, st.pitch + turn); if (keys.has('ArrowDown')) st.pitch = Math.max(-1.45, st.pitch - turn);
      const fast = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 5 : 1;
      if (v.lengthSq() > 0) camera.position.addScaledVector(v.normalize(), st.speed * fast * dt);
      const p = camera.position, g = groundAt(p.x, p.z) + clearance;
      if (p.y < g) p.y = g;
      p.x = Math.max(-bounds, Math.min(bounds, p.x)); p.z = Math.max(-bounds, Math.min(bounds, p.z));
      apply();
    },
  };
  return api;
}
