// AR Volleyball – app shell: screens, game loop, camera rig, HUD, modes.
import * as THREE from 'three';
import { World, FPArms } from './render/scene.js';
import { Game } from './core/game.js';
import { FORMATS } from './core/rules.js';
import { TouchControls } from './ui/controls.js';
import { Audio, haptic } from './audio.js';
import { loadSettings, saveSettings, DEFAULTS } from './settings.js';
import { CameraFeed, Gyro, xrSupported, XRPlacement, cameraPermissionState } from './ar.js';
import { hostRoom, joinRoom, detectBackend, normaliseCode } from './net/transport.js';
import { HostSession, GuestSession } from './net/session.js';
import { Tutorial } from './tutorial.js';
import { BodyMotion } from './motion.js';
import { CameraMotion } from './visual-motion.js';
import { PlayArea, AreaTracker } from './core/playarea.js';
import { drawAreaMap } from './ui/setup.js';
import { CourtAdjust } from './ui/adjust.js';
import { strideFromHeight } from './core/playarea.js';

const $ = (id) => document.getElementById(id);
const S = loadSettings();
const save = () => saveSettings(S);
const audio = new Audio(S);
const DEG = Math.PI / 180;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- boot
const loadBar = $('load-bar'), loadText = $('load-text');
const progress = async (p, t) => { loadBar.style.width = p + '%'; loadText.textContent = t; await wait(30); };

let adjust, motion, camMotion, renderer, world, camera, armsScene, arms, armsRoot, camDummy, feed, gyro, xr, xrOk = false;
let mode = 'menu', ctx = null, menuGame = null, menuT = 0;
let lastT = performance.now();
window.__arvb = { get ctx() { return ctx; }, get world() { return world; }, S, lookAim: () => lookAim(), get adjust() { return adjust; }, get camera() { return camera; } }; // debugging hook

async function boot() {
  await progress(10, 'Starting graphics…');
  renderer = createRenderer();
  if (!renderer) {
    const inApp = /FBAN|FBAV|Instagram|Line\/|; wv\)|WebView/i.test(navigator.userAgent);
    $('load-text').innerHTML = '⚠ This browser could not start 3D graphics (WebGL).<br>' +
      (inApp ? 'You are in an app\'s built-in browser – open this link in <b>Chrome</b> (Android) or <b>Safari</b> (iPhone).'
        : 'Open the link in <b>Chrome</b> or <b>Safari</b>, turn off battery-saver mode, and make sure “Use hardware acceleration” is on (Chrome → Settings → System), then reload.');
    $('load-text').style.cssText = 'color:#ffb0b0;line-height:1.5;font-size:14px';
    return;
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = S.quality !== 'low'; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.xr.enabled = true;
  // the phone can drop the 3D context (memory pressure, app switch): tell the player instead of freezing
  $('gl').addEventListener('webglcontextlost', (e) => { e.preventDefault(); toast('Graphics were paused by the phone – tap to continue (reload if it stays black)', 5000); });
  $('gl').addEventListener('webglcontextrestored', () => toast('Graphics restored ✓'));
  applyPixelRatio();
  camera = new THREE.PerspectiveCamera(S.fov, innerWidth / innerHeight, 0.05, 200);
  camDummy = new THREE.PerspectiveCamera();
  await progress(30, 'Building the court…');
  world = new World(S.quality);
  world.setQuality(S.quality, renderer);
  await progress(55, 'Creating players…');
  armsScene = new THREE.Scene();
  armsScene.add(new THREE.HemisphereLight(0xffffff, 0x556677, 2.2));
  const dl = new THREE.DirectionalLight(0xffffff, 1.2); dl.position.set(0.3, 1, 0.5); armsScene.add(dl);
  armsRoot = new THREE.Group(); armsScene.add(armsRoot);
  arms = new FPArms(0); armsRoot.add(arms.group);
  feed = new CameraFeed($('cam'));
  feed.onEnded = () => { if (ctx) { toast('Camera stopped – playing without camera', 3000); document.body.classList.remove('camera-on'); world.setPassthrough(false); renderer.setClearColor(0x000000, 1); } };
  gyro = new Gyro();
  motion = new BodyMotion(gyro);
  camMotion = new CameraMotion($('cam'));
  adjust = new CourtAdjust({
    root: $('adj-touch'), world,
    getCamera: () => (renderer.xr.isPresenting ? renderer.xr.getCamera() : camera),
    floorY: () => ctx?.floorY ?? 0,
    onChange: (c) => { $('adj-size').textContent = `${(c.W).toFixed(2)} m × ${(c.L).toFixed(2)} m`; },
  });
  $('adj-eye').value = S.eyeHeight; $('adj-eye-v').textContent = S.eyeHeight.toFixed(2) + ' m';
  $('adj-eye').oninput = () => { S.eyeHeight = +$('adj-eye').value; $('adj-eye-v').textContent = S.eyeHeight.toFixed(2) + ' m'; save(); };
  $('adj-reset').onclick = () => { clickSound(); adjust.reset(ctx?.adjustAt); if (ctx && !renderer.xr.isPresenting) ctx.placeInView = 3; };
  $('adj-done').onclick = () => { clickSound(); finishAdjust(); };
  $('ready-play').onclick = () => { clickSound(); readyPlay(); };
  $('ready-measure').onclick = () => { clickSound(); measureSteps(); };
  xr = new XRPlacement(renderer, world.scene, world.arena);
  xr.onEnd = () => { if (ctx) endPlay(); };
  startMenuMatch();
  await progress(75, 'Warming up shaders…');
  world.update(menuGame, 0.016, camera, -1, false);
  renderer.compile(world.scene, camera);
  await progress(88, 'Checking AR support…');
  xrOk = await xrSupported();
  buildMenus();
  addEventListener('resize', onResize); onResize();
  renderer.setAnimationLoop(frame);
  await progress(100, 'Ready!');
  await wait(250);
  const join = new URLSearchParams(location.search).get('join');
  if (join) { history.replaceState(null, '', location.pathname); openJoin('friend', normaliseCode(join)); }
  else show('menu');
  // first touch anywhere unlocks audio (browsers require a gesture)
  addEventListener('pointerdown', () => feed?.resume());
  addEventListener('pointerdown', () => { audio.init(); audio.setMusic(mode === 'play' ? 'game' : 'menu'); }, { once: true });
}

// Try the best graphics settings first, then simpler ones (older phones, battery saver, in-app browsers)
function createRenderer() {
  const canvas = $('gl');
  const tries = [
    { antialias: S.quality !== 'low', alpha: true, powerPreference: 'high-performance' },
    { antialias: false, alpha: true, powerPreference: 'default' },
    { antialias: false, alpha: true, powerPreference: 'low-power', precision: 'mediump', failIfMajorPerformanceCaveat: false },
  ];
  for (const opts of tries) {
    try { const r = new THREE.WebGLRenderer({ canvas, ...opts }); if (opts !== tries[0]) { S.quality = 'low'; } return r; }
    catch (e) { console.warn('WebGL attempt failed', opts, e.message); }
  }
  return null;
}
function applyPixelRatio() {
  const dpr = devicePixelRatio || 1;
  renderer.setPixelRatio(S.quality === 'low' ? Math.min(dpr, 1) : S.quality === 'medium' ? Math.min(dpr, 1.5) : Math.min(dpr, 2));
}
function onResize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
}

// ---------------------------------------------------------------- menus / screens
const SCREENS = ['loading', 'setup', 'menu', 'solo', 'team', 'friend', 'join', 'lobby', 'camsetup', 'settings', 'howto', 'game-ui'];
function show(id) {
  for (const s of SCREENS) $(s).classList.toggle('show', s === id);
  if (id === 'settings') renderSettings();
}
function clickSound() { audio.init(); audio.click(); haptic(S, 8); }

function startMenuMatch() {
  menuGame = new Game({ teamSize: 1, format: FORMATS.quick, countdown: 1.5 });
  menuGame.addPlayer({ id: 101, team: 0, bot: true, difficulty: 'medium' });
  menuGame.addPlayer({ id: 102, team: 1, bot: true, difficulty: 'hard' });
  menuGame.start();
}

let soloDiff = S.difficulty, afterCamera = null, settingsBack = 'menu';

function buildMenus() {
  document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => {
    clickSound();
    const g = b.dataset.go;
    if (g === 'play') return openCamSetup(() => startSolo(S.difficulty), true);
    if (g === 'settings') settingsBack = 'menu';
    show(g);
  }));
  const fmtOpts = Object.entries(FORMATS).map(([k, f]) => `<option value="${k}">${f.label}</option>`).join('');
  for (const id of ['solo-format', 'team-format', 'friend-format']) { $(id).innerHTML = fmtOpts; $(id).value = S.format; }
  // solo
  const diffs = document.querySelectorAll('.diff');
  const selDiff = (d) => { soloDiff = d; diffs.forEach((x) => x.classList.toggle('sel', x.dataset.diff === d)); };
  diffs.forEach((b) => b.addEventListener('click', () => { clickSound(); selDiff(b.dataset.diff); }));
  selDiff(soloDiff);
  $('solo-start').onclick = () => {
    clickSound(); S.difficulty = soloDiff; S.format = $('solo-format').value; save();
    openCamSetup(() => startSolo(soloDiff), true);
  };
  // team
  // the camera is chosen before the room opens, so the host can start the match straight from the lobby
  $('team-create').onclick = () => { clickSound(); const a = [+$('team-size').value, $('team-format').value, $('team-fill').checked]; openCamSetup(() => { onlineCamReady = true; createRoom('team', ...a); }, false, 'team'); };
  $('team-join').onclick = () => { clickSound(); openJoin('team'); };
  // friend
  $('friend-name').value = S.name;
  $('friend-name').onchange = () => { S.name = $('friend-name').value.trim() || 'Player'; save(); };
  $('friend-invite').onclick = () => { clickSound(); const a = [+$('friend-size').value, $('friend-format').value, true]; openCamSetup(() => { onlineCamReady = true; createRoom('friend', ...a); }, false, 'friend'); };
  $('friend-join').onclick = () => { clickSound(); openJoin('friend'); };
  // join
  $('join-code').addEventListener('input', (e) => { e.target.value = normaliseCode(e.target.value).slice(0, 6); });
  $('join-go').onclick = () => { clickSound(); doJoin(); };
  $('join-back').onclick = () => { clickSound(); show(joinFrom); };
  // lobby
  $('lobby-copy').onclick = () => { clickSound(); copyText(lobbyCode, 'Code copied'); };
  $('lobby-share').onclick = () => { clickSound(); shareInvite(); };
  $('lobby-leave').onclick = () => { clickSound(); leaveRoom(); show('menu'); };
  $('lobby-start').onclick = () => { clickSound(); goFullscreen(); hostSession?.start(); };
  document.querySelectorAll('[data-team]').forEach((b) => b.onclick = () => {
    clickSound(); const t = +b.dataset.team;
    if (hostSession) hostSession.setTeam('host', t); else guestSession?.setTeam(t);
  });
  // camera setup
  $('cam-back').onclick = () => { clickSound(); feed.stop(); show(camBack); };
  $('cam-start').onclick = async () => {
    clickSound();
    const btn = $('cam-start'), status = $('cam-status');
    if (btn.disabled) return;
    const sensors = requestSensors(false, true);
    btn.disabled = true; btn.textContent = 'OPENING CAMERA…';
    status.classList.remove('error'); status.textContent = 'Asking for camera permission – tap “Allow” if your phone asks.';
    // ask for the camera FIRST; fullscreen / rotation at the same moment can cancel the permission popup
    const ok = await feed.start(S.cameraRes);
    btn.disabled = false; btn.textContent = 'USE BACK CAMERA';
    if (!ok) {
      status.classList.add('error'); status.textContent = '⚠ ' + feed.error;
      $('cam-none').classList.add('pulse');
      return;
    }
    status.textContent = 'Back camera on ✓';
    if (!(await sensors)) return;
    goFullscreen();
    camChoice = 'camera'; proceed();
  };
  $('cam-none').onclick = async () => { clickSound(); if (!(await requestSensors(false))) return; goFullscreen(); feed.stop(); camChoice = 'none'; proceed(); };
  $('cam-xr').onclick = () => { clickSound(); feed.stop(); camChoice = 'xr'; proceed(); };
  $('menu-stadium').hidden = true;
  document.querySelectorAll('[data-move]').forEach((b) => b.onclick = () => { clickSound(); S.moveMode = b.dataset.move; save(); renderMovePick(); });
  // how to play
  const acts = [
    ['move', 'MOVE', 'Joystick mode: drag the joystick (left side). Body mode: walk and run with your phone – your player follows you. Jump for real to jump.'],
    ['jump', 'JUMP', 'Vertical jump. Run then jump for a higher approach jump. No double jumps – land first.'],
    ['throw', 'THROW', 'Toss the ball up to start an overhand or jump serve. In a rally it pops the ball up to yourself.'],
    ['serve', 'SERVE', 'Tap: underhand serve. After THROW: overhand serve. JUMP + SERVE in the air: jump serve. Hold for power, aim with the joystick.'],
    ['pass', 'PASS', 'Forearm pass for low balls. Sends the ball up for a set; joystick forward sends it over the net.'],
    ['set', 'SET', 'Overhead set for balls above your head. Sends the ball high near the net.'],
    ['spike', 'SPIKE', 'Attack a high ball. JUMP then SPIKE (or both together) for full power. Joystick aims; back = deep, forward = short.'],
    ['block', 'BLOCK', 'Hands up at the net. BLOCK + JUMP together to stop spikes. Blocks don\'t count as a touch.'],
    ['tap', 'LEFT / RIGHT HAND', 'One-touch hit with that hand when the ball is near it. The ball goes where you LOOK: look up = up, straight = forward over the net, look down = down (a smash if the ball is high and you jump).'],
  ];
  $('howto-grid').innerHTML = acts.map(([k, t, d]) => `<div class="hcard"><div class="demo demo-${k}"><div class="net"></div><div class="fig"></div><div class="b"></div></div><b>${t}</b><p>${d}</p></div>`).join('');
  $('howto-tutorial').onclick = () => { clickSound(); openCamSetup(startTutorial, true, 'howto'); };
  $('settings-back').onclick = () => { clickSound(); show(settingsBack); };
  // HUD
  $('pause-btn').onclick = () => { clickSound(); setPause(true); };
  $('p-resume').onclick = () => { clickSound(); setPause(false); };
  $('p-restart').onclick = () => { clickSound(); restartMatch(); };
  $('p-quit').onclick = () => { clickSound(); endPlay(); };
  $('p-view').onclick = () => { clickSound(); const m = ['first', 'chase', 'broadcast']; S.viewMode = m[(m.indexOf(S.viewMode) + 1) % 3]; save(); updateViewLabel(); };
  $('p-calib').onclick = () => { clickSound(); if (ctx?.adjustable && (camChoice === 'camera' || xr.placed)) { $('pause').hidden = true; startAdjust(undefined); } else toggleCalib(); };
  $('r-again').onclick = () => { clickSound(); restartMatch(); };
  $('r-diff').onclick = () => { clickSound(); endPlay(); show('solo'); };
  $('r-menu').onclick = () => { clickSound(); endPlay(); };
  $('tut-skip').onclick = () => { clickSound(); ctx?.tutorial?.skip(); };
  $('tut-exit').onclick = () => { clickSound(); endPlay(); show('howto'); };
  $('xr-place-btn').onclick = () => {
    clickSound();
    if (xr.place(renderer.xr.getCamera())) {
      $('xr-place').hidden = true;
      if (ctx) { ctx.floorY = xr.floorY; startAdjust({ x: world.arena.position.x, z: world.arena.position.z, yaw: world.arena.rotation.y }); }
    }
    else toast('No floor found yet – keep moving the phone slowly');
  };
  detectBackend().then((b) => {
    $('net-note').textContent = b === 'ws'
      ? 'Online play uses this game\'s relay server. Players on any network can join with the code.'
      : 'Online play uses peer-to-peer WebRTC (PeerJS). If players can\'t connect on mobile data, try Wi-Fi, or host the game with its relay server.';
  });
}

function toast(text, ms = 1800) {
  const t = $('toast'); t.textContent = text; t.classList.add('show');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), ms);
}
async function copyText(text, msg) {
  try { await navigator.clipboard.writeText(text); }
  catch { const i = document.createElement('input'); i.value = text; document.body.appendChild(i); i.select(); document.execCommand('copy'); i.remove(); }
  toast(msg);
}
function goFullscreen() {
  const el = document.documentElement;
  if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen({ navigationUI: 'hide' }).then(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => {});
}

// after the camera choice: start (with the back camera, the game begins by sizing the court on your floor)
function proceed() { if (S.moveMode === 'body' && feed.active) camMotion.start(); afterCamera?.(); }
// ---------------------------------------------------------------- camera setup
let camChoice = 'none', camBack = 'menu', camAllowXR = false;
// Body movement needs the motion + orientation sensors. iOS only grants them from a tap.
async function requestSensors(xrMode, cameraOn = false) {
  const body = S.moveMode === 'body';
  if (!body && !S.gyro && !cameraOn) return true;
  if (body && xrMode) return true; // WebXR tracks the phone itself
  // never hang here: if the browser doesn't answer, carry on (the game falls back to the joystick if no sensor data arrives)
  const timeout = new Promise((res) => setTimeout(() => res(['timeout', 'timeout']), 12000));
  const [m, o] = await Promise.race([Promise.all([body ? motion.enable() : Promise.resolve(true), gyro.enable()]), timeout]);
  if (m === 'timeout') { motion.listen(); gyro.listen(); return true; }
  if (!body && !o) return true; // camera without gyro still works (the court then moves with the phone)
  if (body && (!m || !o)) {
    const st = $('cam-status'); st.classList.add('error');
    st.textContent = '⚠ Motion sensors are not available or permission was refused. On iPhone: Settings → Safari → Motion & Orientation Access → On, then reload. Or switch MOVEMENT to JOYSTICK.';
    return false;
  }
  return true;
}
function renderMovePick() {
  document.querySelectorAll('[data-move]').forEach((b) => b.classList.toggle('sel', b.dataset.move === S.moveMode));
  const body = S.moveMode === 'body';
  const xrBody = body && camAllowXR && xrOk;
  $('move-info').innerHTML = !body
    ? 'Move your player with the on-screen joystick. Buttons do the hits.'
    : (xrBody
      ? '<b>Walk and run for real</b> to reach the ball – tap <b>WALK IN AR</b> for exact tracking of where your phone is in the room. '
      : '<b>Walk and run for real</b> to reach the ball – your steps move your player (faster steps = running). ')
      + 'With the back camera you first <b>pinch the court</b> to the size of your floor space; your half of it is where you run. Jump for real to jump; the buttons do the hits.';
  $('safety-tip').innerHTML = body
    ? '<b>Stay safe.</b> You will walk and run – use an open area with no stairs, furniture or people close by, and glance up often.'
    : '<b>Stay safe.</b> You play with the joystick, so you don\'t need to walk. Keep the area clear.';
  $('cam-xr').textContent = body ? 'WALK IN AR (BEST TRACKING)' : 'PLACE ON FLOOR (AR)';
}
async function openCamSetup(next, allowXR, back) {
  camBack = back || (document.querySelector('.screen.show')?.id ?? 'menu');
  if (camBack === 'camsetup' || camBack === 'loading') camBack = 'menu';
  afterCamera = next; camAllowXR = allowXR;
  $('cam-xr').hidden = !(allowXR && xrOk);
  renderMovePick();
  $('cam-start').hidden = false;
  const perm = await cameraPermissionState();
  const problem = CameraFeed.environmentProblem() || (CameraFeed.framed() && perm !== 'granted' ? 'You are playing inside a preview window – if the camera does not open, open the game directly in Chrome or Safari.' : null);
  $('cam-status').classList.toggle('error', !!problem || perm === 'denied');
  $('cam-none').classList.remove('pulse');
  $('cam-status').textContent = feed.active ? 'Back camera on ✓' : problem ? '⚠ ' + problem : perm === 'granted' ? 'Camera permission granted' : perm === 'denied' ? '⚠ Camera is blocked – tap the lock/ⓘ icon by the address bar → Permissions → Camera → Allow, then reload.' : '';
  $('cam-note').textContent = xrOk
    ? 'PLACE ON FLOOR uses WebXR to detect the real floor and anchors the court to it (Solo mode).'
    : 'This browser shows the live camera behind the 3D court, but cannot detect the floor (no WebXR AR). Use “Recalibrate” in the pause menu to line the court up, or turn on gyro look-around in Settings.';
  if (!S.cameraFeed) { $('cam-start').hidden = true; $('cam-status').textContent = 'Camera is off in Settings.'; }
  show('camsetup');
}

// ---------------------------------------------------------------- play contexts
let controls = null;
function makeControls() {
  controls = new TouchControls($('controls'), S, {
    onMove: (x, y) => { if (!ctx) return; if (ctx.kind === 'guest') ctx.session.input(x, y); else ctx.game.setInput(ctx.localId, x, y); },
    onPress: (a) => {
      audio.init(); haptic(S, a === 'spike' ? 20 : 10);
      if (!ctx || ctx.game.paused) return;
      const look = a === 'hitL' || a === 'hitR' ? lookAim() : undefined;
      if (ctx.kind === 'guest') ctx.session.press(a, look); else ctx.game.press(ctx.localId, a, look);
    },
    onRelease: (a) => {
      if (!ctx) return;
      if (ctx.kind === 'guest') ctx.session.release(a); else ctx.game.release(ctx.localId, a);
    },
  });
}

function beginPlay(c) {
  ctx = { evq: [], ...c };
  ctx.body = S.moveMode === 'body';
  ctx.bodyXR = ctx.body && camChoice === 'xr';
  ctx.bodyStart = performance.now();
  if (ctx.body && !ctx.bodyXR) gyro.base = null; // the way you face now = towards the net
  camMotion.reset(); ctx.source = null;
  motion.stride = camMotion.stride = S.stride || strideFromHeight(S.playerHeight);
  // with the back camera / AR you first size the court on your floor; you only see your own two hands
  ctx.adjustable = camChoice === 'camera' || camChoice === 'xr';
  if (ctx.adjustable) S.viewMode = 'first';
  world.startMark.visible = false;
  if (ctx.body && !ctx.adjustable) setupArea({ x: S.areaW / 9.4, z: S.areaD / 8.7, y: 1 }); // no camera: virtual stadium; your room (Settings) maps onto your half
  if (ctx.body && !ctx.bodyXR) camMotion.start();
  mode = 'play';
  arms.group.parent.remove(arms.group);
  const me = ctx.game.player(ctx.localId);
  arms = new FPArms(me.team); armsRoot.add(arms.group);
  if (camChoice === 'xr') {
    world.setPassthrough(true, S.courtOpacity);
    renderer.setClearColor(0x000000, 0);
    ctx.game.paused = true;
    xr.start($('game-ui'), 1).then(() => { $('xr-place').hidden = false; }).catch((e) => { toast('AR failed: ' + e.message, 3000); camChoice = 'camera'; ctx.game.paused = false; beginCameraFeedMode(); });
  } else beginCameraFeedMode();
  if (camChoice === 'camera') startAdjust(null);
  document.body.classList.add('playing');
  makeControls();
  $('controls').classList.toggle('body-mode', ctx.body);
  $('step-meter').hidden = !ctx.body; $('minimap').hidden = !ctx.body;
  $('p-view').hidden = ctx.adjustable;
  $('xr-place').querySelector('p').innerHTML = ctx.bodyXR
    ? 'Point the phone at the floor in front of you.<br>When the yellow ring appears, tap PLACE COURT – then pinch it to the size you want.'
    : 'Move the phone slowly to find the floor.<br>When the yellow ring appears, tap PLACE COURT.';
  $('pause').hidden = true; $('results').hidden = true; $('tut-panel').hidden = !ctx.tutorial && ctx.kind !== 'tutorial';
  $('net-ping').textContent = ctx.kind === 'host' ? `HOST · ${lobbyCode}` : '';
  $('p-restart').hidden = ctx.kind === 'guest';
  $('r-diff').hidden = ctx.kind !== 'solo';
  updateViewLabel();
  show('game-ui');
  audio.setMusic('game'); audio.setCrowd(true);
  camera.position.set(0, 1.7, 9); hud.cache = {};
  if (ctx.body && !ctx.adjustable) toast('Face the net and start moving!', 2200);
}
function beginCameraFeedMode() {
  const on = camChoice === 'camera' && feed.active;
  document.body.classList.toggle('camera-on', on);
  world.setPassthrough(on, S.courtOpacity);
  renderer.setClearColor(0x000000, on ? 0 : 1);
}

function newSoloGame(diff) {
  const g = new Game({ teamSize: 1, format: FORMATS[S.format] || FORMATS.single });
  const me = g.addPlayer({ id: 1, team: 0, name: S.name }); me.label = '';
  const ai = g.addPlayer({ id: 2, team: 1, name: 'AI', bot: true, difficulty: diff }); ai.label = `AI · ${diff.toUpperCase()}`;
  g.start();
  return g;
}
function startSolo(diff) { beginPlay({ kind: 'solo', game: newSoloGame(diff), localId: 1, diff }); }

function startTutorial() {
  const g = new Game({ teamSize: 1, practice: true, countdown: 0 });
  const me = g.addPlayer({ id: 1, team: 0, name: S.name }); me.label = '';
  const coach = g.addPlayer({ id: 2, team: 1, name: 'Coach' }); coach.label = 'COACH';
  g.start(); g.state = 'free';
  const ui = {
    show: (step, text, btns) => { $('tut-step').textContent = step; $('tut-text').innerHTML = text; ctx && (ctx.tutHint = btns); },
    success: () => { const p = $('tut-panel'); p.classList.remove('tut-done'); void p.offsetWidth; p.classList.add('tut-done'); audio.point(true); haptic(S, [20, 30, 20]); },
    finish: () => {
      S.tutorialDone = true; save();
      $('res-title').textContent = 'TUTORIAL COMPLETE!'; $('res-score').textContent = 'You know every move. Time for a real match.';
      $('r-again').textContent = 'PLAY SOLO'; $('r-again').onclick = () => { clickSound(); endPlay(); show('solo'); };
      $('r-diff').hidden = true; $('results').hidden = false;
    },
  };
  beginPlay({ kind: 'tutorial', game: g, localId: 1 });
  ctx.tutHint = new Set();
  ctx.tutorial = new Tutorial(g, 1, ui);
  $('tut-panel').hidden = false;
}

function restartMatch() {
  if (!ctx) return;
  $('results').hidden = true; $('pause').hidden = true;
  if (ctx.kind === 'solo') { ctx.game = newSoloGame(ctx.diff); hud.cache = {}; }
  else if (ctx.kind === 'tutorial') { endPlay(); startTutorial(); }
  else if (ctx.kind === 'host') hostSession.start();
}

function setPause(v) {
  if (!ctx) return;
  $('pause').hidden = !v; $('calib').hidden = true;
  if (ctx.kind === 'guest') ctx.session.pause(v);
  else if (ctx.kind === 'host') hostSession.setPaused(v);
  else ctx.game.paused = v;
  controls?.reset();
}

function endPlay() {
  if (renderer.xr.isPresenting) { xr.onEnd = null; xr.end(); setTimeout(() => { xr.onEnd = () => { if (ctx) endPlay(); }; }, 500); }
  world.arena.position.set(0, 0, 0); world.arena.rotation.set(0, 0, 0); world.arena.scale.setScalar(1); world.arena.visible = true;
  ctx = null; mode = 'menu';
  leaveRoom();
  feed.stop(); gyro.disable(); motion.disable(); camMotion.stop();
  $('minimap').hidden = true; $('go-start').hidden = true; $('adjust').hidden = true; $('ready').hidden = true;
  $('game-ui').classList.remove('adjusting'); world.startMark.visible = false; $('p-view').hidden = false;
  if (armsRoot.parent !== armsScene) armsScene.add(armsRoot);
  $('step-meter').hidden = true;
  document.body.classList.remove('playing', 'camera-on');
  world.setPassthrough(false); renderer.setClearColor(0x000000, 1);
  world.hideLocal = false;
  $('controls').innerHTML = ''; controls = null;
  $('results').hidden = true; $('pause').hidden = true; $('xr-place').hidden = true; $('tut-panel').hidden = true;
  $('r-again').textContent = 'REMATCH'; $('r-again').onclick = () => { clickSound(); restartMatch(); };
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  audio.setMusic('menu'); audio.setCrowd(false);
  show('menu');
}

// ---------------------------------------------------------------- online rooms
let hostSession = null, guestSession = null, lobbyCode = '', lobbyMode = 'team', joinFrom = 'team';
async function createRoom(kind, teamSize, formatKey, fillBots) {
  lobbyMode = kind;
  const back = kind;
  $('lobby-title').textContent = kind === 'friend' ? 'PRIVATE MATCH' : 'TEAM ROOM';
  $('lobby-code').textContent = '······'; $('lobby-status').textContent = 'Creating room…';
  $('lobby-start').hidden = false; $('lobby-start').disabled = true; $('lobby-share').hidden = false;
  show('lobby');
  try {
    const net = await hostRoom({ cap: teamSize * 2, meta: { mode: kind } });
    hostSession = new HostSession(net, { mode: kind, teamSize, formatKey, fillBots, name: S.name, difficulty: S.difficulty });
    lobbyCode = net.code;
    hostSession.onLobby = renderLobby;
    hostSession.onStart = (g, pid) => openOrStart(() => beginPlay({ kind: 'host', game: g, localId: pid, session: hostSession }));
    hostSession.onLeaveDuringMatch = (name) => toast(`${name} left – AI took over`);
    hostSession.onError = (msg) => { toast(msg, 3000); };
    hostSession.pushLobby();
  } catch (e) {
    $('lobby-status').textContent = '⚠ ' + e.message;
    hostSession = null;
    setTimeout(() => { if (!hostSession && $('lobby').classList.contains('show')) show(back); }, 3500);
  }
}
// online games start from the lobby; the camera is chosen once, before the first match
let onlineCamReady = false;
function openOrStart(start) {
  if (ctx && (ctx.kind === 'host' || ctx.kind === 'guest')) { // rematch: swap in the new game
    ctx = null;
  }
  if (onlineCamReady) { start(); return; }
  openCamSetup(() => { onlineCamReady = true; start(); }, false, 'lobby');
}

function openJoin(from, code = '') {
  joinFrom = from === 'friend' ? 'friend' : 'team';
  $('join-title').textContent = from === 'friend' ? "JOIN FRIEND'S MATCH" : 'JOIN ROOM';
  $('join-code').value = code; $('join-name').value = S.name; $('join-error').textContent = '';
  show('join');
}
async function doJoin() {
  const code = normaliseCode($('join-code').value);
  S.name = $('join-name').value.trim() || 'Player'; save();
  $('join-error').textContent = ''; $('join-go').disabled = true; $('join-go').textContent = 'CONNECTING…';
  try {
    const net = await joinRoom({ code, name: S.name });
    lobbyCode = net.code; lobbyMode = net.meta?.mode || 'team';
    guestSession = new GuestSession(net, S.name);
    guestSession.onLobby = renderLobby;
    guestSession.onStart = (view, you) => openOrStart(() => beginPlay({ kind: 'guest', game: view, localId: you, session: guestSession }));
    guestSession.onEvents = (ev) => { if (ctx) ctx.evq.push(...ev); };
    guestSession.onEnd = () => { if (ctx) { ctx = null; endPlayKeepRoom(); } };
    guestSession.onClose = (msg) => { toast(msg || 'Disconnected', 3000); guestSession = null; if (ctx) endPlay(); else show('menu'); };
    $('lobby-title').textContent = lobbyMode === 'friend' ? 'PRIVATE MATCH' : 'TEAM ROOM';
    $('lobby-code').textContent = lobbyCode; $('lobby-start').hidden = true; $('lobby-share').hidden = true;
    $('lobby-status').textContent = 'Connected – waiting for the host…';
    show('lobby');
    // offer the camera while waiting so the match can start straight away
    openCamSetup(() => { onlineCamReady = true; show('lobby'); }, false, 'lobby');
  } catch (e) {
    $('join-error').textContent = e.message;
  } finally { $('join-go').disabled = false; $('join-go').textContent = 'JOIN'; }
}
function endPlayKeepRoom() {
  document.body.classList.remove('playing'); $('controls').innerHTML = ''; mode = 'menu'; show('lobby');
}
function leaveRoom() {
  hostSession?.close(); guestSession?.close();
  hostSession = null; guestSession = null; onlineCamReady = false;
}
function renderLobby(l) {
  if (!$('lobby').classList.contains('show') && !ctx && !$('camsetup').classList.contains('show')) show('lobby');
  $('lobby-code').textContent = l.code || lobbyCode;
  const myNid = hostSession ? 'host' : guestSession?.net.id;
  for (const t of [0, 1]) {
    const mem = l.members.filter((m) => m.team === t);
    let html = mem.map((m) => `<li class="${m.nid === myNid ? 'you' : ''}">${escapeHtml(m.name)}${m.nid === 'host' ? ' ★' : ''}${m.nid === myNid ? ' (you)' : ''}</li>`).join('');
    for (let i = mem.length; i < l.teamSize; i++) html += `<li class="ai">${l.fillBots && l.teamSize > 1 ? 'AI player' : 'Open spot'}</li>`;
    $('lobby-t' + t).innerHTML = html;
  }
  const n = l.members.length;
  if (hostSession) {
    const can = hostSession.canStart();
    $('lobby-start').disabled = !can;
    $('lobby-status').textContent = l.status === 'playing' ? 'Match in progress' : can ? `${n} / ${l.cap} players – ready to start!` : `${n} / ${l.cap} players – share the code so others can join`;
  } else $('lobby-status').textContent = l.status === 'playing' ? 'Match in progress…' : `${n} / ${l.cap} players – waiting for the host to start`;
}
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function shareInvite() {
  const url = `${location.origin}${location.pathname}?join=${lobbyCode}`;
  const text = `Play AR Volleyball with me! Room code: ${lobbyCode}`;
  if (navigator.share) { try { await navigator.share({ title: 'AR Volleyball', text, url }); return; } catch { /* cancelled */ } }
  copyText(`${text}\n${url}`, 'Invite link copied');
}

// ---------------------------------------------------------------- settings
const SCHEMA = [
  ['h', 'PLAYER'], ['name', 'Your name', 'text'],
  ['h', 'CAMERA & AR'], ['camPerm', 'Camera permission', 'perm'], ['cameraFeed', 'Use back camera', 'bool'],
  ['cameraRes', 'Camera resolution', 'select', [['480', '480p (fast)'], ['720', '720p'], ['1080', '1080p']]],
  ['viewMode', 'View', 'select', [['first', 'First person (arms)'], ['chase', 'Behind player'], ['broadcast', 'TV broadcast']]],
  ['gyro', 'Gyro look-around', 'bool'], ['eyeHeight', 'Eye height', 'range', 1.2, 2.2, 0.05, ' m'], ['pitch', 'Camera tilt', 'range', -30, 10, 1, '°'],
  ['fov', 'Field of view', 'range', 50, 95, 1, '°'], ['courtOpacity', 'Court opacity', 'range', 0.3, 1, 0.05], ['arScale', 'AR court scale (WebXR)', 'range', 0.05, 1, 0.05, '×'],
  ['h', 'GRAPHICS'], ['quality', 'Graphics quality', 'select', [['low', 'Low (fastest)'], ['medium', 'Medium'], ['high', 'High']]], ['marker', 'Landing marker', 'bool'],
  ['h', 'SOUND'], ['sound', 'Sound volume', 'range', 0, 1, 0.05], ['music', 'Music volume', 'range', 0, 1, 0.05], ['vibration', 'Vibration', 'bool'],
  ['h', 'CONTROLS'], ['sensitivity', 'Control sensitivity', 'range', 0.5, 2, 0.05], ['joystickSize', 'Joystick size', 'range', 0.7, 1.5, 0.05],
  ['buttonSize', 'Button size', 'range', 0.7, 1.4, 0.05], ['buttonLayout', 'Button layout', 'select', [['arc', 'Thumb arc'], ['grid', 'Compact grid']]],
  ['swapSides', 'Left-handed (joystick right)', 'bool'],
  ['h', 'MOVEMENT'], ['moveMode', 'Move with', 'select', [['joystick', 'Joystick'], ['body', 'Your body (walk / run)']]],
  ['physJump', 'Jump for real to jump', 'bool'], ['hints', 'Highlight the best button', 'bool'],
  ['h', 'TUTORIAL'], ['tutorial', 'Replay the tutorial', 'action'], ['reset', 'Reset all settings', 'action'],
];
function fieldHtml([key, label, type, a, b, step, unit]) {
  if (key === 'h') return `<h4>${label}</h4>`;
  const v = S[key];
  if (type === 'text') return `<label class="field">${label}<input data-k="${key}" maxlength="14" value="${escapeHtml(v)}"></label>`;
  if (type === 'bool') return `<label class="field">${label}<input type="checkbox" data-k="${key}" ${v ? 'checked' : ''}></label>`;
  if (type === 'select') return `<label class="field">${label}<select data-k="${key}">${a.map(([o, t]) => `<option value="${o}" ${o === String(v) ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
  if (type === 'range') return `<label class="field">${label}<input type="range" data-k="${key}" min="${a}" max="${b}" step="${step}" value="${v}"><span class="val" data-v="${key}">${(+v).toFixed(step < 1 ? 2 : 0)}${unit || ''}</span></label>`;
  if (type === 'perm') return `<label class="field">${label}<span><span id="perm-state">…</span> <button class="btn glass small" data-act="perm">TEST</button></span></label>`;
  if (type === 'action') return `<label class="field">${label}<button class="btn glass small" data-act="${key}">${key === 'reset' ? 'RESET' : key === 'stadium' ? 'OPEN' : 'START'}</button></label>`;
  return '';
}
function renderSettings(container = $('settings-grid'), keys = null) {
  const list = keys ? SCHEMA.filter((s) => keys.includes(s[0])) : SCHEMA;
  container.innerHTML = list.map(fieldHtml).join('');
  container.querySelectorAll('[data-k]').forEach((el) => el.addEventListener('input', () => applySetting(el)));
  container.querySelectorAll('[data-act]').forEach((el) => el.addEventListener('click', async () => {
    clickSound();
    const a = el.dataset.act;
    if (a === 'tutorial') openCamSetup(startTutorial, true, 'settings');
    else if (a === 'reset') { Object.assign(S, DEFAULTS); save(); renderSettings(); applyAll(); }
    else if (a === 'perm') {
      const ok = await feed.start(S.cameraRes); if (ok && mode !== 'play') feed.stop();
      $('perm-state').textContent = ok ? 'granted ✓' : feed.error;
    }
  }));
  const ps = container.querySelector('#perm-state');
  if (ps) cameraPermissionState().then((s) => { ps.textContent = s === 'unknown' ? 'not asked yet' : s; });
}
function applySetting(el) {
  const k = el.dataset.k;
  let v = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value;
  if (k === 'name') v = String(v).trim() || 'Player';
  S[k] = v; save();
  const lab = el.closest('.field')?.querySelector(`[data-v="${k}"]`);
  if (lab) { const spec = SCHEMA.find((s) => s[0] === k); lab.textContent = (+v).toFixed(spec[5] < 1 ? 2 : 0) + (spec[6] || ''); }
  applyAll(k);
}
function applyAll(k) {
  audio.applyVolumes();
  if (!k || k === 'quality') { applyPixelRatio(); world.setQuality(S.quality, renderer); onResize(); }
  if (!k || k === 'courtOpacity') { if (world.passthrough) world.setPassthrough(true, S.courtOpacity); }
  if (!k || k === 'gyro') { if (mode === 'play') { if (S.gyro) gyro.enable(); else gyro.disable(); } }
  if (!k || ['joystickSize', 'buttonSize', 'buttonLayout', 'swapSides'].includes(k)) { if (controls) controls.build(); }
  if (k === 'viewMode') updateViewLabel();
}
function toggleCalib() {
  const c = $('calib');
  c.hidden = !c.hidden;
  if (c.hidden) return;
  renderSettings(c, ['eyeHeight', 'pitch', 'fov', 'courtOpacity', 'gyro']);
  const extra = document.createElement('div'); extra.className = 'row'; extra.style.marginTop = '10px';
  extra.innerHTML = `<button class="btn glass small" id="c-recenter">RECENTRE GYRO</button>${renderer.xr.isPresenting ? '<button class="btn glass small" id="c-replace">REPOSITION COURT</button>' : ''}`;
  c.appendChild(extra);
  $('c-recenter').onclick = () => { gyro.calibrate(); toast('Recentred'); };
  if ($('c-replace')) $('c-replace').onclick = () => { xr.unplace(); $('xr-place').hidden = false; ctx.game.paused = true; $('pause').hidden = true; };
}
function updateViewLabel() { $('p-view').textContent = 'VIEW: ' + { first: 'FIRST PERSON', chase: 'BEHIND PLAYER', broadcast: 'TV BROADCAST' }[S.viewMode]; }

// ---------------------------------------------------------------- court adjust (pinch in the camera view)
function pauseMatch(v) {
  if (ctx.kind === 'host') hostSession.setPaused(v); else if (ctx.kind !== 'guest') ctx.game.paused = v;
}
// at: null = new hand-sized court in front of you; undefined = keep the current court; {x,z,yaw} = start there
function startAdjust(at) {
  ctx.adjusting = true; pauseMatch(true);
  $('game-ui').classList.add('adjusting'); $('adjust').hidden = false; $('ready').hidden = true; $('go-start').hidden = true;
  world.startMark.visible = false;
  if (!renderer.xr.isPresenting && at !== undefined) { gyro.base = null; camMotion.reset(); } // straight ahead now = −z
  if (at !== undefined) { ctx.adjustAt = at; adjust.reset(at); } else adjust.apply();
  ctx.placeInView = at === null ? 45 : 0; // new court: put it where the camera looks (once the gyro has settled)
}
function finishAdjust() {
  ctx.adjusting = false;
  $('adjust').hidden = true; $('game-ui').classList.remove('adjusting');
  const k = adjust.k;
  if (ctx.body) {
    setupArea(k);
    world.startMark.visible = true;
    $('ready-text').innerHTML = ctx.bodyXR
      ? 'Walk to the <span class="y">yellow START mark</span> at your end of the court, face the net, then tap PLAY.'
      : 'Walk to the <span class="y">yellow START mark</span> at your end of the court and <b>face the net</b>. Keep the phone pointed the same way, then tap PLAY.';
    $('ready-measure').hidden = ctx.bodyXR; $('ready-msg').textContent = '';
    $('ready').hidden = false;
  } else { world.startMark.visible = false; pauseMatch(false); }
}
// your play area = your half of the court you drew
function setupArea(k) {
  ctx.k = k;
  ctx.area = new PlayArea(9.4 * k.x, 8.7 * k.z);
  ctx.track = new AreaTracker(ctx.area);
  const me0 = ctx.game.player(ctx.localId);
  const home = ctx.area.toCourt(0, 0, me0.side);
  if (ctx.kind === 'guest') ctx.session.home(home[0], home[1]);
  else { ctx.game.setHome(ctx.localId, home[0], home[1]); if (ctx.game.state === 'countdown' || ctx.game.state === 'serve') { me0.x = home[0]; me0.z = home[1]; } }
  if (me0.side === -1) world.startMark.position.z = -9.3; else world.startMark.position.z = 9.3;
  const mm = $('minimap'); mm.height = Math.round(mm.width * Math.min(1.6, Math.max(0.6, ctx.area.D / ctx.area.W)));
}
function readyPlay() {
  if (measuring) measureSteps();
  $('ready').hidden = true;
  ctx.track.reset(); motion.queue = 0; camMotion.queue = 0; ctx.bodyStart = performance.now();
  pauseMatch(false);
}
// optional: walk from START to the net to measure your exact step length
let measuring = null;
function measureSteps() {
  const src = motion.receiving ? motion : feed.active && camMotion.receiving ? camMotion : null;
  if (!measuring) {
    if (!src) { $('ready-msg').textContent = '⚠ No step data – allow motion sensors or keep the camera pointed at the room.'; return; }
    measuring = { src, start: src.steps };
    $('ready-measure').textContent = '⏹ STOP AT THE NET';
    $('ready-msg').textContent = 'From START, walk normally straight to the net line, then tap STOP.';
    return;
  }
  const steps = measuring.src.steps - measuring.start; measuring = null;
  $('ready-measure').textContent = '📏 MEASURE MY STEPS';
  const dist = 9.3 * ctx.k.z, st = steps >= 2 ? dist / steps : 0;
  if (st >= 0.3 && st <= 1.15) {
    S.stride = st; save(); motion.stride = camMotion.stride = st;
    $('ready-msg').textContent = `✓ ${steps} steps over ${dist.toFixed(1)} m → your step is ${(st * 100).toFixed(0)} cm. Walk back to START and tap PLAY.`;
  } else $('ready-msg').textContent = `${steps} steps for ${dist.toFixed(1)} m doesn't look right – try again at a normal pace.`;
}
function adjustCamera() {
  camera.position.set(0, S.eyeHeight, 0);
  if (gyro.has) camera.quaternion.copy(gyro.leveled(qTmp));
  else camera.quaternion.setFromAxisAngle(XAXIS, -32 * DEG);
  if (camera.fov !== S.fov) { camera.fov = S.fov; camera.updateProjectionMatrix(); }
}

// ---------------------------------------------------------------- per-frame
const _Y = new THREE.Vector3(0, 1, 0);
const v3 = new THREE.Vector3(), v3b = new THREE.Vector3(), qPitch = new THREE.Quaternion(), qTmp = new THREE.Quaternion(), XAXIS = new THREE.Vector3(1, 0, 0);

function frame(t, xrFrame) {
  const now = performance.now();
  const dt = Math.min(0.05, Math.max(0, (now - lastT) / 1000)); lastT = now;
  if (xrFrame) xr.frame(xrFrame);
  if (mode === 'menu' || !ctx) {
    menuGame.update(dt); menuGame.drainEvents();
    if (menuGame.state === 'matchEnd') startMenuMatch();
    world.hideLocal = false;
    world.update(menuGame, dt, camera, -1, false);
    menuT += dt * 0.12;
    camera.position.set(Math.sin(menuT) * 15, 6.5 + Math.sin(menuT * 0.7) * 1.5, Math.cos(menuT) * 15);
    camera.lookAt(0, 1.2, 0);
    if (camera.fov !== 55) { camera.fov = 55; camera.updateProjectionMatrix(); }
    renderer.autoClear = true;
    renderer.render(world.scene, camera);
    return;
  }
  const g = ctx.game;
  if (ctx.adjusting) {
    if (ctx.kind === 'guest') g.update(dt); else { g.update(dt); g.drainEvents(); }
    world.hideLocal = true;
    world.update(g, dt, renderer.xr.isPresenting ? renderer.xr.getCamera() : camera, ctx.localId, false);
    if (!renderer.xr.isPresenting) adjustCamera();
    if (ctx.placeInView > 0) {
      ctx.placeInView--;
      camera.updateMatrixWorld();
      if ((gyro.has && ctx.placeInView < 40) || ctx.placeInView === 0) { if (adjust.placeInView(camera.position) || ctx.placeInView === 0) ctx.placeInView = 0; }
    }
    adjust.update();
    renderer.autoClear = true; renderer.render(world.scene, camera);
    return;
  }
  if (ctx.body && !g.paused) bodyMove(g, dt);
  let events;
  if (ctx.kind === 'guest') {
    if (controls) ctx.session.input(controls.stick.x, controls.stick.y);
    g.update(dt);
    events = ctx.evq; ctx.evq = [];
    $('net-ping').textContent = `${Math.round(ctx.session.rtt)} ms`;
  } else {
    g.update(dt);
    events = g.drainEvents();
    if (ctx.kind === 'host') hostSession?.tick(dt, events);
  }
  ctx.tutorial?.update(dt, events);
  handleEvents(events);
  if (!ctx) return; // ended by an event
  bodyStateCheck(g);
  const me = g.player(ctx.localId);
  const xrOn = renderer.xr.isPresenting;
  world.hideLocal = (!xrOn && S.viewMode === 'first') || ctx.bodyXR; // you only see your own two hands
  world.update(g, dt, xrOn ? renderer.xr.getCamera() : camera, ctx.localId, S.marker && ctx.kind !== 'tutorial');
  if (xrOn && ctx.bodyXR) {
    // the court stays on your floor; your hands follow the phone
    if (armsRoot.parent !== world.scene) world.scene.add(armsRoot);
    if (xr.viewer) { armsRoot.position.set(xr.viewer.x, xr.viewer.y, xr.viewer.z); armsRoot.quaternion.copy(xr.viewerQ); }
  }
  if (!xrOn) updateCamera(g, me, dt);
  arms.animate(me.anim, me.animT, dt);
  updateHud(g, me);
  if (xrOn) { renderer.autoClear = true; renderer.render(world.scene, camera); return; }
  renderer.autoClear = false;
  renderer.clear();
  renderer.render(world.scene, camera);
  if (S.viewMode === 'first') {
    armsRoot.position.copy(camera.position); armsRoot.quaternion.copy(camera.quaternion);
    renderer.clearDepth(); renderer.render(armsScene, camera);
  }
}

function sensorProblem() {
  if (CameraFeed.framed()) return 'the game is open inside a preview window, which blocks sensors – open its https:// link in Chrome or Safari';
  if (!window.isSecureContext) return 'the page is not https://';
  if (typeof DeviceMotionEvent === 'undefined') return 'this browser has no motion-sensor support';
  if (!matchMedia('(pointer: coarse)').matches) return 'this device (a computer?) has no motion sensors';
  if (/iPhone|iPad|iPod/.test(navigator.userAgent)) return 'motion access is off – iPhone Settings → Safari → Motion & Orientation Access → On, then reload';
  return 'motion sensors are blocked – Chrome: ⋮ → Settings → Site settings → Motion sensors → Allow, then reload';
}
// Where you are looking, relative to facing the net: [yaw (+ right), pitch (+ up)] in radians.
// Uses the real camera direction when the view follows the phone (gyro / body mode / WebXR);
// otherwise the joystick aims (left/right, up = higher).
const _fwd = new THREE.Vector3();
function lookAim() {
  const g = ctx.game, pl = g.player(ctx.localId), s = pl.side;
  const xrOn = renderer.xr.isPresenting;
  const followsPhone = xrOn || (S.viewMode === 'first' && (((S.gyro || ctx.body || ctx.adjustable) && gyro.has) || ctx.camYaw != null));
  if (followsPhone) {
    const cam = xrOn ? renderer.xr.getCamera() : camera;
    cam.getWorldDirection(_fwd);
    _fwd.applyQuaternion(world.arena.quaternion.clone().invert()); // into court coordinates (court may be turned)
    const yaw = Math.atan2(_fwd.x * s, -_fwd.z * s);
    const pitch = Math.asin(Math.max(-1, Math.min(1, _fwd.y)));
    return [yaw, pitch];
  }
  const st = controls?.stick || { x: 0, y: 0 };
  return [st.x * 0.7, 0.25 + st.y * 0.7];
}

// Real-world movement → player movement
// a new rally is starting: (step tracking) you walked back to START, so restart the estimate there
function bodyStateCheck(g) {
  if (!ctx?.body || g.state === ctx.prevState) return;
  if ((g.state === 'serve' || g.state === 'countdown') && !ctx.bodyXR) { ctx.track.reset(); motion.queue = 0; camMotion.queue = 0; }
  ctx.prevState = g.state;
}
function bodyMove(g, dt) {
  const pl = g.player(ctx.localId), s = pl.side, area = ctx.area, tr = ctx.track;
  let jump = false;
  bodyStateCheck(g);
  if (ctx.bodyXR) {
    // WebXR knows exactly where the phone is relative to the START mark
    if (!renderer.xr.isPresenting || !xr.placed || !xr.viewer) return;
    // where the phone is, in the coordinates of the court you drew (exact, 1:1 with the floor)
    world.arena.updateMatrixWorld();
    const c = world.arena.worldToLocal(new THREE.Vector3(xr.viewer.x, ctx.floorY ?? 0, xr.viewer.z));
    tr.setReal(...area.toReal(c.x, c.z, s));
    jump = S.physJump && xr.physicalJump();
  } else {
    // 1st choice: the motion sensors.  2nd: the back camera picture.  Last resort: joystick.
    const age = performance.now() - ctx.bodyStart;
    let src = motion.receiving ? 'sensors' : null;
    if (!src && feed.active && camMotion.receiving) src = 'camera';
    if (src !== ctx.source && (src || age > 3000)) {
      ctx.source = src;
      const why = sensorProblem();
      if (src === 'camera') toast(`Motion sensors unavailable (${why}). Tracking your steps with the CAMERA instead – keep it pointed at the room.`, 6000);
      else if (src === 'sensors' && age > 3000) toast('Motion sensors connected ✓', 2000);
      else if (!src) toast(`No movement data: ${why}${feed.active ? ' and the camera sees a blank view' : ''}. Using the joystick for now.`, 7000);
      $('controls').classList.toggle('body-mode', !!src);
    }
    let d = 0, yaw = 0;
    if (src === 'sensors') { d = motion.update(dt); yaw = gyro.yawDelta(); if (S.physJump && motion.consumeJump()) jump = true; }
    else if (src === 'camera') { d = camMotion.update(dt); yaw = gyro.has ? gyro.yawDelta() : camMotion.yaw; }
    ctx.camYaw = src === 'camera' && !gyro.has ? camMotion.yaw : null;
    // heading relative to the court: the court you drew can be turned on the floor
    const courtYaw = ctx.adjustable ? world.arena.rotation.y - (s === 1 ? 0 : Math.PI) : 0;
    if (d > 0) tr.walk(d, yaw + courtYaw);  // real metres inside your area – can never leave it
    const det = src === 'camera' ? camMotion.det : motion.det;
    const cad = det.cadence;
    const label = !src ? 'JOYSTICK' : (src === 'camera' ? '📷 ' : '') + (cad > 2.3 ? 'RUNNING' : cad > 0.5 ? 'WALKING' : 'READY');
    const meter = $('step-text');
    if (meter.textContent !== label) meter.textContent = label;
    if (!src) return; // joystick is in charge
  }
  // your real spot in the area → the matching court spot
  const [tx, tz] = area.toCourt(tr.rx, tr.rf, s);
  if (ctx.kind === 'guest') ctx.session.target(tx, tz); else g.setBodyTarget(ctx.localId, tx, tz);
  if (jump && pl.onGround) { if (ctx.kind === 'guest') ctx.session.press('jump'); else g.press(ctx.localId, 'jump'); }
  // mini-map + "walk back to START" prompt
  const now = performance.now();
  if (!ctx.mmT || now - ctx.mmT > 90) {
    ctx.mmT = now;
    const lp = g.state === 'rally' ? g.landingPoint() : null;
    const ball = lp && lp[2] * s > 0 ? area.toReal(lp[0], lp[2], s) : null;
    drawAreaMap($('minimap'), area, [tr.rx, tr.rf], false, ball);
  }
  if (ctx.adjustable) world.startMark.visible = true;
  const between = g.state === 'point' || g.state === 'setBreak';
  const away = Math.hypot(tr.rx, tr.rf) > 0.6;
  $('go-start').hidden = !(between || (ctx.bodyXR && g.state === 'serve' && away) || (g.state === 'countdown' && ctx.bodyXR && away));
}

function updateCamera(g, me, dt) {
  if (camera.fov !== S.fov) { camera.fov = S.fov; camera.updateProjectionMatrix(); }
  const s = me.side, b = g.ball.p;
  const sm = (r) => 1 - Math.exp(-dt * r);
  if (S.viewMode === 'first') {
    // your eyes: above your spot on the court you drew (the court may be scaled / turned on your floor)
    world.arena.updateMatrixWorld();
    const W = (x, y, z, out = new THREE.Vector3()) => world.arena.localToWorld(out.set(x, y, z));
    W(me.x, me.y, me.z + s * 0.08, v3); v3.y += S.eyeHeight;
    camera.position.lerp(v3, sm(22));
    const baseYaw = ctx.adjustable ? 0 : (s === 1 ? 0 : Math.PI);   // adjusted: the gyro's "ahead" is world −z
    if ((S.gyro || ctx.body || ctx.adjustable) && gyro.has) {
      camera.quaternion.setFromAxisAngle(_Y, baseYaw).multiply(gyro.leveled(qTmp)); // real tilt, so the court sits on your floor
      return;
    }
    if (ctx.camYaw != null) {
      // body mode with camera tracking: the view turns as you turn
      qTmp.setFromAxisAngle(_Y, baseYaw - ctx.camYaw); qPitch.setFromAxisAngle(XAXIS, S.pitch * DEG);
      camera.quaternion.slerp(qTmp.multiply(qPitch), sm(12));
      return;
    }
    W(me.x * 0.7, 1.35, me.z - s * 7, v3b);
    const live = g.state === 'rally' || g.state === 'serve' || g.state === 'free' || g.state === 'point';
    if (live) {
      const ahead = (b[2] - me.z) * -s;
      const w = ahead > 0.6 ? 0.62 : ahead > -0.5 ? 0.45 : 0.15;
      v3b.lerp(W(b[0], b[1], b[2]), w);
    }
    camDummy.position.copy(camera.position); camDummy.lookAt(v3b);
    qPitch.setFromAxisAngle(XAXIS, S.pitch * DEG);
    camDummy.quaternion.multiply(qPitch);
    camera.quaternion.slerp(camDummy.quaternion, sm(7));
  } else if (S.viewMode === 'chase') {
    v3.set(me.x * 0.85, me.y * 0.5 + 3.1, me.z + s * 4.8);
    camera.position.lerp(v3, sm(6));
    v3b.set(me.x * 0.4 + b[0] * 0.3, 1.0 + b[1] * 0.15, me.z - s * 6);
    camDummy.position.copy(camera.position); camDummy.lookAt(v3b);
    camera.quaternion.slerp(camDummy.quaternion, sm(6));
  } else {
    v3.set(b[0] * 0.15, 8.5, s * 17.5);
    camera.position.lerp(v3, sm(3));
    camDummy.position.copy(camera.position); camDummy.lookAt(0, 0.3, s * 1.5);
    camera.quaternion.slerp(camDummy.quaternion, sm(4));
  }
}

// ---------------------------------------------------------------- events → sound/fx/HUD
function handleEvents(events) {
  if (!ctx) return;
  const g = ctx.game, me = g.player(ctx.localId);
  const cam = renderer.xr.isPresenting ? renderer.xr.getCamera() : camera;
  for (const e of events) {
    world.effect(e, cam);
    switch (e.type) {
      case 'hit':
        audio.hit(e.kind, e.power ?? 0.5);
        if (e.kind === 'serve') audio.serveWhoosh();
        if (e.pid === ctx.localId) haptic(S, e.kind === 'spike' || e.kind === 'block' ? 35 : 15);
        if (e.kind === 'block' && e.stuff) toast(e.pid === ctx.localId ? 'STUFF BLOCK!' : 'BLOCKED!', 1000);
        break;
      case 'jump': if (e.pid === ctx.localId || Math.random() < 0.5) audio.jump(); break;
      case 'land': if (e.pid === ctx.localId) audio.land(); break;
      case 'bounce': audio.bounce(e.speed); break;
      case 'net': audio.net(); break;
      case 'whistle': audio.whistle(); break;
      case 'toss': break;
      case 'hint': if (e.pid === ctx.localId) toast(e.text, 1000); break;
      case 'left': toast(`${e.name} left – AI took over`, 2500); break;
      case 'pause': if (ctx.kind === 'guest' || ctx.kind === 'host') { if (!e.v) $('pause').hidden = true; toast(e.v ? `Paused by ${e.by || 'a player'}` : 'Resumed'); } break;
      case 'point': {
        const mine = e.team === me.team;
        const big = e.matchWon ? (mine ? 'MATCH WON!' : 'MATCH LOST') : e.setWon ? (mine ? 'SET WON!' : 'SET LOST') : mine ? 'POINT!' : 'THEIR POINT';
        banner(big, e.reason, !mine);
        audio.point(mine);
        haptic(S, mine ? [40, 40, 40] : 80);
        world.celebrate(e.team === 0 ? 1 : -1, e.setWon || e.matchWon);
        break;
      }
      case 'practicePoint': banner(e.team === me.team ? 'NICE!' : 'MISSED', e.reason, e.team !== me.team); break;
      case 'match': {
        const win = e.winner === me.team;
        audio.matchWin(win);
        setTimeout(() => showResults(win), 1200);
        break;
      }
    }
  }
}
function banner(big, small, lose) {
  const b = $('banner'); $('banner-big').textContent = big; $('banner-small').textContent = small || '';
  b.classList.toggle('lose', !!lose); b.classList.add('show');
  clearTimeout(banner.h); banner.h = setTimeout(() => b.classList.remove('show'), 1700);
}
function showResults(win) {
  if (!ctx) return;
  const m = ctx.game.match;
  $('res-title').textContent = win ? 'YOU WIN!' : 'YOU LOSE';
  document.querySelector('.results .trophy').textContent = win ? '🏆' : '🏐';
  $('res-score').textContent = 'Sets: ' + m.history.map((h) => h.join('–')).join('   ·   ');
  $('r-again').hidden = ctx.kind === 'guest';
  if (ctx.kind === 'guest') $('res-score').textContent += '   ·   Waiting for the host to start a rematch…';
  $('results').hidden = false;
  if (win) world.celebrate(me().side, true);
}
const me = () => ctx.game.player(ctx.localId);

const hud = { cache: {} };
function setText(id, text) { if (hud.cache[id] !== text) { hud.cache[id] = text; $(id).textContent = text; } }
function updateHud(g, pl) {
  const m = g.match;
  const names = [0, 1].map((t) => {
    const ps = g.players.filter((p) => p.team === t);
    return ps.map((p) => (p.id === ctx.localId ? 'YOU' : (p.label || p.name || 'AI'))).join(' & ').toUpperCase();
  });
  setText('sb-n0', names[0]); setText('sb-n1', names[1]);
  for (const t of [0, 1]) {
    const sc = String(m.score[t]);
    if (hud.cache['sb-p' + t] !== sc && hud.cache['sb-p' + t] !== undefined) { const el = $('sb-p' + t); el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
    setText('sb-p' + t, sc);
    setText('sb-s' + t, m.f.bestOf > 1 ? String(m.sets[t]) : '');
    $('sb-v' + t).classList.toggle('on', m.serverTeam === t && g.state !== 'matchEnd');
  }
  const ps = m.pointState && m.winner < 0 ? m.pointState() : null;
  setText('sb-set', ctx.kind === 'tutorial' ? 'PRACTICE' : ps ? ps.kind : m.f.bestOf > 1 ? `SET ${m.setNo}` : `TO ${m.target}`);
  // touches of my side
  const b = g.ball;
  const tOn = g.state === 'rally' && b.touchSide === pl.side;
  $('touches').classList.toggle('on', tOn);
  const dots = $('touches').children;
  for (let i = 0; i < 3; i++) dots[i].classList.toggle('used', tOn && i < b.touches);
  // countdown
  if (g.state === 'countdown') {
    const n = Math.ceil(g.stateT);
    if (hud.cache.cd !== n) { hud.cache.cd = n; const c = $('countdown'); c.textContent = n > 0 ? n : 'GO!'; c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop'); audio.countdown(n); }
  } else if (hud.cache.cd !== 'x') { hud.cache.cd = 'x'; $('countdown').textContent = g.state === 'serve' && hud.cache.started !== true ? '' : ''; hud.cache.started = true; }
  // status line
  let st = '';
  const srv = g.server;
  if (g.paused && ctx.kind !== 'solo' && ctx.kind !== 'tutorial') st = 'PAUSED';
  else if (g.state === 'serve' && srv) {
    if (srv.id === ctx.localId) st = b.held === pl.id ? 'YOUR SERVE · tap SERVE (underhand) or THROW then SERVE · hold SERVE = power' : 'Hit SERVE as the ball drops · JUMP first for a jump serve';
    else st = `${(srv.label || srv.name || 'Opponent').toUpperCase()} TO SERVE`;
  } else if (g.state === 'setBreak') st = `SET ${m.setNo} STARTING…`;
  setText('status-line', ctx.kind === 'tutorial' && g.state !== 'serve' ? '' : st);
  // serve power ring
  controls?.setServePower(g.servePowerPreview ? g.servePowerPreview(pl) : 0);
  // hints
  if (controls) controls.highlight(ctx.tutHint && ctx.tutHint.size ? ctx.tutHint : S.hints ? suggest(g, pl) : new Set());
}
const EMPTY = new Set();
function suggest(g, pl) {
  const b = g.ball, s = pl.side;
  if (g.state === 'serve' && g.server === pl) return new Set(b.held === pl.id ? ['throw', 'serve'] : ['serve']);
  if (g.state !== 'rally') return EMPTY;
  const dh = Math.hypot(b.p[0] - pl.x, b.p[2] - (pl.z - s * 0.4));
  if (b.p[2] * s > 0 && dh < 2.0 && b.v[1] < 1) {
    const h = b.p[1] - pl.y;
    const rel = (b.p[0] - pl.x) * s;               // + = on your right
    const hand = rel >= 0 ? 'hitR' : 'hitL';
    if (h < 1.5) return new Set(['pass', hand]);
    if (h < 2.6) return new Set(['set', hand]);
    return new Set(['jump', 'spike', hand]);
  }
  if (b.p[2] * s < 0 && Math.abs(pl.z) < 1.6 && Math.abs(b.p[2]) < 3 && b.p[1] > 2.4 && b.lastTouch && b.lastTouch.side !== s) return new Set(['jump', 'block']);
  return EMPTY;
}

boot().catch((e) => { console.error(e); $('load-text').textContent = 'Error: ' + e.message; });
