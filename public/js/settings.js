// Persistent settings (localStorage)
const KEY = 'arvb.settings.v1';
export const DEFAULTS = {
  name: 'Player',
  quality: 'medium',        // low | medium | high
  sound: 0.8, music: 0.5, vibration: true,
  sensitivity: 1.0,         // joystick response curve
  joystickSize: 1.0, buttonSize: 1.0,
  buttonLayout: 'arc',      // arc | grid
  swapSides: false,         // joystick on the right, buttons on the left
  cameraFeed: true,         // live back camera
  cameraRes: '720',         // 480 | 720 | 1080
  viewMode: 'first',        // first | chase | broadcast
  gyro: false,              // 3DoF look-around using the phone's gyroscope
  eyeHeight: 1.65, pitch: -8, fov: 70, courtOpacity: 0.9,
  arScale: 0.15,            // WebXR court scale (1 = real size)
  moveMode: 'joystick',     // joystick | body (walk/run with the phone)
  playerHeight: 170,        // cm – eye height and default step length
  areaW: 4, areaD: 5,       // body mode: real play area in metres (width, length)
  stride: 0,                // measured step length in metres (0 = estimate from height)
  setupDone: false,
  physJump: true,           // body mode: jump for real to jump in the game
  marker: true, hints: true,
  difficulty: 'medium', format: 'single',
  tutorialDone: false,
};
export function loadSettings() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
  catch { return { ...DEFAULTS }; }
}
export function saveSettings(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ } }
