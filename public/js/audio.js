// All sound is synthesised with the Web Audio API (no audio files needed).
export class Audio {
  constructor(settings) {
    this.s = settings; this.ctx = null; this.musicOn = false; this.mode = 'menu';
  }
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const c = this.ctx = new AC();
    this.master = c.createGain(); this.master.connect(c.destination);
    this.sfx = c.createGain(); this.sfx.connect(this.master);
    this.music = c.createGain(); this.music.connect(this.master);
    this.crowdGain = c.createGain(); this.crowdGain.gain.value = 0; this.crowdGain.connect(this.sfx);
    // noise buffer
    const len = c.sampleRate * 2; const buf = c.createBuffer(1, len, c.sampleRate); const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
    this.applyVolumes();
    this.startCrowdBed();
  }
  applyVolumes() {
    if (!this.ctx) return;
    this.sfx.gain.value = this.s.sound;
    this.music.gain.value = this.s.music * 0.55;
  }
  noise(dur, freq, q = 1, type = 'bandpass', gain = 0.6, t0 = 0, dest = this.sfx) {
    const c = this.ctx; const t = c.currentTime + t0;
    const src = c.createBufferSource(); src.buffer = this.noiseBuf;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f); f.connect(g); g.connect(dest);
    src.start(t, Math.random()); src.stop(t + dur + 0.05);
  }
  tone(freq, dur, type = 'sine', gain = 0.3, t0 = 0, slide = 0, dest = this.sfx) {
    const c = this.ctx; const t = c.currentTime + t0;
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.05);
  }
  ok() { return !!this.ctx && this.s.sound > 0; }

  click() { if (!this.ctx) return; this.tone(880, 0.06, 'triangle', 0.15); this.tone(1320, 0.05, 'sine', 0.08, 0.02); }
  hit(kind, power = 0.5) {
    if (!this.ok()) return;
    if (kind === 'spike' || kind === 'serve' && power > 0.8) {
      this.noise(0.12, 2400, 0.7, 'bandpass', 0.9); this.tone(140, 0.18, 'sine', 0.7, 0, 0.4); this.noise(0.25, 600, 0.6, 'lowpass', 0.4);
    } else if (kind === 'block') {
      this.noise(0.09, 1500, 0.8, 'bandpass', 0.8); this.tone(110, 0.15, 'square', 0.25, 0, 0.5);
    } else if (kind === 'set') {
      this.noise(0.05, 3000, 1.5, 'bandpass', 0.35); this.tone(420, 0.06, 'sine', 0.15);
    } else {
      this.noise(0.08, 900 + power * 900, 1, 'bandpass', 0.6); this.tone(200 + power * 80, 0.1, 'sine', 0.35, 0, 0.5);
    }
  }
  serveWhoosh() { if (this.ok()) this.noise(0.35, 700, 0.5, 'bandpass', 0.25); }
  bounce(speed) { if (this.ok()) { const g = Math.min(0.7, speed / 12); this.tone(95, 0.14, 'sine', g, 0, 0.6); this.noise(0.06, 500, 1, 'lowpass', g * 0.6); } }
  net() { if (this.ok()) { this.noise(0.25, 300, 0.4, 'lowpass', 0.5); this.tone(70, 0.2, 'triangle', 0.2); } }
  jump() { if (this.ok()) { this.noise(0.18, 1200, 0.6, 'highpass', 0.12); this.tone(260, 0.12, 'sine', 0.08, 0, 1.6); } }
  land() { if (this.ok()) this.noise(0.08, 200, 0.8, 'lowpass', 0.25); }
  whistle() { if (this.ok()) { const c = this.ctx; const t = c.currentTime; const o = c.createOscillator(); o.frequency.value = 2900; const lfo = c.createOscillator(); lfo.frequency.value = 38; const lg = c.createGain(); lg.gain.value = 140; lfo.connect(lg); lg.connect(o.frequency); const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.03); g.gain.setValueAtTime(0.12, t + 0.35); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45); o.connect(g); g.connect(this.sfx); o.start(t); lfo.start(t); o.stop(t + 0.5); lfo.stop(t + 0.5); } }
  cheer(intensity = 1, dur = 2.2) {
    if (!this.ok()) return;
    const c = this.ctx, t = c.currentTime;
    for (let k = 0; k < 3; k++) {
      const src = c.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
      const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 700 + k * 600; f.Q.value = 0.8;
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.32 * intensity, t + 0.25); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      const lfo = c.createOscillator(); lfo.frequency.value = 5 + k * 2.3; const lg = c.createGain(); lg.gain.value = 0.08 * intensity; lfo.connect(lg); lg.connect(g.gain);
      src.connect(f); f.connect(g); g.connect(this.sfx); src.start(t, Math.random()); lfo.start(t); src.stop(t + dur + 0.1); lfo.stop(t + dur + 0.1);
    }
    // claps
    for (let i = 0; i < 26 * intensity; i++) this.noise(0.03, 1800 + Math.random() * 1500, 2, 'bandpass', 0.15 + Math.random() * 0.1, Math.random() * dur * 0.8);
  }
  groan() { if (this.ok()) { this.noise(1.0, 350, 0.7, 'bandpass', 0.25); this.tone(180, 0.8, 'sawtooth', 0.04, 0, 0.7); } }
  point(win) {
    if (!this.ok()) return;
    if (win) { [660, 880, 1320].forEach((f, i) => this.tone(f, 0.25, 'triangle', 0.2, i * 0.08)); this.cheer(1); }
    else { this.tone(400, 0.3, 'triangle', 0.15, 0, 0.6); this.groan(); }
  }
  matchWin(win) {
    if (!this.ok()) return;
    const notes = win ? [523, 659, 784, 1047, 784, 1047, 1319] : [392, 349, 311, 262];
    notes.forEach((f, i) => { this.tone(f, 0.4, 'triangle', 0.22, i * 0.16); this.tone(f / 2, 0.4, 'sine', 0.12, i * 0.16); });
    if (win) this.cheer(1.4, 4);
  }
  countdown(n) { if (this.ok()) this.tone(n > 0 ? 660 : 1320, n > 0 ? 0.12 : 0.35, 'square', 0.12); }
  startCrowdBed() {
    const c = this.ctx;
    const src = c.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 0.5;
    src.connect(f); f.connect(this.crowdGain); src.start();
  }
  setCrowd(on) { if (this.ctx) this.crowdGain.gain.setTargetAtTime(on ? 0.045 : 0, this.ctx.currentTime, 0.5); }

  // ---------- music: a small step sequencer ----------
  setMusic(mode) {
    this.mode = mode;
    if (!this.ctx) return;
    if (!this.musicOn) { this.musicOn = true; this.step = 0; this.next = this.ctx.currentTime + 0.1; this.timer = setInterval(() => this.schedule(), 50); }
  }
  stopMusic() { this.musicOn = false; clearInterval(this.timer); }
  schedule() {
    const c = this.ctx; if (!c || this.s.music <= 0) { if (c) this.next = c.currentTime + 0.1; return; }
    const game = this.mode === 'game';
    const bpm = game ? 118 : 96, sixteenth = 60 / bpm / 4;
    // I – V – vi – IV in A major
    const prog = [[57, 61, 64], [52, 56, 59], [54, 57, 61], [50, 54, 57]];
    const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
    while (this.next < c.currentTime + 0.2) {
      const s = this.step, bar = Math.floor(s / 16) % 4, beat = s % 16, t0 = this.next - c.currentTime;
      const ch = prog[bar];
      if (beat === 0) ch.forEach((m) => this.tone(mtof(m + 12), sixteenth * 15, 'triangle', game ? 0.035 : 0.05, t0, 0, this.music));
      if (beat % 4 === 0) this.tone(mtof(ch[0] - 12), sixteenth * 3, 'sine', 0.16, t0, 0, this.music);
      if (game) {
        if (beat % 4 === 0) this.tone(120, 0.12, 'sine', 0.22, t0, 0.35, this.music);           // kick
        if (beat % 2 === 1) this.noise(0.03, 8000, 1, 'highpass', 0.05, t0, this.music);        // hat
        if (beat === 4 || beat === 12) this.noise(0.12, 1800, 0.8, 'bandpass', 0.12, t0, this.music); // snare
      } else if (beat % 8 === 6) this.noise(0.03, 9000, 1, 'highpass', 0.03, t0, this.music);
      const arp = [0, 2, 1, 2][beat % 4];
      if (beat % 2 === 0) this.tone(mtof(ch[arp] + 24), sixteenth * 1.6, 'sine', game ? 0.03 : 0.045, t0, 0, this.music);
      this.step++; this.next += sixteenth;
    }
  }
}

export const haptic = (settings, pattern) => { if (settings.vibration && navigator.vibrate) try { navigator.vibrate(pattern); } catch { /* unsupported */ } };
