// Camera + AR helpers.
//  - CameraFeed: the phone's real back camera (getUserMedia, facingMode "environment").
//  - Gyro: 3-DoF look-around from the gyroscope, so the virtual court stays put while you turn the phone.
//  - XR: WebXR "immersive-ar" with hit-testing for real floor placement (Chrome on ARCore Android phones).
import * as THREE from 'three';

export class CameraFeed {
  constructor(video) { this.video = video; this.stream = null; this.error = null; this.label = ''; }
  get active() { return !!this.stream; }
  // Where the page is running decides whether a camera is possible at all.
  static framed() { try { return window.self !== window.top; } catch { return true; } }
  static environmentProblem({ includeFrame = false } = {}) {
    if (includeFrame && CameraFeed.framed()) return 'The camera is blocked because the game is open inside a preview/app window. Open the game directly in Chrome (Android) or Safari (iPhone) – e.g. host the file and open its https:// link – then tap USE BACK CAMERA again.';
    if (!window.isSecureContext) return 'The camera only works on a secure page (https://). Open the game from an https:// link (see “Run on your phone”), not http:// or a local file.';
    if (!navigator.mediaDevices?.getUserMedia) return location.protocol === 'file:' ? 'This browser does not allow the camera for files opened from storage. Host the HTML file and open its https:// link instead.' : 'This browser has no camera support. Use Chrome or Safari.';
    return null;
  }

  async start(res = '720') {
    if (this.stream) return true;
    if (this.starting) return this.starting;            // ignore double taps
    this.starting = this._start(res).finally(() => { this.starting = null; });
    return this.starting;
  }

  async _start(res) {
    const problem = CameraFeed.environmentProblem();
    if (problem) { this.error = CameraFeed.framed() ? CameraFeed.environmentProblem({ includeFrame: true }) : problem; return false; }
    const h = Number(res), w = Math.round(h * 16 / 9);
    const attempts = [
      { facingMode: { ideal: 'environment' }, width: { ideal: w }, height: { ideal: h } },
      { facingMode: 'environment' },
      true, // any camera – some phones/browsers reject the constraints above
    ];
    let lastErr = null;
    for (const video of attempts) {
      try {
        this.stream = await withTimeout(navigator.mediaDevices.getUserMedia({ audio: false, video }), 20000);
        break;
      } catch (e) {
        lastErr = e;
        if (e.name === 'NotAllowedError' || e.name === 'SecurityError' || e.name === 'TimeoutError') break; // retrying won't help
      }
    }
    if (!this.stream) {
      // inside an app preview / iframe the browser usually refuses the camera outright
      this.error = CameraFeed.framed() && ['NotAllowedError', 'SecurityError'].includes(lastErr?.name) ? CameraFeed.environmentProblem({ includeFrame: true }) : describe(lastErr);
      return false;
    }
    const track = this.stream.getVideoTracks()[0];
    this.label = track?.label || 'camera';
    this.facing = track?.getSettings?.().facingMode || 'environment';
    track?.addEventListener('ended', () => { this.stream = null; this.onEnded?.(); });
    const v = this.video;
    v.muted = true; v.defaultMuted = true; v.playsInline = true;
    v.setAttribute('playsinline', ''); v.setAttribute('muted', ''); v.setAttribute('autoplay', '');
    v.srcObject = this.stream;
    // never wait for play() – on iOS it can stay pending while the video is hidden
    const p = v.play(); if (p?.catch) p.catch(() => {});
    this.error = null;
    return true;
  }
  // call from any later tap: restarts playback if the browser paused it
  resume() { if (this.stream && this.video.paused) { const p = this.video.play(); if (p?.catch) p.catch(() => {}); } }

  stop() {
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null; this.video.srcObject = null;
  }
}

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => { const e = new Error('timeout'); e.name = 'TimeoutError'; rej(e); }, ms))]);
}
function describe(e) {
  switch (e?.name) {
    case 'NotAllowedError': case 'SecurityError':
      return 'Camera permission was refused. Tap the lock/ⓘ icon next to the address bar → Permissions → Camera → Allow, then reload and tap USE BACK CAMERA.';
    case 'NotFoundError': case 'OverconstrainedError': return 'No usable camera was found on this device.';
    case 'NotReadableError': case 'AbortError': return 'The camera is busy. Close other apps that use the camera (or other browser tabs) and try again.';
    case 'TimeoutError': return 'No answer to the camera permission request. Tap USE BACK CAMERA again and choose “Allow”.';
    default: return 'Could not open the camera' + (e?.message ? ': ' + e.message : '.');
  }
}

export async function cameraPermissionState() {
  try { const p = await navigator.permissions.query({ name: 'camera' }); return p.state; } catch { return 'unknown'; }
}

// ---- gyroscope look-around ----
const zee = new THREE.Vector3(0, 0, 1);
const q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // camera looks out the back of the device
export class Gyro {
  constructor() { this.q = new THREE.Quaternion(); this.base = null; this.has = false; this.on = this.on.bind(this); }
  async enable() {
    if (typeof DeviceOrientationEvent === 'undefined') return false;
    if (typeof DeviceOrientationEvent.requestPermission === 'function') {
      try { if ((await DeviceOrientationEvent.requestPermission()) !== 'granted') return false; } catch { return false; }
    }
    window.addEventListener('deviceorientation', this.on);
    return true;
  }
  listen() { window.removeEventListener('deviceorientation', this.on); window.addEventListener('deviceorientation', this.on); }
  disable() { window.removeEventListener('deviceorientation', this.on); this.has = false; this.base = null; }
  on(e) {
    if (e.alpha == null) return;
    const d = THREE.MathUtils.DEG2RAD;
    const orient = (screen.orientation?.angle ?? window.orientation ?? 0) * d;
    const eu = new THREE.Euler(e.beta * d, e.alpha * d, -e.gamma * d, 'YXZ');
    this.q.setFromEuler(eu).multiply(q1).multiply(new THREE.Quaternion().setFromAxisAngle(zee, -orient));
    this.has = true;
    if (!this.base) this.calibrate();
  }
  calibrate() { this.base = this.q.clone().invert(); this.baseYaw = Gyro.yaw(this.q); }
  // compass-style yaw of where the back camera points (0 = calibrated forward, + = turned right)
  static yaw(q) {
    const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y));
    return Math.atan2(fx, -fz);
  }
  // the phone's real orientation (true tilt from gravity), with the starting direction turned to face −z
  leveled(out = new THREE.Quaternion()) {
    if (!this.has || this.baseYaw == null) return out.identity();
    return out.setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.baseYaw).multiply(this.q);
  }
  yawDelta() { return this.has && this.baseYaw != null ? Gyro.yaw(this.q) - this.baseYaw : 0; }
  // rotation of the phone since calibration
  delta(out = new THREE.Quaternion()) { return this.base ? out.copy(this.base).multiply(this.q) : out.identity(); }
}

// ---- WebXR immersive AR ----
export async function xrSupported() {
  try { return !!navigator.xr && await navigator.xr.isSessionSupported('immersive-ar'); } catch { return false; }
}

export class XRPlacement {
  constructor(renderer, scene, arena) {
    this.r = renderer; this.scene = scene; this.arena = arena;
    this.session = null; this.source = null; this.placed = false; this.lastHit = null;
    this.reticle = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.16, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffd21f }));
    this.reticle.matrixAutoUpdate = false; this.reticle.visible = false; scene.add(this.reticle);
    // court outline preview on the reticle
    const outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(9, 18).rotateX(-Math.PI / 2)), new THREE.LineBasicMaterial({ color: 0xffffff }));
    this.preview = outline; this.reticle.add(outline);
  }
  async start(overlayRoot, scale) {
    this.scale = scale;
    const session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test'], optionalFeatures: ['dom-overlay', 'local-floor'], domOverlay: { root: overlayRoot },
    });
    this.session = session;
    this.r.xr.setReferenceSpaceType('local');
    await this.r.xr.setSession(session);
    const viewer = await session.requestReferenceSpace('viewer');
    this.source = await session.requestHitTestSource({ space: viewer });
    this.placed = false; this.arena.visible = false;
    this.preview.scale.setScalar(scale);
    overlayRoot.addEventListener('beforexrselect', (e) => e.preventDefault());
    session.addEventListener('end', () => { this.session = null; this.source = null; this.reticle.visible = false; this.arena.visible = true; this.onEnd?.(); });
    return session;
  }
  frame(frame) {
    if (!frame || !this.source) return;
    // where the phone is in the room (6-DoF tracking)
    const vp = frame.getViewerPose(this.r.xr.getReferenceSpace());
    if (vp) {
      const p = vp.transform.position, o = vp.transform.orientation, now = performance.now() / 1000;
      if (this.viewer && now > this.viewer.t) this.vy = (p.y - this.viewer.y) / (now - this.viewer.t);
      this.viewer = { x: p.x, y: p.y, z: p.z, t: now };
      this.viewerQ = new THREE.Quaternion(o.x, o.y, o.z, o.w);
    }
    const res = frame.getHitTestResults(this.source);
    const ref = this.r.xr.getReferenceSpace();
    if (res.length) {
      const pose = res[0].getPose(ref);
      this.reticle.visible = !this.placed; this.reticle.matrix.fromArray(pose.transform.matrix);
      this.lastHit = pose.transform;
    } else this.reticle.visible = false;
  }
  // put the court where the reticle is, net facing across the view
  place(camera) {
    if (!this.lastHit) return false;
    const p = this.lastHit.position;
    this.floorY = p.y; this.lastV = this.viewer ? { ...this.viewer } : null;
    this.arena.position.set(p.x, p.y, p.z);
    const cam = new THREE.Vector3(); camera.getWorldPosition(cam);
    const yaw = Math.atan2(cam.x - p.x, cam.z - p.z);
    this.arena.rotation.set(0, yaw, 0);
    this.arena.scale.setScalar(this.scale);
    this.arena.visible = true; this.placed = true; this.reticle.visible = false;
    return true;
  }
  // BODY MODE: how far the phone moved since the last frame, in court coordinates (metres)
  bodyDelta() {
    if (!this.placed || !this.viewer || !this.lastV) { this.lastV = this.viewer ? { ...this.viewer } : null; return [0, 0]; }
    const dx = this.viewer.x - this.lastV.x, dz = this.viewer.z - this.lastV.z;
    this.lastV = { ...this.viewer };
    const yaw = this.arena.rotation.y, c = Math.cos(-yaw), s = Math.sin(-yaw);
    return [dx * c + dz * s, -dx * s + dz * c];   // rotate into the court's frame
  }
  // keep the player's court position directly under the phone; sink the world when the player jumps
  follow(px, py, pz) {
    if (!this.placed || !this.viewer) return;
    const yaw = this.arena.rotation.y, c = Math.cos(yaw), s = Math.sin(yaw);
    this.arena.position.set(this.viewer.x - (px * c + pz * s), this.floorY - py, this.viewer.z - (-px * s + pz * c));
  }
  // BODY MODE with a play area: the START mark is where you stood when placing the court,
  // facing the net. Returns [right, forward] metres from it.
  setStart() {
    if (!this.viewer || !this.lastHit) return false;
    const h = this.lastHit.position;
    let fx = h.x - this.viewer.x, fz = h.z - this.viewer.z; const n = Math.hypot(fx, fz) || 1;
    this.fwd = [fx / n, fz / n]; this.origin = [this.viewer.x, this.viewer.z];
    return true;
  }
  relative() {
    if (!this.viewer || !this.origin) return [0, 0];
    const vx = this.viewer.x - this.origin[0], vz = this.viewer.z - this.origin[1];
    const [fx, fz] = this.fwd;
    return [vx * -fz + vz * fx, vx * fx + vz * fz];
  }
  physicalJump() { return this.vy > 1.1; }
  unplace() { this.placed = false; this.arena.visible = false; }
  end() { this.session?.end(); }
}
