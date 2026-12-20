// Ball physics: gravity, quadratic air drag, Magnus force from spin, spin decay.
import { G, DRAG_K, MAGNUS_K, SPIN_DECAY, BALL_R, PHYS_DT } from './constants.js';

export const v3 = (x = 0, y = 0, z = 0) => [x, y, z];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;

export function accel(v, w, out) {
  const sp = Math.hypot(v[0], v[1], v[2]);
  // w x v
  const cx = w[1] * v[2] - w[2] * v[1];
  const cy = w[2] * v[0] - w[0] * v[2];
  const cz = w[0] * v[1] - w[1] * v[0];
  out[0] = -DRAG_K * sp * v[0] + MAGNUS_K * cx;
  out[1] = -G - DRAG_K * sp * v[1] + MAGNUS_K * cy;
  out[2] = -DRAG_K * sp * v[2] + MAGNUS_K * cz;
  return out;
}

const _a = [0, 0, 0];
// semi-implicit Euler, in place
export function integrate(p, v, w, dt) {
  accel(v, w, _a);
  v[0] += _a[0] * dt; v[1] += _a[1] * dt; v[2] += _a[2] * dt;
  p[0] += v[0] * dt; p[1] += v[1] * dt; p[2] += v[2] * dt;
  const k = 1 - SPIN_DECAY * dt;
  w[0] *= k; w[1] *= k; w[2] *= k;
}

// Simulate a free flight (no collisions) for time T, return end position.
export function simulate(p0, v0, w0, T, dt = PHYS_DT) {
  const p = p0.slice(), v = v0.slice(), w = w0.slice();
  const n = Math.max(1, Math.round(T / dt));
  const h = T / n;
  for (let i = 0; i < n; i++) integrate(p, v, w, h);
  return p;
}

// Find a launch velocity so that the ball reaches `target` after time T,
// taking drag and spin into account (shooting method).
export function solveLaunch(p0, target, T, w = [0, 0, 0]) {
  const v = [
    (target[0] - p0[0]) / T,
    (target[1] - p0[1] + 0.5 * G * T * T) / T,
    (target[2] - p0[2]) / T,
  ];
  for (let i = 0; i < 8; i++) {
    const e = simulate(p0, v, w, T, 1 / 90);
    const ex = target[0] - e[0], ey = target[1] - e[1], ez = target[2] - e[2];
    if (Math.abs(ex) + Math.abs(ey) + Math.abs(ez) < 0.02) break;
    v[0] += (ex / T) * 1.15; v[1] += (ey / T) * 1.15; v[2] += (ez / T) * 1.15;
  }
  return v;
}

// Step a copy of the ball forward until cb returns truthy or the ball hits the floor.
// cb(t, p, v) -> boolean. Returns {t, p, v, ground} or null.
export function predict(p0, v0, w0, maxT, cb, dt = 1 / 60) {
  const p = p0.slice(), v = v0.slice(), w = w0.slice();
  for (let t = 0; t <= maxT; t += dt) {
    if (cb && cb(t, p, v)) return { t, p: p.slice(), v: v.slice(), ground: false };
    if (p[1] <= BALL_R && v[1] < 0) return { t, p: p.slice(), v: v.slice(), ground: true };
    integrate(p, v, w, dt);
  }
  return null;
}

// Height of the ball when it crosses the plane z = 0 along a free flight (or null).
export function netCrossHeight(p0, v0, w0, maxT = 3) {
  let prevZ = p0[2];
  const r = predict(p0, v0, w0, maxT, (t, p) => {
    const c = (prevZ > 0) !== (p[2] > 0) && t > 0;
    prevZ = p[2];
    return c;
  }, 1 / 240);
  return r && !r.ground ? r.p : null;
}

// Topspin axis for a horizontal travel direction (gives a downward Magnus force).
export function topspin(v, amount) {
  const h = Math.hypot(v[0], v[2]) || 1;
  return [(v[2] / h) * amount, 0, (-v[0] / h) * amount];
}

// tiny seeded RNG so tests are reproducible
export function makeRng(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}
