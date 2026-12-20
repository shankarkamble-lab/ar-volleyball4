// STADIUM SETUP: fit the court to the player and the real play area before a body-movement match.
import { PlayArea, strideFromWalk, strideFromHeight, COURT_BACK } from '../core/playarea.js';

const $ = (id) => document.getElementById(id);

export class StadiumSetup {
  constructor({ S, save, motion, camMotion, feed, gyro, show, click, toast }) {
    Object.assign(this, { S, save, motion, camMotion, feed, gyro, show, click, toast });
    this.pos = 0; this.walking = null;
    const bind = (id, key, fmt) => {
      const el = $(id);
      el.addEventListener('input', () => { this.S[key] = +el.value; if (key === 'playerHeight' && !this.S.strideMeasured) this.S.stride = 0; this.save(); this.refresh(); });
      this.fmt = this.fmt || {}; this.fmt[key] = fmt;
    };
    bind('su-height', 'playerHeight'); bind('su-w', 'areaW'); bind('su-d', 'areaD');
    $('su-next').onclick = () => { this.click(); this.next(); };
    $('su-prev').onclick = () => { this.click(); this.go(this.pos - 1); };
    $('su-back').onclick = () => { this.click(); this.stopWalk(true); this.onBack?.(); };
    $('su-saved').onclick = () => { this.click(); this.go(this.steps.length - 1); };
    $('su-go').onclick = () => { this.click(); this.walking ? this.stopWalk() : this.startWalk(); };
  }

  get stride() { return this.S.stride || strideFromHeight(this.S.playerHeight); }

  open({ xr, onDone, onBack }) {
    this.xr = xr; this.onDone = onDone; this.onBack = onBack;
    $('su-height').value = this.S.playerHeight; $('su-w').value = this.S.areaW; $('su-d').value = this.S.areaD;
    $('su-saved').hidden = !this.S.setupDone;
    this.steps = xr ? [0, 1, 3] : [0, 1, 2, 3];   // WebXR measures your movement exactly – no measuring walk needed
    $('su-dots').innerHTML = this.steps.map(() => '<i></i>').join('');
    this.go(0);
    this.show('setup');
  }

  go(pos) {
    if (pos < 0) { this.stopWalk(true); this.onBack?.(); return; }
    this.pos = Math.min(pos, this.steps.length - 1);
    const s = this.steps[this.pos];
    document.querySelectorAll('.su-step').forEach((el) => el.classList.toggle('show', +el.dataset.s === s));
    [...$('su-dots').children].forEach((d, k) => d.classList.toggle('on', k <= this.pos));
    $('su-prev').textContent = this.pos === 0 ? 'CANCEL' : 'BACK';
    $('su-next').textContent = s === 3 ? "I'M ON THE START MARK – PLAY" : s === 2 && !this.S.strideMeasured ? 'SKIP (ESTIMATE)' : 'NEXT';
    $('su-saved').hidden = !this.S.setupDone || s === 3;
    if (s === 2) {
      $('su-walk-msg').textContent = this.sourceMsg();
      $('su-steps').textContent = '0';
    }
    this.refresh();
  }

  next() {
    const s = this.steps[this.pos];
    if (s === 2 && this.walking) this.stopWalk();
    if (s === 3) {
      this.S.setupDone = true; this.save();
      this.gyro.calibrate?.();            // the way you face now = towards the net
      this.onDone?.();
      return;
    }
    this.go(this.pos + 1);
  }

  source() {
    if (this.motion.receiving) return 'sensors';
    if (this.feed.active && this.camMotion.receiving) return 'camera';
    return null;
  }
  sourceMsg() {
    const src = this.source();
    return src === 'sensors' ? 'Step counting with the motion sensors ✓'
      : src === 'camera' ? '📷 Step counting with the camera (motion sensors unavailable) – keep it pointed at the room'
      : 'Waiting for step data… (motion sensors or camera)';
  }
  startWalk() {
    const src = this.source();
    if (!src) { $('su-walk-msg').textContent = '⚠ No step data yet. Allow motion sensors, or use the back camera and point it at the room. You can also SKIP to use an estimate from your height.'; return; }
    const tracker = src === 'sensors' ? this.motion : this.camMotion;
    this.walking = { tracker, start: tracker.steps };
    $('su-go').textContent = 'STOP'; $('su-go').classList.add('pulse');
    $('su-walk-msg').textContent = 'Walking… tap STOP at the front edge of your area.';
    this.timer = setInterval(() => { $('su-steps').textContent = this.walking.tracker.steps - this.walking.start; }, 150);
  }
  stopWalk(cancel = false) {
    if (!this.walking) return;
    clearInterval(this.timer);
    const steps = this.walking.tracker.steps - this.walking.start;
    this.walking = null;
    $('su-go').textContent = 'GO'; $('su-go').classList.remove('pulse');
    if (cancel) return;
    $('su-steps').textContent = steps;
    const st = strideFromWalk(this.S.areaD, steps);
    if (!st) { $('su-walk-msg').textContent = `⚠ ${steps} step(s) for ${this.S.areaD.toFixed(1)} m doesn't look right (a normal step is 30–115 cm). Check the length setting and walk again at a normal pace – or SKIP to use an estimate from your height.`; return; }
    this.S.stride = st; this.S.strideMeasured = true; this.save();
    $('su-walk-msg').textContent = `✓ ${steps} steps over ${this.S.areaD.toFixed(1)} m → your step is ${(st * 100).toFixed(0)} cm.`;
    $('su-next').textContent = 'NEXT';
    this.refresh();
  }

  refresh() {
    const S = this.S;
    $('su-height-v').textContent = `${S.playerHeight} cm`;
    $('su-w-v').textContent = `${(+S.areaW).toFixed(1)} m`; $('su-d-v').textContent = `${(+S.areaD).toFixed(1)} m`;
    S.eyeHeight = Math.round(S.playerHeight * 0.0088 * 100) / 100; // phone held just below eye level
    $('su-eye').textContent = `Camera (eye) height in the game: ${S.eyeHeight.toFixed(2)} m · step length ${S.strideMeasured ? 'measured' : 'estimated'}: ${(this.stride * 100).toFixed(0)} cm`;
    const a = new PlayArea(S.areaW, S.areaD);
    $('su-scale').textContent = `1 m sideways = ${a.gx.toFixed(1)} m on court · 1 m forward = ${a.gz.toFixed(1)} m on court. A bigger area = more realistic movement (9 × 9 m = real size).`;
    $('su-stride').textContent = `${(this.stride * 100).toFixed(0)} cm`;
    drawAreaMap($('su-map'), a, null, true);
  }
}

// Top-down drawing of the play area with the court lines mapped into it.
// pos = [rx, rf] player, ball = [rx, rf] landing spot (optional)
export function drawAreaMap(cv, area, pos, labels = false, ball = null) {
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height, pad = labels ? 34 : 8;
  const sc = Math.min((W - 2 * pad) / area.W, (H - 2 * pad - (labels ? 10 : 0)) / area.D);
  const w = area.W * sc, h = area.D * sc, ox = (W - w) / 2, oy = (H - h) / 2 + (labels ? 4 : 0);
  const X = (rx) => ox + (rx + area.W / 2) * sc, Y = (rf) => oy + h - rf * sc; // forward = up
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#e9853f'; ctx.fillRect(ox, oy, w, h);
  ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1, sc * 0.04);
  const line = (x1, f1, x2, f2) => { ctx.beginPath(); ctx.moveTo(X(x1), Y(f1)); ctx.lineTo(X(x2), Y(f2)); ctx.stroke(); };
  const rxL = 4.5 / area.gx, fBase = (COURT_BACK - 9) / area.gz, fAtt = (COURT_BACK - 3) / area.gz;
  line(-rxL, fBase, rxL, fBase); line(-rxL, fBase, -rxL, area.D); line(rxL, fBase, rxL, area.D); line(-rxL, fAtt, rxL, fAtt);
  ctx.fillStyle = '#ddd'; ctx.fillRect(ox - 2, oy - Math.max(3, sc * 0.08), w + 4, Math.max(4, sc * 0.1)); // net
  // START mark
  ctx.fillStyle = '#ffd21f'; ctx.beginPath(); ctx.arc(X(0), Y(0) - 2, labels ? 7 : 4, 0, Math.PI * 2); ctx.fill();
  if (ball) { ctx.strokeStyle = '#ffd21f'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(X(ball[0]), Y(ball[1]), labels ? 8 : 5, 0, Math.PI * 2); ctx.stroke(); }
  if (pos) { ctx.fillStyle = '#1f6fff'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(X(pos[0]), Y(pos[1]), labels ? 8 : 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
  if (labels) {
    ctx.fillStyle = '#eaf1ff'; ctx.font = 'bold 12px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('NET (front of your area)', W / 2, oy - 8);
    ctx.fillText(`START (back-centre)`, W / 2, oy + h + 18);
    ctx.save(); ctx.translate(ox - 10, oy + h / 2); ctx.rotate(-Math.PI / 2); ctx.fillText(`${area.D.toFixed(1)} m`, 0, 0); ctx.restore();
    ctx.fillText(`${area.W.toFixed(1)} m`, W / 2, oy + 16);
  }
}
