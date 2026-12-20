// Interactive tutorial: a coach on the other side demonstrates each action,
// feeds you balls, and the step completes when you actually perform it.
const STEPS = [
  { id: 'move', title: 'MOVE', btn: [], demo: 'run', text: 'Move around: drag the <b>joystick</b>, or in body mode <b>walk with your phone</b> – your player follows you. Walk around a little.' },
  { id: 'jump', title: 'JUMP', btn: ['jump'], demo: 'jump', text: 'Tap <b>JUMP</b>. Run first for a <b>high approach jump</b>. You can only jump again after landing.' },
  { id: 'throw', title: 'THROW / TOSS', btn: ['throw'], demo: 'toss', text: 'You are serving. Tap <b>THROW</b> to toss the ball up. Hold the joystick forward while tossing for a high jump-serve toss.' },
  { id: 'serve', title: 'SERVE', btn: ['throw', 'serve'], demo: 'serve', text: 'Tap <b>SERVE</b> for an underhand serve, or <b>THROW</b> then <b>SERVE</b> as the ball drops for an overhand serve. <b>Hold SERVE</b> for more power; aim with the joystick.' },
  { id: 'pass', title: 'PASS', btn: ['pass'], demo: 'pass', text: 'The coach sends you a ball. Move under it and tap <b>PASS</b> as it drops to waist height. Push the joystick forward to pass it straight over the net.' },
  { id: 'set', title: 'SET', btn: ['set'], demo: 'set', text: 'Tap <b>SET</b> when the ball is just above your head. It goes high near the net, ready for a spike.' },
  { id: 'spike', title: 'SPIKE', btn: ['jump', 'spike'], demo: 'spike', text: 'Get under the high ball, tap <b>JUMP</b>, then <b>SPIKE</b> in the air (or press both together). Joystick left/right aims.' },
  { id: 'tap', title: 'LEFT / RIGHT HAND', btn: ['hitL', 'hitR'], demo: 'pass', text: 'One-touch hit: tap <b>LEFT HAND</b> or <b>RIGHT HAND</b> when the ball is near that hand. The ball goes <b>where you look</b> – look up and it goes up, look straight at the net and it flies over, look down and it goes down.' },
  { id: 'block', title: 'BLOCK', btn: ['jump', 'block'], demo: 'block', text: 'You are at the net. When the coach attacks, press <b>BLOCK</b> and <b>JUMP</b> together to get your hands above the net.' },
];

export class Tutorial {
  constructor(game, localId, ui) {
    this.g = game; this.me = game.player(localId); this.coach = game.players.find((p) => p.id !== localId);
    this.ui = ui; this.i = -1; this.moved = 0; this.jumps = 0; this.feedAt = 0; this.demoAt = 0; this.wait = 0;
    this.lastPos = [this.me.x, this.me.z]; this.done = false;
    this.next();
  }
  get step() { return STEPS[this.i]; }
  next() {
    this.i++;
    if (this.i >= STEPS.length) { this.done = true; this.ui.finish(); return; }
    const g = this.g, st = this.step, me = this.me, c = this.coach;
    this.wait = 0; this.feedAt = g.time + 1.6; this.demoAt = g.time + 0.2; this.moved = 0; this.jumps = 0;
    this.ui.show(`STEP ${this.i + 1} / ${STEPS.length} · ${st.title}`, st.text, new Set(st.btn));
    const ball = g.ball;
    c.x = 0; c.z = -3; me.act = null;
    if (st.id === 'throw' || st.id === 'serve') {
      g.match.serverTeam = 0; g.match.serveIdx[0] = 0; g.resetForServe(); g.state = 'serve';
    } else {
      g.state = 'free'; ball.held = null; ball.dead = true; ball.p = [3.5, 0.11, 2]; ball.v = [0, 0, 0];
      if (st.id === 'block') { me.x = 0; me.z = 0.6; c.x = 0; c.z = -1.2; }
      if (st.id === 'spike') { me.x = 0; me.z = 2.6; }
      if (st.id === 'pass' || st.id === 'tap') { me.x = 0; me.z = 6; }
      if (st.id === 'set') { me.x = 0; me.z = 2.5; }
    }
  }
  skip() { this.ui.success(); this.next(); }

  feed() {
    const g = this.g, me = this.me, c = this.coach, id = this.step.id;
    if (id === 'tap') g.feedBall([c.x, 2.4, c.z + 0.6], [me.x + (Math.random() < 0.5 ? -0.35 : 0.35), 1.3, me.z - 0.35], 1.5);
    else if (id === 'pass') g.feedBall([c.x, 2.4, c.z + 0.6], [me.x, 0.9, me.z - 0.45], 1.6);
    else if (id === 'set') g.feedBall([c.x, 2.4, c.z + 0.6], [me.x, 2.2, me.z - 0.2], 1.5);
    else if (id === 'spike') { g.feedBall([me.x + 2, 2.2, 2.2], [me.x, 3.0, me.z - 0.4], 1.35, [0, 0, 0], 1); g.ball.touchSide = 1; g.ball.touches = 1; }
    else if (id === 'block') {
      c.x = me.x; g.tryJump(c);
      c.act = { kind: 'spike', t0: g.time, until: g.time, done: true }; c.lastHitT = g.time + 0.25; c.lastHitKind = 'spike';
      setTimeout(() => { if (this.step?.id === 'block' && g.state !== 'point') g.feedBall([me.x, 3.15, -1.0], [me.x + (Math.random() - 0.5), 0.1, 4.5], 0.5); }, 250);
    }
  }

  demo() {
    const g = this.g, c = this.coach, k = this.step.demo, t = g.time;
    const act = (kind) => { c.act = { kind, t0: t, until: t, done: true }; };
    if (k === 'run') { c.input.jx = Math.sin(t) > 0 ? 1 : -1; c.input.jy = 0; }
    else { c.input.jx = 0; c.input.jy = 0; }
    if (k === 'jump') g.tryJump(c);
    else if (k === 'toss') act('toss');
    else if (k === 'serve') { act('serve'); c.lastHitT = t + 0.3; c.lastHitKind = 'serve'; }
    else if (k === 'pass') act('pass');
    else if (k === 'set') act('set');
    else if (k === 'spike') { g.tryJump(c); act('spike'); c.lastHitT = t + 0.35; c.lastHitKind = 'spike'; }
    else if (k === 'block') { act('block'); g.tryJump(c); }
  }

  update(dt, events) {
    if (this.done) return;
    const g = this.g, me = this.me, st = this.step;
    if (this.wait > 0) { this.wait -= dt; if (this.wait <= 0) this.next(); return; }
    if (g.time >= this.demoAt) { this.demo(); this.demoAt = g.time + 2.6; }
    // keep the coach out of the way
    if (st.demo !== 'run') { const c = this.coach; c.input.jx = Math.max(-1, Math.min(1, -c.x * 0.5 * c.side)); }
    if (st.id === 'move') {
      this.moved += Math.hypot(me.x - this.lastPos[0], me.z - this.lastPos[1]);
      this.lastPos = [me.x, me.z];
      if (this.moved > 5) this.complete();
    }
    for (const e of events) {
      if (e.pid !== me.id) continue;
      if (st.id === 'jump' && e.type === 'jump' && ++this.jumps >= 2) this.complete();
      if (st.id === 'throw' && e.type === 'toss') this.complete();
      if (e.type === 'hit') {
        if (st.id === 'serve' && e.kind === 'serve') this.complete();
        if (st.id === e.kind && ['pass', 'set', 'spike', 'block'].includes(e.kind)) this.complete();
        if (st.id === 'tap' && (e.kind === 'hitL' || e.kind === 'hitR')) this.complete();
      }
    }
    if (['pass', 'set', 'spike', 'block', 'tap'].includes(st.id)) {
      const idle = g.state === 'freeDone' || (g.state === 'free' && g.ball.dead);
      if (idle && g.time >= this.feedAt) { this.feed(); this.feedAt = g.time + 3.2; }
      if (g.state === 'freeDone') g.state = 'free';
    }
  }
  complete() { if (this.wait > 0) return; this.ui.success(); this.wait = 1.3; }
}
