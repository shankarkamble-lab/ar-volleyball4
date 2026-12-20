// Headless tests for the game core: run with `node tests/sim.test.mjs`
import { Game } from '../public/js/core/game.js';
import { Match, FORMATS } from '../public/js/core/rules.js';

let failures = 0;
const ok = (c, msg) => { if (!c) { failures++; console.log('  FAIL', msg); } else console.log('  ok  ', msg); };

// ---------- rules ----------
console.log('Rules');
{
  const m = new Match(FORMATS.single, 1);
  for (let i = 0; i < 24; i++) { m.pointTo(0); m.pointTo(1); }
  ok(m.score[0] === 24 && m.score[1] === 24 && m.winner < 0, '24-24 is not a win');
  m.pointTo(0); ok(m.winner < 0, '25-24 is not a win (two-point margin)');
  m.pointTo(0); ok(m.winner === 0, '26-24 wins the set/match');
  const m3 = new Match(FORMATS.bo3, 2);
  for (let i = 0; i < 25; i++) m3.pointTo(1);
  ok(m3.sets[1] === 1 && m3.setNo === 2 && m3.score[0] === 0, 'set ends, next set starts');
  ok(m3.target === 25, 'set 2 is to 25');
  for (let i = 0; i < 25; i++) m3.pointTo(0);
  ok(m3.isFinalSet && m3.target === 15, 'deciding set is to 15');
  const r = new Match(FORMATS.single, 2, 0);
  r.pointTo(1); ok(r.serverTeam === 1 && r.serveIdx[1] === 1, 'side-out rotates the server');
  r.pointTo(1); ok(r.serveIdx[1] === 1, 'same server keeps serving after winning a point');
}

// ---------- physics / actions ----------
console.log('Actions');
function soloGame(diff = 'medium') {
  const g = new Game({ teamSize: 1, format: FORMATS.single, seed: 7, countdown: 0.1 });
  g.addPlayer({ id: 1, team: 0, name: 'You' });
  g.addPlayer({ id: 2, team: 1, name: 'Bot', bot: true, difficulty: diff });
  g.start();
  return g;
}
const run = (g, t) => { for (let i = 0; i < t * 120; i++) g.step(1 / 120); };
const crossed = (evs) => evs.some((e) => e.type === 'cross');

{ // underhand serve from the hand
  const g = soloGame(); g.match.serverTeam = 0; g.resetForServe(); run(g, 0.2);
  g.press(1, 'serve'); run(g, 0.4); g.release(1, 'serve');
  ok(g.state === 'rally', 'underhand serve starts the rally');
  run(g, 1.8); ok(crossed(g.drainEvents()), 'underhand serve crosses the net');
}
{ // toss + overhand
  const g = soloGame(); g.match.serverTeam = 0; g.resetForServe(); run(g, 0.2);
  ok(g.press(1, 'throw'), 'THROW tosses the ball'); ok(g.ball.held == null && g.ball.v[1] > 3, 'ball goes up');
  let served = false;
  for (let i = 0; i < 240 && !served; i++) { g.step(1 / 120); if (g.ball.v[1] < 0 && g.ball.p[1] < 2.6 && !g.player(1).serveHold) { g.press(1, 'serve'); g.step(1/120); g.release(1, 'serve'); } served = g.state === 'rally'; }
  ok(served, 'toss then SERVE = overhand serve');
  const ev = g.drainEvents().find((e) => e.type === 'hit');
  ok(ev && ev.serve === 'over', 'serve type is overhand');
  run(g, 1.6); ok(crossed(g.drainEvents()), 'overhand serve crosses the net');
}
{ // jump serve: toss forward high, run, jump, serve in the air
  const g = soloGame(); g.match.serverTeam = 0; g.resetForServe();
  const me = g.player(1); me.z = 11.5; run(g, 0.3);
  g.setInput(1, 0, 1); g.press(1, 'throw'); g.setInput(1, 0, 0.45);
  let type = null;
  for (let i = 0; i < 300 && !type; i++) {
    g.step(1 / 120);
    const b = g.ball;
    if (me.onGround && b.v[1] < 0 && b.p[1] < 3.9) g.press(1, 'jump');
    if (!me.onGround && me.serveHold == null && me.act?.kind !== 'serve') { g.press(1, 'serve'); g.step(1/120); g.release(1, 'serve'); }
    const h = g.events.find((e) => e.type === 'hit' && e.kind === 'serve'); if (h) type = h.serve;
  }
  ok(type === 'jump', 'jump serve performed in the air (got ' + type + ')');
  ok(Math.hypot(...g.ball.v) > 13, 'jump serve is fast (' + Math.hypot(...g.ball.v).toFixed(1) + ' m/s)');
}
{ // jump + spike vs pass speed
  const g = soloGame(); g.state = 'free';
  const me = g.player(1); me.x = 0; me.z = 1.6;
  g.feedBall([0, 4, 3.5], [0, 2.9, 1.25], 1.0, [0, 0, 0], 1);
  g.ball.touchSide = 1; g.ball.touches = 2;
  let hit = null;
  for (let i = 0; i < 240 && !hit; i++) {
    g.step(1 / 120);
    const t2 = g.ball.p[1];
    if (me.onGround && g.ball.v[1] < 0 && t2 < 3.9 && me.jumpCd <= 0 && !me.act) { g.press(1, 'jump'); g.press(1, 'spike'); }
    hit = g.events.find((e) => e.type === 'hit' && e.kind === 'spike');
  }
  ok(hit, 'JUMP + SPIKE hits the ball in the air');
  const spikeSpeed = hit ? hit.speed : 0;
  run(g, 1.2);
  ok(g.drainEvents().some((e) => e.type === 'cross') || g.ball.p[2] < 0, 'spike goes over the net');
  const g2 = soloGame(); g2.state = 'free'; const me2 = g2.player(1); me2.x = 0; me2.z = 6;
  g2.feedBall([0, 3.5, -4], [0, 0.85, 5.55], 1.4, [0, 0, 0], -1);
  let ph = null;
  for (let i = 0; i < 300 && !ph; i++) { g2.step(1 / 120); if (!me2.act && g2.ball.p[1] < 1.6 && g2.ball.p[2] > 3) g2.press(1, 'pass'); ph = g2.events.find((e) => e.type === 'hit' && e.kind === 'pass'); }
  ok(ph, 'PASS (forearm) contacts an incoming ball');
  ok(ph && spikeSpeed > ph.speed * 1.5, `spike (${spikeSpeed.toFixed(1)} m/s) is much faster than a pass (${ph?.speed.toFixed(1)} m/s)`);
  run(g2, 0.6); ok(g2.ball.v[1] > -2 || g2.ball.p[1] > 2, 'pass sends the ball up');
}
{ // set goes up
  const g = soloGame(); g.state = 'free'; const me = g.player(1); me.x = 0; me.z = 2.5;
  g.feedBall([0, 3, -3], [0, 2.1, 2.3], 1.2, [0, 0, 0], -1);
  let h = null;
  for (let i = 0; i < 300 && !h; i++) { g.step(1 / 120); if (!me.act && g.ball.p[2] > 1.2) g.press(1, 'set'); h = g.events.find((e) => e.type === 'hit' && e.kind === 'set'); }
  ok(h && g.ball.v[1] > 5, 'SET sends the ball high upward');
}
{ // jump block
  const g = soloGame(); g.state = 'free'; const me = g.player(1); me.x = 0; me.z = 0.45;
  g.press(1, 'block'); g.press(1, 'jump');
  for (let i = 0; i < 25; i++) g.step(1 / 120);
  g.feedBall([0, 3.2, -1.4], [0, 1.4, 3.5], 0.35, [0, 0, 0], -1);
  for (let i = 0; i < 60; i++) g.step(1 / 120);
  const blk = g.events.find((e) => e.type === 'hit' && e.kind === 'block');
  ok(blk, 'JUMP + BLOCK stops an incoming spike');
  ok(blk && blk.stuff && g.ball.v[2] < 0, 'stuff block sends the ball back');
}
{ // jump cooldown
  const g = soloGame(); g.state = 'free'; const me = g.player(1);
  ok(g.press(1, 'jump'), 'jump'); ok(!g.press(1, 'jump'), 'no double jump in the air');
  while (!me.onGround) g.step(1 / 120);
  ok(!g.press(1, 'jump'), 'cooldown right after landing');
  run(g, 0.4); ok(g.press(1, 'jump'), 'can jump again after cooldown');
}
{ // ball out and in
  const g = soloGame(); g.state = 'rally'; g.ball.held = null; g.ball.lastTouch = { pid: 2, side: -1, kind: 'spike' };
  g.ball.p = [0, 2, 3]; g.ball.v = [0, 2, 14]; g.ball.w = [0, 0, 0]; g.player(1).x = 6;
  run(g, 1.5); ok(g.match.score[0] === 1, 'opponent hits it out -> our point');
  const g2 = soloGame(); g2.state = 'rally'; g2.ball.held = null; g2.ball.lastTouch = { pid: 2, side: -1, kind: 'spike' };
  g2.ball.p = [0, 2.5, 1]; g2.ball.v = [0, -2, 6]; g2.ball.w = [0, 0, 0]; g2.player(1).z = 9;
  run(g2, 1.5); ok(g2.match.score[1] === 1, 'ball lands in our court -> their point');
  const g3 = soloGame(); g3.state = 'rally'; g3.ball.held = null; g3.ball.lastTouch = { pid: 1, side: 1, kind: 'pass' };
  g3.ball.p = [0, 1.8, 2]; g3.ball.v = [0, 0, -9]; g3.ball.w = [0, 0, 0];
  for (let i = 0; i < 120; i++) g3.step(1 / 120);
  ok(g3.drainEvents().some((e) => e.type === 'net' && !e.cord), 'ball into the net bounces off it');
  const g4 = soloGame(); g4.state = 'rally'; g4.ball.held = null; g4.ball.touchSide = 1; g4.ball.touches = 3; g4.ball.lastTouch = { pid: 1, side: 1, kind: 'set' };
  g4.ball.p = [0, 1, 3]; g4.ball.v = [0, 2, 0]; const me = g4.player(1); me.x = 0; me.z = 3.5;
  g4.press(1, 'pass'); run(g4, 0.3);
  ok(g4.lastPoint && g4.lastPoint.reason === 'Four touches', 'fourth touch is a fault');
}

// ---------- LEFT / RIGHT HAND: the ball goes where you look ----------
console.log('Hand taps');
function tapTest(look, hand, ballOffsetX = 0.3, height = 1.2, airborne = false) {
  const g = soloGame(); g.state = 'free';
  const me = g.player(1); me.x = 0; me.z = 5; me.act = null; me.actCd = 0;
  // airborne: the ball arrives at the top of the jump (jump peak ≈ 0.31 s after take-off, +0.47 m)
  const by = (airborne ? 0.47 : 0) + height;
  g.feedBall([ballOffsetX, by + 2, 4.0], [ballOffsetX, by, 4.65], 0.6, [0, 0, 0], -1);
  g.ball.touchSide = 1;
  if (airborne) { for (let i = 0; i < 36; i++) g.step(1 / 120); g.press(1, 'jump'); }
  g.press(1, hand, look);
  let hit = null;
  for (let i = 0; i < 120 && !hit; i++) { g.step(1 / 120); hit = g.events.find((e) => e.type === 'hit' && e.kind === hand); }
  const v = g.ball.v.slice();
  let crossed = false; for (let i = 0; i < 360; i++) { g.step(1 / 120); if (g.events.some((e) => e.type === 'cross')) crossed = true; }
  return { hit, v, crossed };
}
{
  const up = tapTest([0, 1.1], 'hitR');
  ok(up.hit && up.v[1] > 6 && Math.hypot(up.v[0], up.v[2]) < 4, `look UP + RIGHT HAND: ball goes up (vy ${up.v[1].toFixed(1)} m/s)`);
  const ahead = tapTest([0, 0.15], 'hitR');
  ok(ahead.hit && ahead.v[2] < -8 && ahead.crossed, `look STRAIGHT at the net: ball flies forward over the net (${(-ahead.v[2]).toFixed(1)} m/s)`);
  const down = tapTest([0, -0.35], 'hitL', -0.3, 2.6, true);
  ok(down.hit && down.v[1] < -3 && Math.hypot(...down.v) > 15, `jump + look DOWN at a high ball: a smash downwards (${Math.hypot(...down.v).toFixed(1)} m/s, vy ${down.v[1].toFixed(1)})`);
  const right = tapTest([0.6, 0.2], 'hitR'), left = tapTest([-0.6, 0.2], 'hitL', -0.3);
  ok(right.v[0] > 3 && left.v[0] < -3, `look RIGHT → ball goes right (${right.v[0].toFixed(1)}), look LEFT → ball goes left (${left.v[0].toFixed(1)})`);
  const wrong = tapTest([0, 0.2], 'hitL', 1.4);
  ok(!wrong.hit, 'LEFT HAND cannot reach a ball that is far out on your right');
  const lowl = tapTest([0, 0.2], 'hitL', -0.3, 0.6);
  ok(lowl.hit, 'a hand can also reach a low ball (knee height)');
}

// ---------- AI vs AI full matches ----------
console.log('AI matches');
for (const [a, b] of [['easy', 'easy'], ['medium', 'medium'], ['hard', 'hard'], ['easy', 'hard'], ['medium', 'hard']]) {
  const g = new Game({ teamSize: 1, format: FORMATS.single, seed: 42 + a.length * 3 + b.length, countdown: 0.5 });
  g.addPlayer({ id: 1, team: 0, name: a, bot: true, difficulty: a });
  g.addPlayer({ id: 2, team: 1, name: b, bot: true, difficulty: b });
  g.start();
  let t = 0; const reasons = {}; const serveTypes = {};
  while (g.state !== 'matchEnd' && t < 3600) {
    g.step(1 / 120); t += 1 / 120;
    for (const e of g.drainEvents()) {
      if (e.type === 'point') reasons[e.reason] = (reasons[e.reason] || 0) + 1;
      if (e.type === 'hit' && e.kind === 'serve') serveTypes[e.serve] = (serveTypes[e.serve] || 0) + 1;
    }
  }
  const nan = [g.ball.p, g.ball.v].flat().some((n) => !Number.isFinite(n));
  const avg = (Object.values(g.stats.hits).reduce((x, y) => x + y, 0) / g.stats.rallies).toFixed(1);
  console.log(`  ${a} vs ${b}: ${g.match.history.map((h) => h.join('-')).join(', ')} in ${(t / 60).toFixed(1)} min | touches/rally ${avg} | longest ${g.stats.maxRally}`);
  console.log('     hits', JSON.stringify(g.stats.hits), 'serves', JSON.stringify(serveTypes));
  console.log('     points', JSON.stringify(reasons));
  ok(g.state === 'matchEnd' && !nan, `${a} vs ${b} completes a full match`);
  if (a === b && a !== 'easy') ok(g.stats.hits.spike > 5 && g.stats.hits.set > 5, `${a} AI passes, sets and spikes`);
  if (a === 'easy' && b === 'hard') ok(g.match.winner === 1, 'hard beats easy');
}
// 2v2 bots
{
  const g = new Game({ teamSize: 2, format: FORMATS.quick, seed: 99, countdown: 0.5 });
  g.addPlayer({ id: 1, team: 0, bot: true, difficulty: 'medium' });
  g.addPlayer({ id: 2, team: 0, bot: true, difficulty: 'medium' });
  g.addPlayer({ id: 3, team: 1, bot: true, difficulty: 'medium' });
  g.addPlayer({ id: 4, team: 1, bot: true, difficulty: 'medium' });
  g.start();
  let t = 0; const reasons = {};
  while (g.state !== 'matchEnd' && t < 3000) { g.step(1 / 120); t += 1 / 120; for (const e of g.drainEvents()) if (e.type === 'point') reasons[e.reason] = (reasons[e.reason] || 0) + 1; }
  console.log(`  2v2 medium: ${g.match.history.map((h) => h.join('-'))} hits ${JSON.stringify(g.stats.hits)} points ${JSON.stringify(reasons)}`);
  ok(g.state === 'matchEnd', '2v2 match completes');
}
console.log(failures ? `\n${failures} FAILED` : '\nALL TESTS PASSED');
process.exit(failures ? 1 : 0);
