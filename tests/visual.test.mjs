// Camera-based movement tracking on synthetic camera frames
import { FlowEstimator, BobStepDetector } from '../public/js/visual-motion.js';
let failures = 0;
const ok = (c, m) => { if (!c) { failures++; console.log('  FAIL', m); } else console.log('  ok  ', m); };
let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
// a "room" texture bigger than the view; the camera looks at a window of it
const TW = 400, TH = 200, tex = new Float32Array(TW * TH);
for (let y = 0; y < TH; y++) for (let x = 0; x < TW; x++) tex[y * TW + x] = 90 + 35 * Math.sin(x * 0.21 + y * 0.13) + 25 * Math.sin(x * 0.09 - y * 0.31 + 1);
for (let k = 0; k < 160; k++) { const cx = rnd() * TW, cy = rnd() * TH, r = 4 + rnd() * 14, v = rnd() * 200;
  for (let y = Math.max(0, cy - r | 0); y < Math.min(TH, cy + r); y++) for (let x = Math.max(0, cx - r | 0); x < Math.min(TW, cx + r); x++) if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) tex[y * TW + x] = v; }
const view = (ox, oy) => { const g = new Uint8Array(64 * 48); for (let y = 0; y < 48; y++) for (let x = 0; x < 64; x++) {
  const sx = x + ox, sy = y + oy, x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
  const s = (a, b) => tex[Math.min(TH - 1, Math.max(0, b)) * TW + Math.min(TW - 1, Math.max(0, a))];
  g[y * 64 + x] = Math.min(255, (s(x0, y0) * (1 - fx) + s(x0 + 1, y0) * fx) * (1 - fy) + (s(x0, y0 + 1) * (1 - fx) + s(x0 + 1, y0 + 1) * fx) * fy + (rnd() - 0.5) * 6); } return g; };

console.log('Image shift');
const f = new FlowEstimator(); f.push(view(100, 60)); const m = f.push(view(102.5, 58.7));
ok(Math.abs(m.dx + 2.5) < 0.35 && Math.abs(m.dy - 1.3) < 0.35, `measures picture shift: got (${m.dx.toFixed(2)}, ${m.dy.toFixed(2)}), expected (-2.5, 1.3)`);
const blank = new FlowEstimator(); blank.push(new Uint8Array(3072).fill(90)); ok(!blank.push(new Uint8Array(3072).fill(92)).ok, 'a blank wall is reported as "no data", not as movement');

function walk(rate, seconds, turnPxPerS = 0, fps = 30) {
  const fl = new FlowEstimator(), det = new BobStepDetector(); let steps = 0, yawPx = 0, prevOk = 0;
  for (let i = 0; i < seconds * fps; i++) {
    const t = i / fps;
    const bob = rate ? 3.2 * Math.sin(2 * Math.PI * rate * t) + 0.6 * Math.sin(2 * Math.PI * rate * 2 * t + 1) : 0.15 * Math.sin(t * 2);
    const r = fl.push(view(150 + turnPxPerS * t + (rnd() - 0.5) * 0.3, 70 + bob));
    if (!r.ok) continue; prevOk++;
    yawPx += r.dx;
    if (det.push(r.dy, t, 1 / fps)) steps++;
  }
  return { steps, cadence: det.cadence, yawPx };
}
console.log('Steps and turning from the camera');
const still = walk(0, 8); ok(still.steps === 0, `holding still: ${still.steps} steps`);
const w = walk(1.8, 10); ok(Math.abs(w.steps - 18) <= 2, `walking at 1.8 steps/s for 10 s: ${w.steps} steps`);
const r = walk(3.0, 10); ok(Math.abs(r.steps - 30) <= 3 && r.cadence > 2.3, `running at 3 steps/s: ${r.steps} steps, cadence ${r.cadence.toFixed(2)}`);
const t = walk(0, 4, 8); ok(Math.abs(t.yawPx + 32) < 4, `turning right 8 px/s for 4 s: picture slid ${t.yawPx.toFixed(1)} px (expected -32 → yaw to the right)`);
console.log(failures ? `\n${failures} FAILED` : '\nALL CAMERA-TRACKING TESTS PASSED');
process.exit(failures ? 1 : 0);
