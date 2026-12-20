// Procedurally built and animated human volleyball player.
import * as THREE from 'three';

const cap = (r, l, mat) => { const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, l, 4, 10), mat); m.castShadow = true; return m; };

export const TEAM_COLORS = [
  { jersey: 0x1f6fff, trim: 0xffd21f, shorts: 0x10224a, number: '#ffd21f' },
  { jersey: 0xff3b3b, trim: 0xffffff, shorts: 0x3a0d12, number: '#ffffff' },
];
const SKINS = [0xf1c27d, 0xc68642, 0x8d5524, 0xe0ac69, 0xffdbac];
const HAIR = [0x2b1b0e, 0x111111, 0x6b3e1d, 0xd9b26b];

function numberTexture(n, color) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = color; x.font = 'bold 88px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(String(n), 64, 70);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function nameSprite(text, color) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const x = c.getContext('2d');
  x.fillStyle = 'rgba(8,14,30,0.65)'; x.beginPath(); x.roundRect(4, 8, 248, 48, 24); x.fill();
  x.fillStyle = color; x.font = 'bold 30px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text.slice(0, 14), 128, 33);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.scale.set(0.9, 0.225, 1); s.renderOrder = 10;
  return s;
}

export class Character {
  constructor({ team = 0, number = 7, seed = 1, name = '' } = {}) {
    const col = TEAM_COLORS[team];
    const skin = new THREE.MeshStandardMaterial({ color: SKINS[seed % SKINS.length], roughness: 0.7 });
    const jersey = new THREE.MeshStandardMaterial({ color: col.jersey, roughness: 0.55 });
    const trim = new THREE.MeshStandardMaterial({ color: col.trim, roughness: 0.5 });
    const shorts = new THREE.MeshStandardMaterial({ color: col.shorts, roughness: 0.8 });
    const shoe = new THREE.MeshStandardMaterial({ color: 0xf4f4f4, roughness: 0.6 });
    const hair = new THREE.MeshStandardMaterial({ color: HAIR[seed % HAIR.length], roughness: 0.9 });

    const root = this.group = new THREE.Group();
    const hips = this.hips = new THREE.Group(); hips.position.y = 0.98; root.add(hips);
    const pelvis = cap(0.15, 0.14, shorts); pelvis.rotation.z = Math.PI / 2; hips.add(pelvis);
    const spine = this.spine = new THREE.Group(); hips.add(spine);
    const torso = cap(0.17, 0.34, jersey); torso.position.y = 0.3; torso.scale.set(1.1, 1, 0.75); spine.add(torso);
    const num = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2), new THREE.MeshBasicMaterial({ map: numberTexture(number, col.number), transparent: true }));
    num.position.set(0, 0.33, -0.135); num.rotation.y = Math.PI; spine.add(num);
    const num2 = num.clone(); num2.position.z = 0.135; num2.rotation.y = 0; num2.scale.setScalar(0.6); num2.position.y = 0.38; spine.add(num2);
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.018, 6, 16), trim); collar.rotation.x = Math.PI / 2; collar.position.y = 0.57; spine.add(collar);
    const chest = this.chest = new THREE.Group(); chest.position.y = 0.5; spine.add(chest);
    const neck = this.neck = new THREE.Group(); neck.position.y = 0.1; chest.add(neck);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 12), skin); head.position.y = 0.15; head.scale.set(0.92, 1.08, 1); head.castShadow = true; neck.add(head);
    const hairM = new THREE.Mesh(new THREE.SphereGeometry(0.122, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), hair); hairM.position.y = 0.17; hairM.rotation.x = -0.25; neck.add(hairM);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.112, 0.014, 6, 20), trim); band.position.y = 0.2; band.rotation.x = Math.PI / 2 - 0.15; neck.add(band);
    // eyes so the face direction reads at a distance
    for (const sx of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.014, 6, 6), new THREE.MeshBasicMaterial({ color: 0x111111 })); e.position.set(sx * 0.04, 0.17, 0.1); neck.add(e); }

    const arm = (sx) => {
      const sh = new THREE.Group(); sh.position.set(sx * 0.23, 0.02, 0); chest.add(sh);
      const sleeve = cap(0.062, 0.08, jersey); sleeve.position.y = -0.05; sh.add(sleeve);
      const up = cap(0.05, 0.2, skin); up.position.y = -0.15; sh.add(up);
      const el = new THREE.Group(); el.position.y = -0.29; sh.add(el);
      const fo = cap(0.045, 0.2, skin); fo.position.y = -0.13; el.add(fo);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.052, 10, 8), skin); hand.position.y = -0.28; hand.scale.set(0.8, 1.15, 0.55); hand.castShadow = true; el.add(hand);
      return { sh, el, hand };
    };
    this.lArm = arm(1); this.rArm = arm(-1);
    const leg = (sx) => {
      const hip = new THREE.Group(); hip.position.set(sx * 0.1, -0.05, 0); hips.add(hip);
      const th = cap(0.078, 0.28, shorts); th.position.y = -0.12; th.scale.set(1, 0.6, 1); hip.add(th);
      const thigh = cap(0.072, 0.26, skin); thigh.position.y = -0.27; hip.add(thigh);
      const kn = new THREE.Group(); kn.position.y = -0.45; hip.add(kn);
      const pad = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshStandardMaterial({ color: 0x222222 })); pad.position.set(0, 0, 0.03); pad.scale.set(1, 0.8, 0.8); kn.add(pad);
      const shin = cap(0.058, 0.3, skin); shin.position.y = -0.22; kn.add(shin);
      const sock = cap(0.06, 0.08, shoe); sock.position.y = -0.36; kn.add(sock);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.07, 0.25), shoe); foot.position.set(0, -0.46, 0.05); foot.castShadow = true; kn.add(foot);
      return { hip, kn };
    };
    this.lLeg = leg(1); this.rLeg = leg(-1);
    if (name) { this.label = nameSprite(name, team === 0 ? '#ffd21f' : '#ffffff'); this.label.position.y = 2.15; root.add(this.label); }

    this.cur = {}; this.t = 0;
  }

  // joint target angles for each animation state
  pose(anim, t) {
    const P = {
      spine: 0.3, neck: -0.15, hipsY: -0.1,
      lSh: [-0.6, 0.15], rSh: [-0.6, -0.15], lEl: -0.6, rEl: -0.6,
      lHip: -0.45, rHip: -0.45, lKn: 0.6, rKn: 0.6, hop: 0,
    };
    switch (anim) {
      case 'run': {
        const ph = t * 11, s = Math.sin(ph);
        P.spine = 0.3; P.lHip = -0.25 + s * 0.75; P.rHip = -0.25 - s * 0.75;
        P.lKn = 0.5 + Math.max(0, -s) * 0.9; P.rKn = 0.5 + Math.max(0, s) * 0.9;
        P.lSh = [-0.3 - s * 0.6, 0.1]; P.rSh = [-0.3 + s * 0.6, -0.1]; P.lEl = P.rEl = -1.1; P.hipsY = -0.06 + Math.abs(Math.cos(ph)) * 0.04;
        break;
      }
      case 'jump': P.spine = 0.05; P.lSh = [-2.5, 0.3]; P.rSh = [-2.5, -0.3]; P.lEl = P.rEl = -0.3; P.lHip = P.rHip = -0.15; P.lKn = P.rKn = 0.35; P.hipsY = 0; P.neck = -0.3; break;
      case 'land': P.spine = 0.55; P.lHip = P.rHip = -0.9; P.lKn = P.rKn = 1.2; P.hipsY = -0.28; P.lSh = [-0.3, 0.3]; P.rSh = [-0.3, -0.3]; break;
      case 'pass': P.spine = 0.5; P.lSh = [-1.0, -0.32]; P.rSh = [-1.0, 0.32]; P.lEl = P.rEl = 0; P.lHip = P.rHip = -0.8; P.lKn = P.rKn = 1.0; P.hipsY = -0.24; P.neck = 0.1; break;
      case 'set': P.spine = -0.1; P.neck = -0.45; P.lSh = [-2.75, 0.35]; P.rSh = [-2.75, -0.35]; P.lEl = P.rEl = -1.3; P.lHip = P.rHip = -0.2; P.lKn = P.rKn = 0.35; P.hipsY = -0.04; break;
      case 'spike': case 'serveOver': P.spine = -0.25; P.neck = -0.4; P.lSh = [-2.4, 0.2]; P.rSh = [-2.9, -0.6]; P.lEl = -0.3; P.rEl = -1.9; P.lHip = -0.4; P.rHip = -0.1; P.lKn = 0.6; P.rKn = 0.3; P.hipsY = 0; break;
      case 'swing': P.spine = 0.55; P.neck = 0; P.lSh = [-0.6, 0.3]; P.rSh = [-0.5, 0.2]; P.lEl = -0.9; P.rEl = 0; P.lHip = P.rHip = -0.5; P.lKn = P.rKn = 0.7; P.hipsY = 0; break;
      case 'hitL': P.spine = 0.1; P.neck = -0.3; P.lSh = [-2.3, 0.35]; P.lEl = -0.15; P.rSh = [-0.5, -0.2]; P.rEl = -0.7; P.lHip = -0.4; P.rHip = -0.2; P.lKn = 0.5; P.rKn = 0.4; P.hipsY = -0.05; break;
      case 'hitR': P.spine = 0.1; P.neck = -0.3; P.rSh = [-2.3, -0.35]; P.rEl = -0.15; P.lSh = [-0.5, 0.2]; P.lEl = -0.7; P.lHip = -0.2; P.rHip = -0.4; P.lKn = 0.4; P.rKn = 0.5; P.hipsY = -0.05; break;
      case 'block': P.spine = -0.05; P.neck = -0.25; P.lSh = [-3.0, 0.12]; P.rSh = [-3.0, -0.12]; P.lEl = P.rEl = 0; P.lHip = P.rHip = -0.1; P.lKn = P.rKn = 0.2; P.hipsY = 0; break;
      case 'serveUnder': P.spine = 0.45; P.lSh = [-1.1, 0.1]; P.rSh = [0.9, -0.1]; P.lEl = -0.3; P.rEl = 0; P.lHip = -0.6; P.rHip = 0; P.lKn = 0.6; P.rKn = 0.3; break;
      case 'swingUnder': P.spine = 0.3; P.lSh = [-0.4, 0.2]; P.rSh = [-1.6, -0.1]; P.lEl = -0.4; P.rEl = 0; break;
      case 'holdBall': P.spine = 0.1; P.lSh = [-1.2, -0.2]; P.lEl = -0.6; P.rSh = [-0.2, -0.1]; P.rEl = -0.3; P.lHip = P.rHip = -0.15; P.lKn = P.rKn = 0.25; P.hipsY = -0.02; break;
      case 'toss': case 'throw': P.spine = -0.1; P.neck = -0.4; P.lSh = [-2.8, 0.1]; P.lEl = 0; P.rSh = [-1.4, -0.3]; P.rEl = -1.4; P.lHip = P.rHip = -0.2; P.lKn = P.rKn = 0.35; P.hipsY = -0.03; break;
      case 'celebrate': {
        const w = Math.sin(t * 9) * 0.5;
        P.spine = -0.1; P.neck = -0.3; P.lSh = [-2.9, 0.5 + w]; P.rSh = [-2.9, -0.5 + w]; P.lEl = P.rEl = -0.2;
        P.lHip = P.rHip = -0.2; P.lKn = P.rKn = 0.3; P.hipsY = 0; P.hop = Math.abs(Math.sin(t * 6)) * 0.22;
        break;
      }
      case 'sad': P.spine = 0.45; P.neck = 0.55; P.lSh = [0.05, 0.05]; P.rSh = [0.05, -0.05]; P.lEl = P.rEl = -0.1; P.lHip = P.rHip = -0.15; P.lKn = P.rKn = 0.2; P.hipsY = -0.02; break;
      case 'idle': P.spine = 0.05; P.neck = 0; P.lSh = [0, 0.1]; P.rSh = [0, -0.1]; P.lEl = P.rEl = -0.2; P.lHip = P.rHip = 0; P.lKn = P.rKn = 0.05; P.hipsY = 0; P.neck = Math.sin(t) * 0.1; break;
      default: { const b = Math.sin(t * 4) * 0.03; P.hipsY += b; }
    }
    return P;
  }

  animate(anim, animT, dt) {
    const P = this.pose(anim, animT);
    const fast = ['swing', 'swingUnder', 'pass', 'set', 'block', 'spike', 'toss', 'hitL', 'hitR'].includes(anim);
    const k = Math.min(1, dt * (fast ? 26 : 13));
    const c = this.cur;
    const L = (key, v) => { c[key] = c[key] === undefined ? v : c[key] + (v - c[key]) * k; return c[key]; };
    this.spine.rotation.x = L('spine', P.spine);
    this.neck.rotation.x = L('neck', P.neck);
    this.hips.position.y = 0.98 + L('hipsY', P.hipsY) + L('hop', P.hop);
    this.lArm.sh.rotation.x = L('lShX', P.lSh[0]); this.lArm.sh.rotation.z = L('lShZ', P.lSh[1]);
    this.rArm.sh.rotation.x = L('rShX', P.rSh[0]); this.rArm.sh.rotation.z = L('rShZ', P.rSh[1]);
    this.lArm.el.rotation.x = L('lEl', P.lEl); this.rArm.el.rotation.x = L('rEl', P.rEl);
    this.lLeg.hip.rotation.x = L('lHip', P.lHip); this.rLeg.hip.rotation.x = L('rHip', P.rHip);
    this.lLeg.kn.rotation.x = L('lKn', P.lKn); this.rLeg.kn.rotation.x = L('rKn', P.rKn);
    // keep feet on the floor when crouching (legs ~0.97 m)
  }
}

// First-person arms attached to the camera
export class FPArms {
  constructor(team = 0) {
    const col = TEAM_COLORS[team];
    this.group = new THREE.Group();
    const skin = new THREE.MeshStandardMaterial({ color: 0xe0ac69, roughness: 0.65 });
    const sleeveM = new THREE.MeshStandardMaterial({ color: col.jersey, roughness: 0.55 });
    const mk = (sx) => {
      const piv = new THREE.Group(); piv.position.set(sx * 0.24, -0.25, 0.0); this.group.add(piv);
      const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.12, 4, 10), sleeveM); sleeve.rotation.x = Math.PI / 2; sleeve.position.z = -0.08; piv.add(sleeve);
      const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.042, 0.3, 4, 10), skin); fore.rotation.x = Math.PI / 2; fore.position.z = -0.3; piv.add(fore);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 10), skin); hand.scale.set(1.1, 0.6, 1.4); hand.position.z = -0.52; piv.add(hand);
      for (let i = 0; i < 4; i++) {
        const f = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, 0.05, 2, 6), skin);
        f.rotation.x = Math.PI / 2; f.position.set((i - 1.5) * 0.022 * sx, 0.005, -0.6); piv.add(f);
      }
      return piv;
    };
    this.L = mk(-1); this.R = mk(1); // L = screen-left
    this.cur = {};
  }
  animate(anim, t, dt) {
    // [pitch, yaw, roll] per arm, positive pitch raises the arm
    let L = [-0.12, 0.1, 0.15], R = [-0.12, -0.1, -0.15], dy = 0;
    switch (anim) {
      case 'run': { const s = Math.sin(t * 11); L = [-0.4 + s * 0.15, 0.15, 0]; R = [-0.4 - s * 0.15, -0.15, 0]; dy = Math.abs(s) * 0.015; break; }
      case 'pass': L = [-0.55, -0.38, 0.3]; R = [-0.55, 0.38, -0.3]; dy = -0.04; break;
      case 'set': L = [1.15, 0.28, 0.4]; R = [1.15, -0.28, -0.4]; break;
      case 'spike': case 'serveOver': L = [0.9, 0.2, 0]; R = [1.5, -0.35, -0.3]; break;
      case 'swing': L = [-0.2, 0.2, 0]; R = [-0.6, 0.3, 0.2]; break;
      case 'block': L = [1.35, 0.12, 0.1]; R = [1.35, -0.12, -0.1]; break;
      case 'hitL': L = [0.75, -0.25, 0.3]; R = [-0.5, -0.1, 0]; break;
      case 'hitR': R = [0.75, 0.25, -0.3]; L = [-0.5, 0.1, 0]; break;
      case 'jump': L = [0.5, 0.2, 0]; R = [0.5, -0.2, 0]; break;
      case 'holdBall': L = [-0.15, -0.12, 0.2]; R = [-0.6, -0.1, 0]; break;
      case 'toss': case 'throw': L = [1.0, -0.05, 0]; R = [-0.2, -0.2, 0]; break;
      case 'serveUnder': L = [-0.2, -0.1, 0]; R = [-1.0, -0.05, 0]; break;
      case 'swingUnder': L = [-0.4, 0.1, 0]; R = [0.3, 0.1, 0]; break;
      case 'celebrate': L = [1.3 + Math.sin(t * 9) * 0.2, 0.3, 0]; R = [1.3 - Math.sin(t * 9) * 0.2, -0.3, 0]; break;
      case 'sad': L = [-0.8, 0.1, 0]; R = [-0.8, -0.1, 0]; break;
      case 'land': L = [-0.6, 0.2, 0]; R = [-0.6, -0.2, 0]; dy = -0.03; break;
    }
    const fast = ['swing', 'swingUnder', 'pass', 'set', 'block', 'spike', 'hitL', 'hitR'].includes(anim);
    const k = Math.min(1, dt * (fast ? 28 : 12));
    const c = this.cur;
    const lp = (key, v) => { c[key] = c[key] === undefined ? v : c[key] + (v - c[key]) * k; return c[key]; };
    this.L.rotation.set(lp('lx', L[0]), lp('ly', L[1]), lp('lz', L[2]));
    this.R.rotation.set(lp('rx', R[0]), lp('ry', R[1]), lp('rz', R[2]));
    this.group.position.y = lp('dy', dy);
  }
}
