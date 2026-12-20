// Camera-based movement tracking – used when the motion sensors give no data.
// Every frame the camera picture is shrunk to a tiny grey image and compared with the previous one
// to find how far the whole picture shifted (global image motion).
//   - Walking makes the picture bob up and down once per step  → steps / running cadence
//   - Turning makes the picture slide sideways                  → which way you face
// No pixels ever leave the phone.

// Pure image-shift estimator (testable in Node)
export class FlowEstimator {
  constructor(w = 64, h = 48, r = 7) { this.w = w; this.h = h; this.r = r; this.prev = null; this.lastS = [0, 0]; this.age = 0; }
  // gray: Uint8Array/Float32Array of w*h luminance values. Returns picture shift in pixels.
  push(gray) {
    const { w, h, r } = this;
    const cur = Float32Array.from(gray);
    // remove overall brightness so auto-exposure changes don't look like motion
    let mean = 0; for (let i = 0; i < cur.length; i++) mean += cur[i]; mean /= cur.length;
    let vari = 0; for (let i = 0; i < cur.length; i++) { cur[i] -= mean; vari += cur[i] * cur[i]; }
    const contrast = Math.sqrt(vari / cur.length);
    // compare with a reference frame (not just the previous one) so slow, sub-pixel motion adds up accurately
    const prev = this.prev;
    if (!prev || contrast < 4) { this.prev = cur; this.lastS = [0, 0]; this.age = 0; return { dx: 0, dy: 0, ok: false, contrast }; }
    const S = 2 * r + 1, sad = new Float32Array(S * S);
    let best = Infinity, bx = 0, by = 0, total = 0;
    for (let sy = -r; sy <= r; sy++) for (let sx = -r; sx <= r; sx++) {
      let s = 0;
      for (let y = r; y < h - r; y += 1) {
        const ro = y * w, rp = (y - sy) * w - sx;
        for (let x = r; x < w - r; x += 1) s += Math.abs(cur[ro + x] - prev[rp + x]);
      }
      sad[(sy + r) * S + (sx + r)] = s; total += s;
      if (s < best) { best = s; bx = sx; by = sy; }
    }
    // sub-pixel refinement with a parabola through the neighbours
    const at = (x, y) => sad[(y + r) * S + (x + r)];
    let fx = bx, fy = by;
    if (bx > -r && bx < r) { const a = at(bx - 1, by), c = at(bx + 1, by), d = a + c - 2 * best; if (d > 0) fx += (a - c) / (2 * d); }
    if (by > -r && by < r) { const a = at(bx, by - 1), c = at(bx, by + 1), d = a + c - 2 * best; if (d > 0) fy += (a - c) / (2 * d); }
    const distinct = best < (total / (S * S)) * 0.8; // a clear best match, not a blank wall
    if (!distinct) { this.prev = cur; this.lastS = [0, 0]; this.age = 0; return { dx: 0, dy: 0, ok: false, contrast }; }
    const dx = fx - this.lastS[0], dy = fy - this.lastS[1];
    this.lastS = [fx, fy]; this.age++;
    // new reference frame once the picture has moved a few pixels (or after a while, for lighting changes)
    if (Math.abs(fx) > 3.5 || Math.abs(fy) > 3.5 || this.age > 20) { this.prev = cur; this.lastS = [0, 0]; this.age = 0; }
    return { dx, dy, ok: true, contrast };
  }
}

// Steps from the up-down bob of the picture (pure, testable)
export class BobStepDetector {
  constructor() { this.pos = 0; this.base = 0; this.state = 'down'; this.lastStep = -9; this.cadence = 0; this.amp = 0; }
  push(dy, t, dt) {
    this.pos += dy;
    this.base += (this.pos - this.base) * Math.min(1, dt * 2.2);   // remove slow drift (tilting the phone)
    const v = this.pos - this.base;
    this.amp = Math.max(this.amp * (1 - dt * 0.5), Math.abs(v));
    const thr = Math.max(0.8, this.amp * 0.35);
    let step = false;
    if (this.state === 'down' && v > thr) {
      this.state = 'up';
      const gap = t - this.lastStep;
      if (gap > 0.22) {
        step = true;
        const c = gap < 1.5 ? 1 / gap : 1.6;
        this.cadence = this.cadence ? this.cadence * 0.5 + c * 0.5 : c;
        this.lastStep = t;
      }
    } else if (this.state === 'up' && v < -thr * 0.5) this.state = 'down';
    if (t - this.lastStep > 1.3) this.cadence = 0;
    return step;
  }
}

export class CameraMotion {
  constructor(video, hfovDeg = 65) {
    this.video = video; this.flow = new FlowEstimator(); this.det = new BobStepDetector();
    this.c = document.createElement('canvas'); this.c.width = 64; this.c.height = 48;
    this.x = this.c.getContext('2d', { willReadFrequently: true });
    this.radPerPx = (hfovDeg * Math.PI / 180) / 64;
    this.yaw = 0; this.queue = 0; this.stride = 0.7; this.lastOk = 0; this.lastT = 0; this.lastTime = -1; this.steps = 0;
  }
  get receiving() { return performance.now() - this.lastOk < 1500; }
  // analyse every camera frame as it arrives, independent of the game's frame rate
  start() {
    if (this.running) return; this.running = true;
    const v = this.video;
    if (v.requestVideoFrameCallback) {
      const loop = () => { if (!this.running) return; this.sample(); v.requestVideoFrameCallback(loop); };
      v.requestVideoFrameCallback(loop);
    } else this.timer = setInterval(() => this.sample(), 1000 / 30);
  }
  stop() { this.running = false; clearInterval(this.timer); }
  reset() { this.yaw = 0; this.queue = 0; this.flow.prev = null; this.flow.lastS = [0, 0]; }
  sample() {
    const v = this.video;
    if (!v || v.readyState < 2 || !v.videoWidth) return;
    if (v.currentTime === this.lastTime) return; // no new camera frame yet
    this.lastTime = v.currentTime;
    const now = performance.now() / 1000, dt = this.lastT ? Math.min(0.2, now - this.lastT) : 1 / 30;
    this.lastT = now;
    this.x.drawImage(v, 0, 0, 64, 48);
    const d = this.x.getImageData(0, 0, 64, 48).data;
    const g = new Uint8Array(64 * 48);
    for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
    const f = this.flow.push(g);
    if (!f.ok) return;
    this.lastOk = performance.now();
    // turning right slides the picture left
    this.yaw -= f.dx * this.radPerPx;
    if (this.det.push(f.dy, now, dt)) {
      this.steps++;
      const run = this.det.cadence > 2.3 ? 1.35 : this.det.cadence > 1.8 ? 1.15 : 1;
      this.queue = Math.min(this.queue + this.stride * run, 2.5); // real metres
    }
  }
  update(dt) {
    if (!this.running) this.sample();
    if (this.queue <= 0) return 0;
    const speed = Math.max(1.2, Math.min(7, this.stride * Math.max(1.6, this.det.cadence) * 1.2)); // real m/s
    const d = Math.min(this.queue, speed * dt);
    this.queue -= d;
    return d;
  }
  heading() { return [Math.sin(this.yaw), Math.cos(this.yaw)]; }
}
