// COURT ADJUST – in the back-camera view, a small court (hand-sized) appears on the floor.
//   • pinch with two fingers  → make the whole court bigger / smaller (twist to rotate it)
//   • drag the ● handles       → stretch the far end, the near end, or the sides
//   • drag with one finger     → move the court
// The court you draw becomes the court you play on (your movement maps onto it 1:1).
import * as THREE from 'three';

const FULL_L = 18, FULL_W = 9;  // real court size in court units

export class CourtAdjust {
  constructor({ root, world, getCamera, floorY = () => 0, onChange = () => {} }) {
    this.root = root; this.world = world; this.getCamera = getCamera; this.floorY = floorY; this.onChange = onChange;
    this.c = { x: 0, z: -1.2, yaw: 0, W: 0.28, L: 0.56 };
    this.pointers = new Map(); this.mode = null;
    this.ray = new THREE.Raycaster(); this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.handles = {};
    for (const id of ['far', 'near', 'left', 'right']) {
      const h = document.createElement('div'); h.className = 'adj-handle adj-' + id; h.dataset.h = id;
      h.innerHTML = `<i></i><span>${{ far: 'FAR END', near: 'YOUR END', left: 'SIDE', right: 'SIDE' }[id]}</span>`;
      root.appendChild(h); this.handles[id] = h;
    }
    root.addEventListener('pointerdown', (e) => this.down(e));
    root.addEventListener('pointermove', (e) => this.move(e));
    root.addEventListener('pointerup', (e) => this.up(e));
    root.addEventListener('pointercancel', (e) => this.up(e));
  }

  // start with a hand-sized court ~1.2 m in front of the phone (or at a given floor point)
  reset(at) {
    const p = at || { x: 0, z: -1.2 };
    this.c = { x: p.x, z: p.z, yaw: at?.yaw ?? 0, W: 0.28, L: 0.56 };
    this.apply();
  }
  get k() { return { x: this.c.W / FULL_W, z: this.c.L / FULL_L, y: Math.sqrt((this.c.W / FULL_W) * (this.c.L / FULL_L)) }; }
  apply() {
    const a = this.world.arena, k = this.k;
    a.position.set(this.c.x, this.floorY(), this.c.z);
    a.rotation.set(0, this.c.yaw, 0);
    a.scale.set(k.x, k.y, k.z);
    this.onChange(this.c);
  }
  axes() {
    const y = this.c.yaw;
    return { f: new THREE.Vector3(-Math.sin(y), 0, -Math.cos(y)), r: new THREE.Vector3(Math.cos(y), 0, -Math.sin(y)) };
  }
  ends() {
    const { f, r } = this.axes(), c = new THREE.Vector3(this.c.x, this.floorY(), this.c.z);
    return {
      far: c.clone().addScaledVector(f, this.c.L / 2), near: c.clone().addScaledVector(f, -this.c.L / 2),
      left: c.clone().addScaledVector(r, -this.c.W / 2), right: c.clone().addScaledVector(r, this.c.W / 2), c,
    };
  }

  floorHit(x, y) {
    const cam = this.getCamera();
    const ndc = new THREE.Vector2((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
    this.ray.setFromCamera(ndc, cam);
    this.plane.constant = -this.floorY();
    const p = new THREE.Vector3();
    return this.ray.ray.intersectPlane(this.plane, p) ? p : null;
  }

  down(e) {
    e.preventDefault();
    try { this.root.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    // a touch near a handle grabs it (fingers are big)
    let handle = e.target.closest?.('.adj-handle')?.dataset.h;
    if (!handle && this.pointers.size === 0) {
      let best = 48;
      for (const [id, el] of Object.entries(this.handles)) {
        if (el.style.display === 'none' || !el._xy) continue;
        const d = Math.hypot(e.clientX - el._xy[0], e.clientY - el._xy[1]);
        if (d < best) { best = d; handle = id; }
      }
    }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, handle });
    if (handle && this.pointers.size === 1) { this.mode = 'handle:' + handle; return; }
    if (this.pointers.size === 1) { this.mode = 'move'; this.last = this.floorHit(e.clientX, e.clientY); }
    if (this.pointers.size === 2) this.startPinch();
  }
  startPinch() {
    const [a, b] = [...this.pointers.values()];
    const pa = this.floorHit(a.x, a.y), pb = this.floorHit(b.x, b.y);
    this.mode = 'pinch';
    this.pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y), fd0: pa && pb ? pa.distanceTo(pb) : 0, a0: pa && pb ? Math.atan2(pb.x - pa.x, pb.z - pa.z) : 0, W: this.c.W, L: this.c.L, yaw: this.c.yaw };
  }
  move(e) {
    const p = this.pointers.get(e.pointerId); if (!p) return;
    e.preventDefault(); p.x = e.clientX; p.y = e.clientY;
    if (this.mode === 'pinch' && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const pa = this.floorHit(a.x, a.y), pb = this.floorHit(b.x, b.y);
      const P = this.pinch;
      // use the floor distance between the fingers when possible (true size), else screen distance
      const ratio = P.fd0 > 0.02 && pa && pb ? pa.distanceTo(pb) / P.fd0 : Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, P.d0);
      const r = Math.max(0.05, Math.min(20, ratio));
      this.c.W = clampSize(P.W * r, 0.12, 30); this.c.L = clampSize(P.L * r, 0.24, 60);
      if (pa && pb && P.fd0 > 0.02) this.c.yaw = P.yaw + (Math.atan2(pb.x - pa.x, pb.z - pa.z) - P.a0);
      this.apply(); return;
    }
    const hit = this.floorHit(e.clientX, e.clientY); if (!hit) return;
    if (this.mode === 'move') {
      if (this.last) { this.c.x += hit.x - this.last.x; this.c.z += hit.z - this.last.z; this.apply(); }
      this.last = hit; return;
    }
    if (this.mode?.startsWith('handle:')) {
      const h = this.mode.slice(7), { f, r } = this.axes(), E = this.ends();
      if (h === 'far') {                // far end follows the finger, your end stays
        const L = clampSize(hit.clone().sub(E.near).dot(f), 0.24, 60);
        const c = E.near.clone().addScaledVector(f, L / 2); this.c.L = L; this.c.x = c.x; this.c.z = c.z;
      } else if (h === 'near') {        // your end follows the finger, far end stays
        const L = clampSize(E.far.clone().sub(hit).dot(f), 0.24, 60);
        const c = E.far.clone().addScaledVector(f, -L / 2); this.c.L = L; this.c.x = c.x; this.c.z = c.z;
      } else {                          // sides: width (symmetric)
        this.c.W = clampSize(2 * Math.abs(hit.clone().sub(E.c).dot(r)), 0.12, 30);
      }
      this.apply();
    }
  }
  up(e) {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 1 && this.mode === 'pinch') { this.mode = 'move'; const p = [...this.pointers.values()][0]; this.last = this.floorHit(p.x, p.y); }
    if (this.pointers.size === 0) this.mode = null;
  }

  // put a new hand-sized court where the camera is looking (on the floor, its near end facing you)
  placeInView(camPos) {
    // aim for a spot ~1.2 m ahead in the lower middle of the view
    let h = null;
    for (const fy of [0.62, 0.7, 0.55, 0.78, 0.48]) {
      const p = this.floorHit(innerWidth * 0.45, innerHeight * fy);
      const d = p ? Math.hypot(p.x - camPos.x, p.z - camPos.z) : 99;
      if (d >= 0.6 && d <= 2.2) { h = p; break; }
      if (!h && d >= 0.4 && d <= 6) h = p;
    }
    if (!h) return false;
    this.c.x = h.x; this.c.z = h.z; this.c.yaw = Math.atan2(camPos.x - h.x, camPos.z - h.z);
    this.apply(); return true;
  }
  // keep the on-screen handles on the court ends
  update() {
    const cam = this.getCamera(), E = this.ends(), v = new THREE.Vector3(), { f } = this.axes();
    const onScreen = (p) => { v.copy(p).project(cam); return v.z < 1 && Math.abs(v.x) < 0.92 && Math.abs(v.y) < 0.88; };
    // while the court is still small on screen: no handles – pinch it bigger first
    const a = E.far.clone().project(cam), b = E.near.clone().project(cam);
    const span = Math.hypot((a.x - b.x) * innerWidth / 2, (a.y - b.y) * innerHeight / 2);
    const small = span < 130;
    for (const [id, el] of Object.entries(this.handles)) {
      if (small) { el.style.display = 'none'; continue; }
      let p = E[id];
      if (id === 'left' || id === 'right') {
        // the width can be grabbed anywhere along a side line: use a point of it that is on screen
        for (const t of [0.25, 0, 0.4, -0.25, -0.4]) { const q = E[id].clone().addScaledVector(f, t * this.c.L); if (onScreen(q)) { p = q; break; } }
      }
      const vis = onScreen(p);
      v.copy(p).project(cam);
      el.style.display = vis ? '' : 'none';
      if (vis) { el._xy = [(v.x + 1) / 2 * innerWidth, (1 - v.y) / 2 * innerHeight]; el.style.transform = `translate(${el._xy[0]}px, ${el._xy[1]}px)`; }
    }
  }
}
const clampSize = (v, a, b) => Math.max(a, Math.min(b, v));
