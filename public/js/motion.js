// Body movement for phones without positional AR tracking.
// The accelerometer detects your steps (walking or running) and physical jumps (free-fall);
// the gyroscope tells which way you are facing. Each step moves your player in that direction.

// Pure detector (no DOM) so it can be unit-tested with recorded/synthetic sensor data.
export class StepDetector {
  constructor() {
    this.g = 9.81;          // slowly-adapting gravity estimate
    this.state = 'low';
    this.lastStep = -9; this.lastJump = -9;
    this.cadence = 0;       // steps per second
    this.ff = 0;            // time spent in free-fall
    this.peak = 0;
  }
  // a: |accelerationIncludingGravity| in m/s², t: seconds, dt: seconds since previous sample
  push(a, t, dt) {
    this.g += (a - this.g) * Math.min(1, dt * 0.8);
    const d = a - this.g;
    const out = { step: false, jump: false, strength: 0 };
    // physical jump: the phone is weightless while you are in the air
    if (a < 3.2) {
      this.ff += dt;
      if (this.ff > 0.08 && t - this.lastJump > 0.7) { out.jump = true; this.lastJump = t; }
    } else this.ff = 0;
    // a step is a rising acceleration peak (heel strike), with hysteresis and a refractory period
    if (this.state === 'low' && d > 1.7) { this.state = 'high'; this.peak = d; }
    else if (this.state === 'high') {
      this.peak = Math.max(this.peak, d);
      if (d < 0.4) {
        this.state = 'low';
        const gap = t - this.lastStep;
        if (gap > 0.2 && t - this.lastJump > 0.4) {
          out.step = true; out.strength = this.peak;
          const c = gap < 1.5 ? 1 / gap : 1.6;
          this.cadence = this.cadence ? this.cadence * 0.5 + c * 0.5 : c;
          this.lastStep = t;
        }
      }
    }
    if (t - this.lastStep > 1.2) this.cadence = 0; // stopped
    return out;
  }
}

export class BodyMotion {
  constructor(gyro) {
    this.gyro = gyro; this.det = new StepDetector();
    this.queue = 0; this.jumpReq = false; this.on = false; this.stride = 0.7; this.steps = 0; this.last = 0;
    this.handler = (e) => this.onMotion(e);
  }
  // must be called from a tap (iOS asks for motion permission)
  async enable() {
    if (typeof DeviceMotionEvent === 'undefined') return false;
    if (typeof DeviceMotionEvent.requestPermission === 'function') {
      try { if ((await DeviceMotionEvent.requestPermission()) !== 'granted') return false; } catch { return false; }
    }
    if (!this.on) { window.addEventListener('devicemotion', this.handler); this.on = true; }
    return true;
  }
  listen() { if (!this.on) { window.addEventListener('devicemotion', this.handler); this.on = true; } }
  disable() { window.removeEventListener('devicemotion', this.handler); this.on = false; this.queue = 0; }
  get receiving() { return performance.now() - this.last < 1500; }
  onMotion(e) {
    const g = e.accelerationIncludingGravity;
    if (!g || g.x == null) return;
    const now = performance.now() / 1000;
    const dt = this.prevT ? Math.min(0.1, now - this.prevT) : 0.016;
    this.prevT = now; this.last = performance.now();
    const r = this.det.push(Math.hypot(g.x, g.y, g.z), now, dt);
    if (r.step) {
      this.steps++;
      // running = more steps per second and longer strides
      const run = this.det.cadence > 2.3 ? 1.35 : this.det.cadence > 1.8 ? 1.15 : 1;
      this.queue = Math.min(this.queue + this.stride * run, 2.5); // real metres
    }
    if (r.jump) this.jumpReq = true;
  }
  // distance to move this frame (court metres), released smoothly between steps
  update(dt) {
    if (this.queue <= 0) return 0;
    const speed = Math.max(1.2, Math.min(7, this.stride * Math.max(1.6, this.det.cadence) * 1.2)); // real m/s
    const d = Math.min(this.queue, speed * dt);
    this.queue -= d;
    return d;
  }
  consumeJump() { const j = this.jumpReq; this.jumpReq = false; return j; }
  // facing direction: [right, forward] (forward = towards the net) from the gyro's yaw change
  heading(yawDelta) { return [Math.sin(yawDelta), Math.cos(yawDelta)]; }
}
