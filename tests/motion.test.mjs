// Step / jump detection from accelerometer data, and body movement in the game engine.
import { StepDetector } from '../public/js/motion.js';
import { Game } from '../public/js/core/game.js';
import { FORMATS } from '../public/js/core/rules.js';
import { PlayArea, AreaTracker, strideFromWalk, strideFromHeight } from '../public/js/core/playarea.js';
let failures = 0;
const ok = (c, m) => { if (!c) { failures++; console.log('  FAIL', m); } else console.log('  ok  ', m); };
let seed = 3; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

function simulate(signal, seconds, hz = 60) {
  const d = new StepDetector(); let steps = 0, jumps = 0;
  for (let i = 0; i < seconds * hz; i++) { const t = i / hz; const r = d.push(signal(t), t, 1 / hz); steps += r.step; jumps += r.jump; }
  return { steps, jumps, cadence: d.cadence };
}
// a footstep: sharp impact peak then a dip, repeated at the step rate, plus sensor noise
const gait = (rate, amp) => (t) => { const ph = (t * rate) % 1; return 9.81 + amp * Math.exp(-((ph - 0.15) ** 2) / 0.004) - amp * 0.4 * Math.exp(-((ph - 0.6) ** 2) / 0.02) + (rnd() - 0.5) * 0.6; };

console.log('Step detection');
const still = simulate((t) => 9.81 + (rnd() - 0.5) * 0.8, 10);
ok(still.steps === 0, `standing still: ${still.steps} steps`);
const sway = simulate((t) => 9.81 + Math.sin(t * 2) * 0.8 + (rnd() - 0.5) * 0.5, 10);
ok(sway.steps === 0, `holding the phone and swaying: ${sway.steps} steps`);
const walk = simulate(gait(1.8, 4), 10);
ok(Math.abs(walk.steps - 18) <= 2, `walking 10 s at 1.8 steps/s: ${walk.steps} steps (expected ~18), cadence ${walk.cadence.toFixed(2)}`);
const run = simulate(gait(3.0, 9), 10);
ok(Math.abs(run.steps - 30) <= 3, `running 10 s at 3 steps/s: ${run.steps} steps (expected ~30), cadence ${run.cadence.toFixed(2)}`);
ok(run.cadence > 2.3 && walk.cadence < 2.3, 'running is recognised as running, walking as walking');
const jump = simulate((t) => (t > 2 && t < 2.35 ? 0.4 : t > 2.35 && t < 2.5 ? 25 : 9.81 + (rnd() - 0.5) * 0.5), 4);
ok(jump.jumps === 1, `a physical jump (free-fall) is detected once: ${jump.jumps}`);
ok(walk.jumps === 0 && run.jumps === 0, 'walking/running never triggers a jump');

console.log('Body movement in the game');
const g = new Game({ teamSize: 1, format: FORMATS.single, countdown: 0.01 });
g.addPlayer({ id: 1, team: 0 }); g.addPlayer({ id: 2, team: 1, bot: true });
g.start(); for (let i = 0; i < 5; i++) g.step(1 / 120);
g.state = 'free';
const me = g.player(1); me.x = 0; me.z = 6;
g.addDisplacement(1, 0, -2);                       // walk 2 m towards the net
for (let i = 0; i < 120; i++) g.step(1 / 120);
ok(Math.abs(me.z - 4) < 0.05, `player follows a 2 m real move (z 6 → ${me.z.toFixed(2)})`);
ok(me.anim === 'ready' || me.anim === 'run', 'animation updates while moving');
g.addDisplacement(1, 0, -1.6);
let maxV = 0, z0 = me.z;
for (let i = 0; i < 12; i++) { g.step(1 / 120); maxV = Math.max(maxV, Math.hypot(me.bvx, me.bvz)); }
ok(me.anim === 'run' && maxV > 4, `fast movement shows the running animation (${maxV.toFixed(1)} m/s)`);
for (let i = 0; i < 240; i++) g.step(1 / 120);
g.addDisplacement(1, 0, -50);
for (let i = 0; i < 240; i++) g.step(1 / 120);
ok(me.z >= 0.42 - 1e-6, `you can't walk through the net (z=${me.z.toFixed(2)})`);
ok(Math.hypot(...me.pend) < 1e-3, 'a huge jump in tracking is capped and does not keep pushing');
g.state = 'countdown'; g.stateT = 1; g.addDisplacement(1, 3, 0); const x0 = me.x; g.step(1 / 120);
ok(me.x === x0 && me.pend[0] === 0, 'movement is ignored while play is frozen (countdown)');
// running approach jump is higher than a standing jump
const g2 = new Game({ teamSize: 1, countdown: 0.01 }); g2.addPlayer({ id: 1, team: 0 }); g2.addPlayer({ id: 2, team: 1 }); g2.start(); for (let i = 0; i < 5; i++) g2.step(1 / 120); g2.state = 'free';
const p2 = g2.player(1); p2.z = 7;
g2.press(1, 'jump'); const vStand = p2.vy; for (let i = 0; i < 200; i++) g2.step(1 / 120);
g2.addDisplacement(1, 0, -3); for (let i = 0; i < 30; i++) g2.step(1 / 120);
g2.press(1, 'jump'); ok(p2.vy > vStand + 0.3, `running for real gives a higher approach jump (${vStand.toFixed(2)} → ${p2.vy.toFixed(2)} m/s)`);
console.log('Stadium setup: play area → court');
{
  const a = new PlayArea(4, 5);
  const near = (p, q) => Math.abs(p[0] - q[0]) < 0.01 && Math.abs(p[1] - q[1]) < 0.01;
  ok(near(a.toCourt(0, 0, 1), [0, 9.3]), 'START mark (back-centre) = just behind your baseline, so you can serve');
  ok(near(a.toCourt(0, 5, 1), [0, 0.6]), 'front edge of the area = the net');
  ok(near(a.toCourt(2, 2.5, 1), [4.7, 4.95]) && near(a.toCourt(-2, 2.5, 1), [-4.7, 4.95]), 'side edges of the area = the side lines');
  ok(near(a.toCourt(0, 0, -1), [0, -9.3]) && near(a.toCourt(2, 0, -1), [-4.7, -9.3]), 'works for the far side too (online guest): your right is still your right');
  ok(near(a.toCourt(9, -3, 1), a.toCourt(2, 0, 1)), 'you can never be mapped outside your area');
  const r = a.toReal(...a.toCourt(1.2, 3.1, 1), 1); ok(near(r, [1.2, 3.1]), 'court → room conversion (mini-map) round-trips');
  const big = new PlayArea(9.4, 8.7); ok(Math.abs(big.gx - 1) < 1e-9 && Math.abs(big.gz - 1) < 1e-9, 'a 9.4 × 8.7 m area is exactly real size (1 m = 1 m)');
  const t = new AreaTracker(a);
  for (let i = 0; i < 4; i++) t.walk(0.7, 0);              // 4 steps forward
  ok(Math.abs(t.rf - 2.8) < 1e-9 && t.rx === 0, 'step tracking: 4 steps of 70 cm forward = 2.8 m into the area');
  t.walk(5, Math.PI / 2); ok(t.rx === 2, 'turning right and walking stops at the right edge of the area (no drift past the wall)');
  for (let i = 0; i < 20; i++) t.walk(0.7, 0); ok(t.rf === 5, 'walking further forward stops at the net');
  t.reset(); ok(t.rx === 0 && t.rf === 0, 'after a point the tracker restarts at START');
  ok(Math.abs(strideFromWalk(5, 7) - 5 / 7) < 1e-9, 'measuring walk: 5 m in 7 steps = 71 cm step');
  ok(strideFromWalk(5, 1) === null && strideFromWalk(5, 3) === null && strideFromWalk(5, 30) === null, 'measuring walk rejects too few steps / impossible step lengths');
  ok(Math.abs(strideFromHeight(170) - 0.7055) < 0.001, 'step length estimate from height (170 cm → 71 cm)');
  // engine: body target moves the player there at running speed and it uses the home mark
  const g3 = new Game({ teamSize: 1, countdown: 0.01 }); g3.addPlayer({ id: 1, team: 0 }); g3.addPlayer({ id: 2, team: 1, bot: true }); g3.start();
  for (let i = 0; i < 5; i++) g3.step(1 / 120);
  g3.setHome(1, ...a.toCourt(0, 0, 1)); g3.match.serverTeam = 1; g3.resetForServe();
  ok(near([g3.player(1).x, g3.player(1).z], [0, 9.3]), 'after each point you restart from the START mark');
  g3.state = 'free';
  for (let i = 0; i < 240; i++) { g3.setBodyTarget(1, ...a.toCourt(1, 2, 1)); g3.step(1 / 120); }
  ok(near([g3.player(1).x, g3.player(1).z], a.toCourt(1, 2, 1)), 'the player runs to the court spot matching your real position');
}
console.log(failures ? `\n${failures} FAILED` : '\nALL MOTION TESTS PASSED');
process.exit(failures ? 1 : 0);
