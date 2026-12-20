// Shared game constants (real-world units: metres, seconds, kg).
// Side convention: team 0 plays on side +1 (z > 0), team 1 on side -1 (z < 0).
export const G = 9.81;
export const COURT = {
  halfW: 4.5,        // court is 9 m wide
  halfL: 9.0,        // 18 m long, net at z = 0
  netTop: 2.43,      // men's net height
  netBottom: 1.43,   // net is 1 m tall
  antennaX: 4.5,     // antennae sit above the side lines
  attackLine: 3.0,
  freeZone: 3.0,     // how far players may run behind / beside the court
};
export const BALL_R = 0.105;
// Quadratic drag: a = -K |v| v   (0.5 * rho * Cd * A / m ≈ 0.036 for a real ball;
// slightly lower keeps rallies readable on a small phone screen)
export const DRAG_K = 0.026;
// Magnus: a = KM * (w x v)
export const MAGNUS_K = 0.0032;
export const SPIN_DECAY = 0.12;
export const GROUND_RESTITUTION = 0.58;
export const PHYS_DT = 1 / 120;

export const PLAYER = {
  radius: 0.3,
  height: 1.85,
  standReach: 2.42,   // hand height when stretched, standing
  runSpeed: 5.0,
  accel: 28,
  airControl: 0.25,
  jumpV: 3.05,        // normal jump  (~0.47 m)
  highJumpV: 3.75,    // approach jump (~0.72 m)
  blockJumpV: 2.85,   // quick block jump
  jumpCooldown: 0.32, // after landing
  netGap: 0.42,       // closest a player may get to the net plane
};

// action button ids
export const ACTIONS = ['jump', 'serve', 'pass', 'set', 'spike', 'block', 'throw'];

export const DIFFICULTY = {
  easy: {
    reaction: 0.42, speed: 3.3, scatter: 1.5, mistake: 0.17, spikePower: 0.45,
    blockChance: 0.12, attackChance: 0.35, serve: { under: 0.75, over: 0.25, jump: 0 }, servePower: 0.45,
    predictNoise: 0.9, smartLeave: 0.2, aimSmart: 0.1,
  },
  medium: {
    reaction: 0.24, speed: 4.3, scatter: 0.75, mistake: 0.07, spikePower: 0.75,
    blockChance: 0.45, attackChance: 0.8, serve: { under: 0.15, over: 0.7, jump: 0.15 }, servePower: 0.7,
    predictNoise: 0.35, smartLeave: 0.6, aimSmart: 0.55,
  },
  hard: {
    reaction: 0.1, speed: 5.2, scatter: 0.32, mistake: 0.025, spikePower: 0.95,
    blockChance: 0.8, attackChance: 0.96, serve: { under: 0, over: 0.35, jump: 0.65 }, servePower: 0.92,
    predictNoise: 0.08, smartLeave: 0.95, aimSmart: 0.9,
  },
};
