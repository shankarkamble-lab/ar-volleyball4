// 3D world: court, net, ball, players, shadows, trail and effects.
import * as THREE from 'three';
import { COURT, BALL_R } from '../core/constants.js';
import { Character, FPArms } from './character.js';

// ---------- procedural textures ----------
function ballTexture() {
  const W = 512, H = 256;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'); const img = x.createImageData(W, H);
  const cols = [[255, 214, 10], [24, 92, 230], [250, 250, 250]];
  for (let j = 0; j < H; j++) {
    const th = (j / H) * Math.PI;
    for (let i = 0; i < W; i++) {
      const ph = (i / W) * Math.PI * 2;
      const d = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
      const ax = [Math.abs(d[0]), Math.abs(d[1]), Math.abs(d[2])];
      const k = ax[0] > ax[1] ? (ax[0] > ax[2] ? 0 : 2) : (ax[1] > ax[2] ? 1 : 2);
      const u = d[(k + 1) % 3] / ax[k];                // -1..1 across the panel group
      const stripe = Math.min(2, Math.floor((u + 1) * 1.5));
      const edge = Math.min(Math.abs(((u + 1) * 1.5) % 1 - 0), Math.abs(((u + 1) * 1.5) % 1 - 1));
      const seam = Math.min(edge, 1 - Math.max(...ax.filter((_, q) => q !== k)) / ax[k]);
      let col = cols[(stripe + k) % 3];
      const shade = seam < 0.04 ? 0.55 : 1;
      const p = (j * W + i) * 4;
      img.data[p] = col[0] * shade; img.data[p + 1] = col[1] * shade; img.data[p + 2] = col[2] * shade; img.data[p + 3] = 255;
    }
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

function courtTexture() {
  const S = 64; // px per metre
  const W = 9 * S, H = 18 * S;
  const c = document.createElement('canvas'); c.width = W + 20; c.height = H + 20;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, c.height);
  g.addColorStop(0, '#e9853f'); g.addColorStop(0.5, '#f0934c'); g.addColorStop(1, '#e9853f');
  x.fillStyle = g; x.fillRect(0, 0, c.width, c.height);
  // subtle wood/sport-floor grain
  for (let i = 0; i < 1400; i++) { x.fillStyle = `rgba(0,0,0,${Math.random() * 0.04})`; x.fillRect(Math.random() * c.width, Math.random() * c.height, 2 + Math.random() * 30, 1); }
  x.strokeStyle = '#ffffff'; x.lineWidth = 0.05 * S;
  const o = 10;
  x.strokeRect(o, o, W, H);
  x.beginPath(); x.moveTo(o, o + H / 2); x.lineTo(o + W, o + H / 2); x.stroke(); // centre line
  for (const z of [H / 2 - 3 * S, H / 2 + 3 * S]) { x.beginPath(); x.moveTo(o, o + z); x.lineTo(o + W, o + z); x.stroke(); }
  x.globalAlpha = 0.12; x.fillStyle = '#ffffff'; x.font = `bold ${2 * S}px system-ui, sans-serif`; x.textAlign = 'center';
  x.save(); x.translate(c.width / 2, c.height * 0.8); x.fillText('AR', 0, 0); x.restore();
  x.save(); x.translate(c.width / 2, c.height * 0.24); x.rotate(Math.PI); x.fillText('AR', 0, 0); x.restore();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

function netTexture() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 128;
  const x = c.getContext('2d');
  x.strokeStyle = 'rgba(20,20,20,0.95)'; x.lineWidth = 2;
  for (let i = 0; i <= 1024; i += 10) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, 128); x.stroke(); }
  for (let j = 0; j <= 128; j += 10) { x.beginPath(); x.moveTo(0, j); x.lineTo(1024, j); x.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function circleTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.4, 'rgba(255,255,255,0.6)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// ---------- effects ----------
class Particles {
  constructor(n, size, tex, blending = THREE.AdditiveBlending) {
    this.n = n; this.i = 0;
    this.pos = new Float32Array(n * 3).fill(-999); this.col = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3); this.life = new Float32Array(n); this.max = new Float32Array(n); this.grav = new Float32Array(n);
    this.base = new Float32Array(n * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.points = new THREE.Points(geo, new THREE.PointsMaterial({ size, map: tex, vertexColors: true, transparent: true, depthWrite: false, blending }));
    this.points.frustumCulled = false;
  }
  emit(p, count, color, speed, life = 0.6, grav = 6, spread = 1) {
    const c = new THREE.Color(color);
    for (let k = 0; k < count; k++) {
      const i = this.i = (this.i + 1) % this.n;
      const a = Math.random() * Math.PI * 2, e = (Math.random() - 0.3) * Math.PI * spread;
      const s = speed * (0.4 + Math.random() * 0.6);
      this.pos.set([p[0], p[1], p[2]], i * 3);
      this.vel.set([Math.cos(a) * Math.cos(e) * s, Math.sin(e) * s + speed * 0.3, Math.sin(a) * Math.cos(e) * s], i * 3);
      this.base.set([c.r, c.g, c.b], i * 3);
      this.life[i] = this.max[i] = life * (0.6 + Math.random() * 0.6); this.grav[i] = grav;
    }
  }
  update(dt) {
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const j = i * 3;
      if (this.life[i] <= 0) { this.pos[j + 1] = -999; continue; }
      this.vel[j + 1] -= this.grav[i] * dt;
      this.vel[j] *= 1 - dt * 1.5; this.vel[j + 2] *= 1 - dt * 1.5;
      this.pos[j] += this.vel[j] * dt; this.pos[j + 1] += this.vel[j + 1] * dt; this.pos[j + 2] += this.vel[j + 2] * dt;
      const f = this.life[i] / this.max[i];
      this.col[j] = this.base[j] * f; this.col[j + 1] = this.base[j + 1] * f; this.col[j + 2] = this.base[j + 2] * f;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
  }
}

class Trail {
  constructor(n = 22) {
    this.n = n; this.hist = [];
    this.pos = new Float32Array(n * 2 * 3); this.col = new Float32Array(n * 2 * 3);
    const idx = [];
    for (let i = 0; i < n - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
    this.color = new THREE.Color(0xffe066);
  }
  reset() { this.hist.length = 0; }
  update(p, speed, camPos, power) {
    this.hist.unshift([p.x, p.y, p.z]);
    if (this.hist.length > this.n) this.hist.pop();
    const hot = new THREE.Color(power ? 0xff5a1f : 0xffe066);
    this.color.lerp(hot, 0.2);
    const vis = Math.min(1, Math.max(0, (speed - 4) / 10));
    const tmp = new THREE.Vector3(), dir = new THREE.Vector3(), side = new THREE.Vector3(), toCam = new THREE.Vector3();
    for (let i = 0; i < this.n; i++) {
      const h = this.hist[Math.min(i, this.hist.length - 1)] || [p.x, p.y, p.z];
      const h2 = this.hist[Math.min(i + 1, this.hist.length - 1)] || h;
      tmp.set(h[0], h[1], h[2]);
      dir.set(h[0] - h2[0], h[1] - h2[1], h[2] - h2[2]);
      toCam.copy(camPos).sub(tmp);
      side.crossVectors(dir, toCam).normalize();
      const w = BALL_R * 0.95 * (1 - i / this.n);
      if (!Number.isFinite(side.x)) side.set(0, 0, 0);
      this.pos.set([tmp.x + side.x * w, tmp.y + side.y * w, tmp.z + side.z * w], i * 6);
      this.pos.set([tmp.x - side.x * w, tmp.y - side.y * w, tmp.z - side.z * w], i * 6 + 3);
      const f = (1 - i / this.n) * vis;
      for (const o of [0, 3]) this.col.set([this.color.r * f, this.color.g * f, this.color.b * f], i * 6 + o);
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.color.needsUpdate = true;
  }
}

// ---------- world ----------
export class World {
  constructor(quality = 'medium') {
    this.scene = new THREE.Scene();
    this.arena = new THREE.Group(); // everything placed in AR is under this group
    this.scene.add(this.arena);
    this.quality = quality;
    this.chars = new Map();
    this.ringPool = [];
    this.tmpQ = new THREE.Quaternion();
    this.ballPower = 0;

    // lights
    const hemi = new THREE.HemisphereLight(0xdfe9ff, 0x445566, 1.15);
    this.scene.add(hemi);
    const sun = this.sun = new THREE.DirectionalLight(0xffffff, 2.0);
    sun.position.set(6, 14, 4);
    sun.castShadow = quality !== 'low';
    sun.shadow.mapSize.set(quality === 'high' ? 2048 : 1024, quality === 'high' ? 2048 : 1024);
    const sc = sun.shadow.camera; sc.left = -12; sc.right = 12; sc.top = 14; sc.bottom = -14; sc.near = 1; sc.far = 40;
    sun.shadow.bias = -0.0008;
    this.arena.add(sun); this.arena.add(sun.target);

    // floor: free zone, court, shadow catcher
    this.freeZoneMat = new THREE.MeshStandardMaterial({ color: 0x1d5fd1, roughness: 0.85, transparent: true, opacity: 0.55 });
    const fz = new THREE.Mesh(new THREE.PlaneGeometry(9 + 2 * COURT.freeZone, 18 + 2 * COURT.freeZone), this.freeZoneMat);
    fz.rotation.x = -Math.PI / 2; fz.position.y = -0.002; fz.receiveShadow = true; this.arena.add(fz);
    this.courtMat = new THREE.MeshStandardMaterial({ map: courtTexture(), roughness: 0.6, transparent: true, opacity: 0.92 });
    const court = new THREE.Mesh(new THREE.PlaneGeometry(9 + 20 / 64, 18 + 20 / 64), this.courtMat);
    court.rotation.x = -Math.PI / 2; court.receiveShadow = true; this.arena.add(court);
    this.catcher = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.ShadowMaterial({ opacity: 0.35 }));
    this.catcher.rotation.x = -Math.PI / 2; this.catcher.position.y = -0.004; this.catcher.receiveShadow = true; this.arena.add(this.catcher);
    this.floor = new THREE.Mesh(new THREE.CircleGeometry(60, 48), new THREE.MeshStandardMaterial({ color: 0x0d1a33, roughness: 1 }));
    this.floor.rotation.x = -Math.PI / 2; this.floor.position.y = -0.01; this.floor.receiveShadow = true; this.arena.add(this.floor);

    this.buildNet();
    this.buildStadium();

    // ball
    const ballMat = this.ballMat = new THREE.MeshStandardMaterial({ map: ballTexture(), roughness: 0.45, emissive: 0xff5a1f, emissiveIntensity: 0 });
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 32, 20), ballMat);
    this.ball.castShadow = true; this.arena.add(this.ball);
    const circ = circleTexture();
    this.blob = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), new THREE.MeshBasicMaterial({ map: circ, color: 0x000000, transparent: true, opacity: 0.45, depthWrite: false }));
    this.blob.rotation.x = -Math.PI / 2; this.blob.position.y = 0.006; this.arena.add(this.blob);
    this.marker = new THREE.Mesh(new THREE.RingGeometry(0.26, 0.34, 32), new THREE.MeshBasicMaterial({ color: 0xffd21f, transparent: true, opacity: 0.8, depthWrite: false }));
    this.marker.rotation.x = -Math.PI / 2; this.marker.position.y = 0.01; this.marker.visible = false; this.arena.add(this.marker);

    // START mark (body movement): where you stand at the start of every rally
    this.startMark = new THREE.Group();
    const sm = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.6, 40), new THREE.MeshBasicMaterial({ color: 0xffd21f, transparent: true, opacity: 0.95, depthWrite: false }));
    sm.rotation.x = -Math.PI / 2; this.startMark.add(sm);
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.18, 24), new THREE.MeshBasicMaterial({ color: 0xffd21f }));
    dot.rotation.x = -Math.PI / 2; dot.position.y = 0.001; this.startMark.add(dot);
    this.startMark.position.set(0, 0.015, 9.3); this.startMark.visible = false; this.arena.add(this.startMark);
    this.trail = new Trail(); this.arena.add(this.trail.mesh);
    this.sparks = new Particles(260, 0.09, circ); this.arena.add(this.sparks.points);
    this.confetti = new Particles(320, 0.11, circ, THREE.NormalBlending); this.arena.add(this.confetti.points);
    for (let i = 0; i < 8; i++) {
      const r = new THREE.Mesh(new THREE.RingGeometry(0.7, 1, 40), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      r.visible = false; r.userData = { life: 0, max: 1, grow: 1 }; this.arena.add(r); this.ringPool.push(r);
    }
    this.setPassthrough(false);
  }

  buildNet() {
    const g = new THREE.Group();
    const post = new THREE.MeshStandardMaterial({ color: 0xd9dde6, metalness: 0.6, roughness: 0.35 });
    const pad = new THREE.MeshStandardMaterial({ color: 0x1f6fff, roughness: 0.6 });
    for (const sx of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 16), post); p.position.set(sx * 5.0, 1.3, 0); p.castShadow = true; g.add(p);
      const pd = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 1.6, 16), pad); pd.position.set(sx * 5.0, 0.8, 0); pd.castShadow = true; g.add(pd);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.25, 0.08, 20), post); base.position.set(sx * 5.0, 0.04, 0); g.add(base);
      // antenna: red/white stripes, 1.8 m, 0.8 m above the net
      const c = document.createElement('canvas'); c.width = 8; c.height = 64; const x = c.getContext('2d');
      for (let i = 0; i < 18; i++) { x.fillStyle = i % 2 ? '#ffffff' : '#e8202a'; x.fillRect(0, i * 64 / 18, 8, 64 / 18 + 1); }
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      const a = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 1.8, 8), new THREE.MeshStandardMaterial({ map: tex }));
      a.position.set(sx * COURT.antennaX, COURT.netBottom + 0.9, 0); g.add(a);
    }
    const nt = netTexture(); nt.wrapS = THREE.RepeatWrapping;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(10, 1), new THREE.MeshBasicMaterial({ map: nt, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide, depthWrite: true }));
    mesh.position.set(0, (COURT.netTop + COURT.netBottom) / 2, 0); g.add(mesh);
    const tape = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
    const top = new THREE.Mesh(new THREE.BoxGeometry(10, 0.07, 0.012), tape); top.position.set(0, COURT.netTop - 0.035, 0); top.castShadow = true; g.add(top);
    const bot = new THREE.Mesh(new THREE.BoxGeometry(10, 0.05, 0.01), tape); bot.position.set(0, COURT.netBottom + 0.025, 0); g.add(bot);
    for (const sx of [-1, 1]) { const band = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1, 0.015), tape); band.position.set(sx * 4.5, (COURT.netTop + COURT.netBottom) / 2, 0); g.add(band); }
    this.net = g; this.arena.add(g);
    this.netWobble = 0;
  }

  // Stands with a crowd, floodlights and sponsor boards – shown when there is no camera background
  buildStadium() {
    const g = this.stadium = new THREE.Group();
    const standMat = new THREE.MeshStandardMaterial({ color: 0x24324f, roughness: 0.9 });
    const stepMat = new THREE.MeshStandardMaterial({ color: 0x2f4370, roughness: 0.85 });
    const seats = [];
    const addStand = (cx, cz, len, rotY) => {
      const stand = new THREE.Group(); stand.position.set(cx, 0, cz); stand.rotation.y = rotY; g.add(stand);
      for (let r = 0; r < 7; r++) {
        const tier = new THREE.Mesh(new THREE.BoxGeometry(len, 0.55, 0.9), r % 2 ? stepMat : standMat);
        tier.position.set(0, 0.28 + r * 0.55, r * 0.9); tier.receiveShadow = true; stand.add(tier);
        const base = new THREE.Mesh(new THREE.BoxGeometry(len, r * 0.55 + 0.01, 0.9), standMat);
        base.position.set(0, (r * 0.55) / 2, r * 0.9); stand.add(base);
        for (let x = -len / 2 + 0.4; x < len / 2 - 0.3; x += 0.55) if (Math.random() < 0.8) seats.push({ stand, x, y: 0.56 + r * 0.55, z: r * 0.9 + 0.05 });
      }
      // sponsor / LED board in front of the stand
      const c = document.createElement('canvas'); c.width = 512; c.height = 64; const x = c.getContext('2d');
      const gr = x.createLinearGradient(0, 0, 512, 0); gr.addColorStop(0, '#1f6fff'); gr.addColorStop(1, '#0d3fa8');
      x.fillStyle = gr; x.fillRect(0, 0, 512, 64); x.fillStyle = '#ffd21f'; x.font = 'italic 900 40px system-ui, sans-serif'; x.textAlign = 'center'; x.fillText('AR VOLLEY  ★  AR VOLLEY', 256, 46);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.repeat.x = Math.max(1, len / 8);
      const board = new THREE.Mesh(new THREE.BoxGeometry(len, 0.8, 0.1), [standMat, standMat, standMat, standMat, new THREE.MeshBasicMaterial({ map: t }), standMat]);
      board.position.set(0, 0.4, -1.0); stand.add(board);
    };
    addStand(0, -16.5, 24, Math.PI);    // behind the far baseline
    addStand(0, 16.5, 24, 0);           // behind your baseline
    addStand(-13, 0, 30, -Math.PI / 2); // left
    addStand(13, 0, 30, Math.PI / 2);   // right
    // crowd: one instanced mesh, team colours
    const body = new THREE.CapsuleGeometry(0.16, 0.32, 2, 6);
    const crowd = new THREE.InstancedMesh(body, new THREE.MeshStandardMaterial({ roughness: 0.8 }), seats.length);
    const m = new THREE.Matrix4(), col = new THREE.Color(), wp = new THREE.Vector3();
    const palette = [0x1f6fff, 0xffd21f, 0xff3b3b, 0xffffff, 0x34e39b, 0x1f6fff, 0xffd21f];
    g.updateMatrixWorld(true);
    seats.forEach((st, i) => {
      wp.set(st.x, st.y + 0.32, st.z); st.stand.localToWorld(wp);
      m.makeTranslation(wp.x, wp.y, wp.z); crowd.setMatrixAt(i, m);
      crowd.setColorAt(i, col.set(palette[(Math.random() * palette.length) | 0]));
    });
    crowd.instanceMatrix.needsUpdate = true; if (crowd.instanceColor) crowd.instanceColor.needsUpdate = true;
    this.crowd = crowd; this.crowdBase = seats.map((st) => { const p = new THREE.Vector3(st.x, st.y + 0.32, st.z); st.stand.localToWorld(p); return p; });
    g.add(crowd);
    // floodlight towers
    const pole = new THREE.MeshStandardMaterial({ color: 0x8892a6, metalness: 0.6, roughness: 0.4 });
    const lamp = new THREE.MeshBasicMaterial({ color: 0xfff6d8 });
    for (const [x, z] of [[-16, -20], [16, -20], [-16, 20], [16, 20]]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 14, 8), pole); p.position.set(x, 7, z); g.add(p);
      const head = new THREE.Mesh(new THREE.BoxGeometry(3, 1.6, 0.3), lamp); head.position.set(x, 14.2, z); head.lookAt(0, 0, 0); g.add(head);
    }
    this.arena.add(g);
    this.cheer = 0;
  }
  // crowd jumps when a point is scored
  crowdCheer(amount = 1) { this.cheer = Math.max(this.cheer, amount); }

  // passthrough = live camera behind a transparent canvas
  setPassthrough(on, courtOpacity = 0.92) {
    this.passthrough = on;
    this.floor.visible = !on;
    if (this.stadium) this.stadium.visible = !on;
    this.catcher.visible = on;
    this.courtMat.opacity = on ? courtOpacity : 1;
    this.freeZoneMat.opacity = on ? courtOpacity * 0.55 : 1;
    this.scene.background = on ? null : new THREE.Color(0x0b1630);
    this.scene.fog = on ? null : new THREE.Fog(0x0b1630, 30, 70);
  }

  setQuality(q, renderer) {
    this.quality = q;
    this.sun.castShadow = q !== 'low';
    renderer.shadowMap.enabled = q !== 'low';
    this.trail.mesh.visible = q !== 'low';
  }

  ensureChars(view) {
    const key = (p) => `${p.id}:${p.team}:${p.label || ''}`;
    const ids = new Set(view.players.map(key));
    for (const [k, c] of this.chars) if (!ids.has(k)) { this.arena.remove(c.group); this.chars.delete(k); }
    for (const p of view.players) {
      const k = key(p); p._ck = k;
      if (this.chars.has(k)) continue;
      const c = new Character({ team: p.team, number: [7, 11, 3, 9][p.id % 4], seed: p.id * 7 + p.team, name: p.label || '' });
      this.chars.set(k, c); this.arena.add(c.group);
    }
  }

  ring(p, color, size, life = 0.35, flat = false, camera = null) {
    const r = this.ringPool.find((x) => !x.visible) || this.ringPool[0];
    r.visible = true; r.position.set(p[0], p[1], p[2]);
    r.material.color.set(color); r.material.opacity = 1;
    r.userData = { life, max: life, grow: size };
    if (flat) r.rotation.set(-Math.PI / 2, 0, 0);
    else if (camera) { r.quaternion.copy(camera.quaternion); }
    r.scale.setScalar(0.05);
  }

  // visual reaction to game events
  effect(e, camera) {
    if (e.type === 'hit') {
      const big = e.kind === 'spike' || (e.kind === 'serve' && e.serve === 'jump');
      const col = { spike: 0xff6a1f, serve: 0xffd21f, block: 0x4da3ff, pass: 0xffffff, set: 0xa8ffef, throw: 0xffffff, body: 0xcccccc, feed: 0xffffff }[e.kind] || 0xffffff;
      this.ring(e.p, col, big ? 1.1 : 0.5, big ? 0.4 : 0.3, false, camera);
      this.sparks.emit(e.p, big ? 40 : 14, col, big ? 6 : 3, big ? 0.6 : 0.4);
      if (big && e.power > 0.7) this.ballPower = 0.9;
      if (e.kind === 'block' && e.stuff) this.sparks.emit(e.p, 40, 0x4da3ff, 5, 0.6);
    } else if (e.type === 'bounce' && e.speed > 1.2) {
      this.ring([e.p[0], 0.01, e.p[2]], 0xffffff, Math.min(1.2, 0.2 + e.speed * 0.06), 0.45, true);
      this.sparks.emit([e.p[0], 0.05, e.p[2]], Math.min(30, e.speed * 2) | 0, 0xd9c7a8, 2.2, 0.5, 4, 0.3);
    } else if (e.type === 'net') {
      this.netWobble = 1;
    }
  }

  celebrate(side, big = false) {
    this.crowdCheer(big ? 1.6 : 1);
    const cols = [0xffd21f, 0x1f6fff, 0xffffff, 0xff3b3b, 0x34e39b];
    for (let i = 0; i < (big ? 9 : 4); i++) {
      this.confetti.emit([(Math.random() - 0.5) * 8, 4 + Math.random() * 2, side * (2 + Math.random() * 6)], 30, cols[i % cols.length], 3, big ? 3.2 : 2.2, 1.2, 1.2);
    }
  }

  update(view, dt, camera, localId, showMarker = true) {
    this.ensureChars(view);
    for (const p of view.players) {
      const c = this.chars.get(p._ck);
      c.group.position.set(p.x, p.y, p.z);
      c.group.rotation.y = p.side === 1 ? Math.PI : 0;
      c.animate(p.anim, p.animT, dt);
      c.group.visible = !(p.id === localId && this.hideLocal);
    }
    const b = view.ball;
    const bp = new THREE.Vector3(b.p[0], b.p[1], b.p[2]);
    this.ball.position.copy(bp);
    // spin the ball mesh from angular velocity
    const w = b.w, wl = Math.hypot(w[0], w[1], w[2]);
    if (wl > 0.01) {
      this.tmpQ.setFromAxisAngle(new THREE.Vector3(w[0] / wl, w[1] / wl, w[2] / wl), wl * dt);
      this.ball.quaternion.premultiply(this.tmpQ);
    } else if (b.held == null) {
      // rolling / drifting without recorded spin
      const v = b.v, vl = Math.hypot(v[0], v[2]);
      if (vl > 0.05) { this.tmpQ.setFromAxisAngle(new THREE.Vector3(v[2] / vl, 0, -v[0] / vl), (vl / BALL_R) * dt * 0.3); this.ball.quaternion.premultiply(this.tmpQ); }
    }
    this.ballPower = Math.max(0, this.ballPower - dt * 1.2);
    this.ballMat.emissiveIntensity = this.ballPower * 1.2;
    const speed = Math.hypot(b.v[0], b.v[1], b.v[2]);
    if (this.trail.mesh.visible) {
      const camLocal = this.arena.worldToLocal(camera.getWorldPosition(new THREE.Vector3()));
      this.trail.update(bp, b.held != null ? 0 : speed, camLocal, this.ballPower > 0.1);
    }
    this.blob.visible = this.quality === 'low' || this.passthrough;
    this.blob.position.x = bp.x; this.blob.position.z = bp.z;
    const bs = Math.max(0.2, 1 - bp.y / 6); this.blob.scale.setScalar(bs); this.blob.material.opacity = 0.45 * bs;

    // landing marker
    const lp = showMarker && view.state === 'rally' ? view.landingPoint() : null;
    if (lp) { this.marker.visible = true; this.marker.position.x = lp[0]; this.marker.position.z = lp[2]; const s = 1 + Math.sin(performance.now() / 120) * 0.12; this.marker.scale.setScalar(s); }
    else this.marker.visible = false;

    // net wobble
    if (this.netWobble > 0) { this.netWobble = Math.max(0, this.netWobble - dt * 2.5); this.net.children.forEach((m) => { if (m.geometry?.type === 'PlaneGeometry') m.position.z = Math.sin(performance.now() / 30) * 0.06 * this.netWobble; }); }

    for (const r of this.ringPool) {
      if (!r.visible) continue;
      const u = r.userData; u.life -= dt;
      if (u.life <= 0) { r.visible = false; continue; }
      const f = 1 - u.life / u.max;
      r.scale.setScalar(0.05 + f * u.grow); r.material.opacity = 1 - f;
    }
    this.sparks.update(dt); this.confetti.update(dt);
    // crowd bounce
    if (this.stadium?.visible && (this.cheer > 0 || this.cheerWas)) {
      this.cheer = Math.max(0, this.cheer - dt * 0.6); this.cheerWas = this.cheer > 0;
      const t = performance.now() / 1000, m = new THREE.Matrix4();
      for (let i = 0; i < this.crowdBase.length; i += 1) {
        const p = this.crowdBase[i];
        const hop = this.cheer > 0 ? Math.max(0, Math.sin(t * 9 + i * 1.7)) * 0.25 * Math.min(1, this.cheer) : 0;
        m.makeTranslation(p.x, p.y + hop, p.z); this.crowd.setMatrixAt(i, m);
      }
      this.crowd.instanceMatrix.needsUpdate = true;
    }
  }
}

export { FPArms };
