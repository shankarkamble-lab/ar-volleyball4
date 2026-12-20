// Online match sessions. The host's device runs the authoritative Game and streams
// snapshots (~30 Hz); guests send joystick + button input and render a smoothed mirror.
import { Game } from '../core/game.js';
import { Match, FORMATS } from '../core/rules.js';
import { BotBrain } from '../core/ai.js';
import { integrate, predict } from '../core/physics.js';
import { BALL_R } from '../core/constants.js';

const SNAP_HZ = 30;

export class HostSession {
  constructor(net, { mode = 'team', teamSize = 1, formatKey = 'single', fillBots = true, name = 'Host', difficulty = 'medium' }) {
    this.net = net; this.mode = mode; this.teamSize = teamSize; this.formatKey = formatKey;
    this.fillBots = fillBots; this.difficulty = difficulty;
    this.cap = teamSize * 2;
    this.members = [{ nid: 'host', name, team: 0 }];
    this.game = null; this.pidOf = new Map(); this.pendingEvents = []; this.snapAcc = 0;
    this.onLobby = () => {}; this.onStart = () => {}; this.onLeaveDuringMatch = () => {}; this.onError = () => {};
    net.onJoin = (id, nm) => this.join(id, nm);
    net.onLeave = (id) => this.leave(id);
    net.onMessage = (id, m) => this.message(id, m);
    net.onClose = (msg) => this.onError(msg);
  }
  get code() { return this.net.code; }
  lobby() {
    return { t: 'lobby', code: this.code, mode: this.mode, teamSize: this.teamSize, cap: this.cap, format: this.formatKey,
      fillBots: this.fillBots, status: this.game ? 'playing' : 'waiting', members: this.members.map(({ nid, name, team }) => ({ nid, name, team })) };
  }
  pushLobby() { const l = this.lobby(); this.onLobby(l); this.net.broadcast(l); }
  teamCount(t) { return this.members.filter((m) => m.team === t).length; }
  join(nid, name) {
    if (this.members.length >= this.cap) { this.net.kick(nid, 'full', 'This room is full.'); return; }
    const team = this.teamCount(1) < this.teamSize && this.teamCount(1) <= this.teamCount(0) ? 1 : 0;
    this.members.push({ nid, name, team });
    this.pushLobby();
  }
  leave(nid) {
    const m = this.members.find((x) => x.nid === nid); if (!m) return;
    this.members = this.members.filter((x) => x.nid !== nid);
    if (this.game) {
      const pid = this.pidOf.get(nid);
      const pl = this.game.player(pid);
      if (pl) { // an AI takes over so the match can continue
        pl.bot = true; pl.name = m.name + ' (AI)'; pl.label = pl.name; pl.scatter = 0.75;
        this.game.bots.set(pid, new BotBrain(this.game, pl, 'medium'));
        this.onLeaveDuringMatch(m.name);
        this.pendingEvents.push({ type: 'left', name: m.name });
      }
    }
    this.pushLobby();
  }
  setTeam(nid, team) {
    const m = this.members.find((x) => x.nid === nid);
    if (!m || m.team === team || this.teamCount(team) >= this.teamSize || this.game) return;
    m.team = team; this.pushLobby();
  }
  setOptions(o) { Object.assign(this, o); this.pushLobby(); }
  canStart() {
    const t0 = this.teamCount(0), t1 = this.teamCount(1);
    if (this.members.length < 2) return false;
    if (this.teamSize === 1) return t0 === 1 && t1 === 1;
    if (!this.fillBots) return t0 === 2 && t1 === 2;
    return t0 >= 1 && t1 >= 1;
  }
  message(nid, m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hello') { const mem = this.members.find((x) => x.nid === nid); if (mem) { mem.name = String(m.name || 'Player').slice(0, 16); this.pushLobby(); } return; }
    if (m.t === 'team') return this.setTeam(nid, m.team);
    if (m.t === 'ping') return this.net.send(nid, { t: 'pong', c: m.c });
    if (!this.game) return;
    const pid = this.pidOf.get(nid); if (pid == null) return;
    if (m.t === 'in') {
      this.game.setInput(pid, +m.jx || 0, +m.jy || 0);
      if (Number.isFinite(m.tx) && Number.isFinite(m.tz)) this.game.setBodyTarget(pid, m.tx, m.tz);
      else if (m.dx || m.dz) this.game.addDisplacement(pid, Math.max(-1, Math.min(1, +m.dx || 0)), Math.max(-1, Math.min(1, +m.dz || 0)));
    }
    else if (m.t === 'b') { if (m.d) this.game.press(pid, m.a, m.look); else this.game.release(pid, m.a); }
    else if (m.t === 'home') this.game.setHome(pid, +m.x, +m.z);
    else if (m.t === 'pause') { this.game.paused = !!m.v; this.pendingEvents.push({ type: 'pause', v: !!m.v, by: this.members.find((x) => x.nid === nid)?.name }); }
  }
  start() {
    const g = this.game = new Game({ teamSize: this.teamSize, format: FORMATS[this.formatKey] || FORMATS.single, countdown: 3 });
    this.pidOf.clear();
    let pid = 1;
    for (const t of [0, 1]) {
      const humans = this.members.filter((m) => m.team === t);
      for (const m of humans) { const pl = g.addPlayer({ id: pid, team: t, name: m.name }); pl.label = m.name; this.pidOf.set(m.nid, pid++); }
      for (let i = humans.length; i < this.teamSize; i++) { const pl = g.addPlayer({ id: pid++, team: t, name: 'AI', bot: true, difficulty: this.difficulty }); pl.label = 'AI'; }
    }
    g.start();
    const roster = g.players.map((p) => ({ id: p.id, team: p.team, name: p.name, bot: p.bot }));
    const cfg = { teamSize: this.teamSize, format: this.formatKey, roster };
    for (const m of this.members) if (m.nid !== 'host') this.net.send(m.nid, { t: 'start', you: this.pidOf.get(m.nid), cfg });
    this.net.setStarted(true);
    this.pushLobby();
    this.onStart(g, this.pidOf.get('host'), cfg);
    return g;
  }
  // called every frame by the game loop with the events the host just consumed
  tick(dt, events) {
    if (!this.game) return;
    for (const e of events) if (e.type !== 'arm') this.pendingEvents.push(e);
    this.snapAcc += dt;
    if (this.snapAcc >= 1 / SNAP_HZ) {
      this.snapAcc = 0;
      this.net.broadcast({ t: 'snap', s: this.game.snapshot(), ev: this.pendingEvents });
      this.pendingEvents = [];
    }
  }
  setPaused(v) { if (this.game) { this.game.paused = v; this.pendingEvents.push({ type: 'pause', v, by: 'Host' }); } }
  endMatch() { this.game = null; this.net.setStarted(false); this.net.broadcast({ t: 'end' }); this.pushLobby(); }
  close() { this.net.close(); }
}

// ---------------- guest ----------------
export class GuestSession {
  constructor(net, name) {
    this.net = net; this.view = null; this.you = null; this.lobbyState = null;
    this.onLobby = () => {}; this.onStart = () => {}; this.onEvents = () => {}; this.onEnd = () => {}; this.onClose = () => {};
    this.lastIn = 0; this.rtt = 0;
    net.onMessage = (m) => this.message(m);
    net.onClose = (msg) => this.onClose(msg);
    net.send({ t: 'hello', name });
    this.pingTimer = setInterval(() => net.send({ t: 'ping', c: performance.now() }), 2000);
  }
  message(m) {
    if (m.t === 'lobby') { this.lobbyState = m; this.onLobby(m); }
    else if (m.t === 'start') { this.you = m.you; this.view = new GameView(m.cfg); this.onStart(this.view, m.you, m.cfg); }
    else if (m.t === 'snap') { if (this.view) { this.view.applySnap(m.s); if (m.ev?.length) this.onEvents(m.ev); } }
    else if (m.t === 'pong') this.rtt = performance.now() - m.c;
    else if (m.t === 'end') { this.view = null; this.onEnd(); }
  }
  setTeam(team) { this.net.send({ t: 'team', team }); }
  input(jx, jy) {
    const now = performance.now();
    if (now - this.lastIn < 1000 / SNAP_HZ && !(jx === 0 && jy === 0 && (this.lx || this.ly))) return;
    this.lastIn = now; this.lx = jx; this.ly = jy;
    const m = { t: 'in', jx: Math.round(jx * 100) / 100, jy: Math.round(jy * 100) / 100 };
    if (this.mdx || this.mdz) { m.dx = Math.round(this.mdx * 1000) / 1000; m.dz = Math.round(this.mdz * 1000) / 1000; this.mdx = this.mdz = 0; }
    if (this.tgt) { m.tx = Math.round(this.tgt[0] * 1000) / 1000; m.tz = Math.round(this.tgt[1] * 1000) / 1000; }
    this.net.send(m);
  }
  // body movement (court metres); sent with the next input message
  // body movement with a mapped play area: where you really are, as a court position
  target(x, z) { this.tgt = [x, z]; }
  home(x, z) { this.net.send({ t: 'home', x, z }); }
  move(dx, dz) { this.mdx = (this.mdx || 0) + dx; this.mdz = (this.mdz || 0) + dz; }
  press(a, look) { const m = { t: 'b', a, d: 1 }; if (look) m.look = look.map((v) => Math.round(v * 1000) / 1000); this.net.send(m); }
  release(a) { this.net.send({ t: 'b', a, d: 0 }); }
  pause(v) { this.net.send({ t: 'pause', v }); }
  close() { clearInterval(this.pingTimer); this.net.close(); }
}

// Mirror of the host's Game, with the fields the renderer / HUD read.
export class GameView {
  constructor(cfg) {
    this.teamSize = cfg.teamSize; this.remote = true;
    this.players = cfg.roster.map((r) => ({ id: r.id, team: r.team, side: r.team === 0 ? 1 : -1, name: r.name, label: r.name, bot: r.bot,
      x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, vx: 0, vz: 0, anim: 'ready', animT: 0, onGround: true, sp: 0 }));
    this.ball = { p: [0, 1, 0], v: [0, 0, 0], w: [0, 0, 0], held: null, touchSide: 1, touches: 0, dead: false, tp: [0, 1, 0] };
    this.state = 'countdown'; this.stateT = 3; this.paused = false; this.time = 0;
    this.match = new Match(FORMATS[cfg.format] || FORMATS.single, cfg.teamSize);
    this.lastPoint = null; this.gotSnap = false;
  }
  player(id) { return this.players.find((p) => p.id === id); }
  get server() {
    const t = this.match.serverTeam;
    const team = this.players.filter((p) => p.team === t);
    return team[this.match.serveIdx[t] % Math.max(1, team.length)] || null;
  }
  servePowerPreview(pl) { return pl.sp || 0; }
  applySnap(s) {
    this.time = s.tm; this.state = s.st; this.stateT = s.stT; this.paused = s.pa;
    this.match = Match.fromJSON(s.m); this.lastPoint = s.lp;
    for (const a of s.pl) {
      const p = this.player(a[0]); if (!p) continue;
      p.tx = a[1]; p.ty = a[2]; p.tz = a[3]; p.vx = a[4]; p.vz = a[5];
      if (p.anim !== a[6]) p.anim = a[6];
      p.animT = a[7]; p.onGround = !!a[8]; p.sp = a[9];
      if (!this.gotSnap) { p.x = p.tx; p.y = p.ty; p.z = p.tz; }
    }
    const b = this.ball, sb = s.b;
    const err = Math.hypot(b.p[0] - sb.p[0], b.p[1] - sb.p[1], b.p[2] - sb.p[2]);
    b.v = sb.v; b.w = sb.w; b.held = sb.h; b.touchSide = sb.ts; b.touches = sb.tc; b.dead = sb.d;
    if (!this.gotSnap || err > 1.2 || sb.h != null) b.p = sb.p.slice();
    else b.corr = [sb.p[0] - b.p[0], sb.p[1] - b.p[1], sb.p[2] - b.p[2]];
    this.gotSnap = true;
  }
  update(dt) {
    if (this.paused) return;
    const k = Math.min(1, dt * 14);
    for (const p of this.players) {
      // extrapolate with velocity, then pull toward the authoritative position
      p.tx += p.vx * dt; p.tz += p.vz * dt;
      p.x += (p.tx - p.x) * k; p.y += (p.ty - p.y) * Math.min(1, dt * 20); p.z += (p.tz - p.z) * k;
      p.animT += dt;
    }
    const b = this.ball;
    if (b.held == null && !b.dead) {
      integrate(b.p, b.v, b.w, dt); // dead reckoning between snapshots
      if (b.p[1] < BALL_R) { b.p[1] = BALL_R; if (b.v[1] < 0) b.v[1] *= -0.5; }
      if (b.corr) { const c = Math.min(1, dt * 10); for (let i = 0; i < 3; i++) { b.p[i] += b.corr[i] * c; b.corr[i] *= 1 - c; } }
    } else if (b.held != null) {
      const p = this.player(b.held);
      if (p) b.p = [p.x + p.side * 0.18, p.y + 1.05, p.z - p.side * 0.4];
    }
  }
  landingPoint() {
    const b = this.ball; if (b.held != null || b.dead) return null;
    const r = predict(b.p, b.v, b.w, 4, null, 1 / 60);
    return r && r.ground ? r.p : null;
  }
  drainEvents() { return []; }
}
