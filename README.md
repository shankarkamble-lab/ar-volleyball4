# AR Volleyball

A mobile volleyball game that runs in the phone's browser. The live **back camera** is the background, a 3D court, net, ball and opponent are drawn over it, and you play with a **virtual joystick and seven action buttons**. There is no hand, body or gesture tracking.

- **Solo:** you against an AI opponent (Easy / Medium / Hard).
- **Team:** online rooms with real 6-letter room codes, 1v1 or 2v2. Empty 2v2 spots can be filled with AI.
- **Friend:** private matches with a share link (`?join=CODE`), 1v1 or 2v2.
- **Interactive tutorial:** a coach demonstrates each move, feeds you balls, and a step only completes when you actually do the move.
- **Settings:** saved on the device.

---

## 1. Run it on your phone

The camera only works on a **secure (HTTPS) page**. Pick one of these options.

### Option A – Deploy to Render (recommended, free, ~5 minutes)
1. Push this folder to a GitHub repository.
2. On https://render.com, choose **New → Blueprint** and select the repository. `render.yaml` sets everything up. Alternatively, choose **New → Web Service** with build command `npm install --omit=dev` and start command `npm start`.
3. Open the `https://<your-app>.onrender.com` address on your phone. Online rooms use the built-in relay server automatically.
4. Optional: in the browser menu, choose **Add to Home Screen** for a fullscreen, app-like launch.

> Render's free plan sleeps when idle, so the first load after a break can take ~30 s.

### Option B – Run on your computer and open it on the phone
```bash
npm install
npm start                     # http://localhost:8080
```
The phone needs HTTPS. Use a tunnel:
```bash
npx cloudflared tunnel --url http://localhost:8080   # or: ngrok http 8080
```
Then open the `https://…trycloudflare.com` address it prints on your phone.

You can also serve HTTPS directly with your own certificate:
```bash
HTTPS_KEY=key.pem HTTPS_CERT=cert.pem npm start
```
Make the certificate with `mkcert` and open `https://<computer-LAN-IP>:8080`. With a self-signed certificate the phone will show a warning you have to accept.

### Option C – Static hosting only (GitHub Pages, Netlify, Vercel)
Upload the `public/` folder. Everything works. Online play then switches to **peer-to-peer WebRTC through the free PeerJS cloud**. This works on most Wi-Fi networks. Phones on mobile data are often behind carrier NAT and need a TURN server, which you add in `public/js/config.js` → `ICE_SERVERS`.

To use your Render relay from a static host instead, set `WS_URL: 'wss://<your-app>.onrender.com/ws'`.

### What you need to provide
| For | You need |
|---|---|
| Single player, tutorial | Nothing. Just HTTPS hosting. |
| Online play (most reliable) | The Node relay server (Option A or B). No API keys. |
| Online play without a server | Nothing (PeerJS cloud). Optionally a TURN server (e.g. metered.ca or Twilio) for mobile-data players. |

---

## 2. How the AR works (and its limits)

| Mode | Where it works | What you get |
|---|---|---|
| **Back camera** (default) | Every modern phone browser over HTTPS: Chrome and Samsung Internet on Android, Safari on iPhone | The real camera feed fills the screen and the court is drawn over it from your first-person view. The court is partly transparent, so the real floor shows through, and shadows fall on the camera image. |
| **+ Gyro look-around** (setting) | Android, and iPhone after you grant motion permission | 3-DoF tracking: when you turn the phone, the virtual court stays put relative to the room. |
| **Place on floor (WebXR AR)** | Chrome on ARCore-supported Android phones | Real floor detection (hit-test). Point at the floor, tap **PLACE COURT**, and the court is anchored to the real floor at an adjustable scale. You can reposition it from the pause menu. Offered in Solo and Tutorial. |

**Honest limitations:**
- A browser camera feed by itself **does not detect floors or surfaces**. In plain camera mode the court is an overlay at a fixed perspective. Use **Pause → Recalibrate** (eye height, tilt, field of view, opacity) to line it up with the real floor.
- True plane detection only happens in the WebXR mode. **iPhone Safari does not support WebXR AR**, so iPhones always use camera-overlay mode, optionally with the gyro.
- Floor-placement AR is not offered in online modes. Use camera mode there.
- Vibration works on Android. iOS Safari does not support the Vibration API.

**Why not Unity + AR Foundation?** A web build runs on any phone from a link: no app store, no Xcode or Android Studio, and online rooms work through a URL. The game logic (`public/js/core/`) is plain JavaScript with no rendering code. Porting to Unity / AR Foundation for full ARKit/ARCore plane tracking on both platforms would mean rewriting the rendering and input layers in C#. The physics, rules and AI design would carry over as they are.

---

## 3. Court Adjust (pinch) + body movement – walk and run to the ball

**When you play with the back camera, the game starts with COURT ADJUST:**
1. A **small, hand-sized court** appears on your floor in the camera view.
2. **Pinch with two fingers** to make it bigger or smaller, and twist to turn it.
3. **Drag the ● handles** to stretch it: the far end, your end, or the sides. Drag with one finger to move it. Handles appear once the court is big enough to grab.
4. **Phone height** (side panel) keeps the court on your real floor. The view uses the phone's real tilt, so the court stays on the floor when you look around.
5. Tap **DONE**. In body mode, walk to the **yellow START mark** at your end of the court, face the net, and tap **PLAY**. **MEASURE MY STEPS** (walk from START to the net) calibrates your exact step length.

The court you draw is the court you play on. Its size on your floor is its size in the game, so your half of it is exactly where you run. You only ever see **your two hands**; the opponent is a full player. Re-adjust any time with Pause → Recalibrate / Reposition court. In WebXR (Android ARCore, "WALK IN AR"), the court sits on the detected floor and your phone's tracked position is your player's position, 1:1.

**How tracking stays accurate:**
- Your position is tracked as **a spot inside your real area**, so it can never drift outside it. When you reach a wall in real life, your player stops at that edge of the court.
- After every point, a banner says **WALK BACK TO YOUR START MARK**. Step tracking restarts from START for each serve, so small errors never build up.
- A **mini-map** (bottom-left) shows your area, where you are in it, and where the ball will land in your room.
- **Movement sources:** WebXR on ARCore Android phones ("WALK IN AR", Solo/Tutorial) tracks your exact position. Otherwise the motion sensors count your steps, with heading from the gyroscope. If the sensors are blocked, the **camera** counts steps and turns instead. The joystick is the last resort.
- **Jump for real** to jump (it can be turned off in Settings). Buttons do the hits.
- **Safety:** clear the area of furniture, stairs, pets and people. You'll be looking at the screen while you run.

Without the camera background, the court is shown inside a **stadium** with stands, a cheering crowd, floodlights and LED boards.

## 4. Controls

The joystick is on the left and the buttons on the right. You can swap sides in Settings (left-handed layout).

| Button | What it does |
|---|---|
| Joystick | Move forward, back, left, right and diagonally. When you hit the ball, it also **aims** the hit (left/right; back = deep, forward = short / over the net). |
| **JUMP** | Vertical jump. A running approach gives a higher jump. No double jumps, and there is a short cooldown after landing. |
| **THROW** | Serving: toss the ball up. Hold the joystick forward while tossing for a high jump-serve toss. In a rally it pops the ball up to yourself. |
| **SERVE** | Tap = underhand serve. THROW, then SERVE as the ball drops = overhand serve. Press SERVE while in the air after JUMP = jump serve. **Hold** to charge power (the ring fills). |
| **PASS** | Forearm pass for low balls. It goes up to the setting spot, or over the net if you push the joystick forward. |
| **SET** | Overhead set for balls above head height. It sends the ball high near the net. |
| **SPIKE** | Attack. **JUMP + SPIKE** (one after the other, or both at once) gives full power. A spike from the ground is weaker. |
| **LEFT HAND / RIGHT HAND** (the two biggest buttons) | One-touch hit with that hand when the ball is near it, from knee height up to full stretch. **The ball goes where you look:** look up and it goes up (a lob or set), look straight at the net and it flies forward over it, look left or right and it goes that way. Jump and look down at a high ball for a smash. In body mode, WebXR or gyro view, "look" is where the phone points; in joystick view, the joystick aims (up = higher). The button on the side of the ball glows when it's in reach. |
| **BLOCK** | Hands up at the net. **BLOCK + JUMP** together gets your hands above the net. A block doesn't count as one of the three touches. |

JUMP and SPIKE sit right next to the hand buttons. Every button press opens a short timing window. You can press slightly early, and the hit happens as soon as the ball comes into reach. Contact quality (distance and timing) affects accuracy. With **Highlight the best button** turned on, the button that fits the current ball glows.

---

## 5. Rules implemented
- Two sides and a 2.43 m net with antennae. The ball can hit the net body and bounce back, or clip the net tape and roll over.
- Maximum **3 touches** per side. A 4th touch is a fault. A block doesn't count.
- In 2v2, no player may touch the ball twice in a row (double contact). In 1v1 you may pass, set and spike your own ball.
- No catching: every contact is an instant hit.
- A ball landing in court is a point to the other side. Out, under the net or outside the antennae is a point against the last team to touch it.
- Rally-point scoring with sets to **25, won by 2**. Formats: 1 set to 15, 1 set to 25, best of 3 (deciding set to 15), best of 5.
- Service: the team that wins the rally serves next. On a side-out the team rotates its server (2v2). The first serve alternates between sets.
- Countdown, serve indicator, touch counter, set point / match point, point celebration, set and match end, pause, restart.

---

## 6. Project structure
```
public/                      ← everything the phone loads
  index.html                 screens: loading, menu, modes, lobby, camera setup, settings, how-to, HUD
  css/style.css
  js/main.js                 app shell: screens, game loop, camera rig, HUD, events → sound/effects
  js/core/                   DOM-free game engine (also runs in Node tests and on the multiplayer host)
    constants.js             court dimensions, physics constants, AI difficulty tables
    physics.js               gravity, quadratic drag, Magnus spin, launch solver, prediction
    game.js                  players, jumping, actions and reach, collisions, rules, events, snapshots
    rules.js                 scoring, sets, service rotation
    ai.js                    AI opponent (uses the same inputs as a human)
  js/render/scene.js         Three.js court, net, ball, shadows, trail, particles, confetti
  js/render/character.js     procedural human players + first-person arms, all animations
  js/ar.js                   back camera, gyro look-around, WebXR floor placement + 6-DoF body tracking
  js/core/playarea.js        maps your real play area onto your half of the court
  js/ui/adjust.js            Court Adjust: pinch / stretch / move / turn the court on your floor
  js/ui/setup.js             play-area mini-map drawing
  js/motion.js               step / run / jump detection from the motion sensors
  js/visual-motion.js        camera-based step / turn tracking (fallback when sensors are blocked)
  js/ui/controls.js          multi-touch joystick + buttons
  js/net/transport.js        room transport: WebSocket relay or PeerJS WebRTC
  js/net/session.js          lobby, host-authoritative match sync, guest mirror
  js/tutorial.js             interactive tutorial
  js/audio.js                synthesised sound effects + music (Web Audio, no files)
  js/settings.js, config.js
  vendor/                    three.js r170, PeerJS (bundled: no CDN needed)
server/server.js             static file server + WebSocket room relay (unique codes, capacity, host/guest relay)
tests/                       automated tests
render.yaml                  Render blueprint
```

### Multiplayer design
The host's phone runs the authoritative simulation. Guests send joystick and button input (~30 Hz) and receive snapshots (~30 Hz) of every player position and animation, the ball's position, velocity and spin, score, sets, server and match state, plus events such as hits and points for sound and effects. Guests dead-reckon the ball between snapshots for smooth motion. If a guest leaves mid-match, an AI takes over their player. If the host leaves, guests are told.

---

## 7. Tests
```bash
npm install
npm test
```
- `tests/sim.test.mjs` covers the LEFT/RIGHT HAND hits (look up = up, straight = over the net, look left/right, jump + look down = smash, a hand can't reach a ball far on the other side), plus the scoring rules (25 points, win by 2, deciding set to 15, rotation) and the actions: underhand, overhand and jump serves; JUMP+SPIKE in the air; spike speed ≥ 1.5× pass speed; set going up; jump block (stuff block); no double jump and the landing cooldown; in/out/net/four-touch faults. It also plays **full AI-vs-AI matches** at every difficulty (and 2v2) and checks that they finish, that the AI passes, sets, spikes and blocks, and that Hard beats Easy.
- `tests/motion.test.mjs` also checks the Stadium Setup mapping: START = behind the baseline, front edge = net, side edges = side lines, never outside the area, real size at 9.4 × 8.7 m, step tracking stopping at walls, reset at START, stride from the measuring walk.
- `tests/motion.test.mjs` feeds simulated sensor data in: standing still or swaying gives no steps; walking is detected at ~1.8 steps/s and running at ~3; a physical jump is detected once; real movement moves the player, can't pass through the net, is capped, and a running approach gives a higher jump.
- `tests/visual.test.mjs` uses synthetic camera frames: it checks image-shift accuracy, that a blank wall isn't counted as movement, steps for walking and running, no steps when still, and turn angle.
- `tests/net.test.mjs` starts the real relay server and checks: room creation, invalid code, full room, lobby sync, match start, guest joystick and body movement moving their player on the host (with an anti-teleport cap), position, ball and score sync, pause, AI takeover on disconnect, and guests being told when the host leaves.

What these tests and the headless-Chrome checks **don't** cover: a real phone, a real camera image, touch feel and frame rate on device, WebXR floor placement (needs an ARCore phone), and the PeerJS peer-to-peer path. **Try these first on your phone.** The relay-server path is the tested one for online play.

---

## 8. Tuning
- AI difficulty: `DIFFICULTY` in `public/js/core/constants.js` (reaction time, speed, accuracy, mistakes, block chance, serve mix).
- Physics: drag, spin and bounce in the same file. Hit windows and reach in `game.js` (`arm()` and `reach()`).
- Look: the court and ball textures are generated in `render/scene.js`, team colours are in `render/character.js`, and the UI colours are CSS variables in `style.css`.
