// Maps your real play area onto your half of the court.
//   Real space:  rx = metres to the right of the START mark (−W/2 … +W/2)
//                rf = metres forward from the START mark      (0 … D)
//   START mark  = back-centre of your area  → just behind your baseline (you can serve from there)
//   front edge  = the net
//   side edges  = the side lines
export const COURT_BACK = 9.3;   // court distance from the net at the START mark (baseline is at 9.0)
export const COURT_FRONT = 0.6;  // closest to the net
export const COURT_HALF_W = 4.7; // side line 4.5 + a little room

export class PlayArea {
  constructor(width = 4, depth = 5) { this.set(width, depth); }
  set(width, depth) {
    this.W = Math.max(1, width); this.D = Math.max(1, depth);
    this.gx = (2 * COURT_HALF_W) / this.W;            // court metres per real metre, sideways
    this.gz = (COURT_BACK - COURT_FRONT) / this.D;    // court metres per real metre, forward/back
    return this;
  }
  clamp(rx, rf) {
    return [Math.max(-this.W / 2, Math.min(this.W / 2, rx)), Math.max(0, Math.min(this.D, rf))];
  }
  // real → court world coordinates for a player on `side` (+1 near side, −1 far side)
  toCourt(rx, rf, side = 1) {
    const [x, f] = this.clamp(rx, rf);
    return [x * this.gx * side, (COURT_BACK - f * this.gz) * side];
  }
  // court → real (used to show where the ball will land inside your room)
  toReal(cx, cz, side = 1) {
    return [(cx * side) / this.gx, (COURT_BACK - cz * side) / this.gz];
  }
  get start() { return [0, 0]; }
}

// Dead reckoning for step tracking: estimated position inside the area, never outside it.
export class AreaTracker {
  constructor(area) { this.area = area; this.rx = 0; this.rf = 0; }
  reset() { this.rx = 0; this.rf = 0; }
  // d: real metres walked this frame, yaw: radians (0 = towards the net, + = right)
  walk(d, yaw) {
    [this.rx, this.rf] = this.area.clamp(this.rx + Math.sin(yaw) * d, this.rf + Math.cos(yaw) * d);
  }
  setReal(rx, rf) { [this.rx, this.rf] = this.area.clamp(rx, rf); }
}

// Stride from the "measure walk": walked the full depth D in `steps` detected steps.
export function strideFromWalk(depth, steps) {
  if (!steps || steps < 2) return null;
  const st = depth / steps;
  return st < 0.3 || st > 1.15 ? null : st;   // outside normal human step lengths: walk again
}
export const strideFromHeight = (cm) => Math.max(0.4, Math.min(0.95, 0.415 * cm / 100));
