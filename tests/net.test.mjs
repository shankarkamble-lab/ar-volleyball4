// End-to-end multiplayer test: real relay server + real WebSocket clients + game sessions.
process.env.PORT = '18089';
const { server } = await import('../server/server.js');
const { CONFIG } = await import('../public/js/config.js');
CONFIG.NET_BACKEND = 'ws'; CONFIG.WS_URL = 'ws://localhost:18089/ws';
const { hostRoom, joinRoom } = await import('../public/js/net/transport.js');
const { HostSession, GuestSession } = await import('../public/js/net/session.js');

let failures = 0;
const ok = (c, m) => { if (!c) { failures++; console.log('  FAIL', m); } else console.log('  ok  ', m); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await wait(200);

console.log('Rooms');
const hnet = await hostRoom({ cap: 2, meta: { mode: 'team' } });
ok(/^[A-Z2-9]{6}$/.test(hnet.code), 'room created with code ' + hnet.code);
const host = new HostSession(hnet, { mode: 'team', teamSize: 1, name: 'Hosty' });
let lobbies = [];
host.onLobby = (l) => lobbies.push(l);

try { await joinRoom({ code: 'ZZZZZZ', name: 'x' }); ok(false, 'invalid code rejected'); }
catch (e) { ok(e.reason === 'invalid', 'invalid code rejected: ' + e.message); }
try { await joinRoom({ code: 'AB1', name: 'x' }); ok(false, 'short code rejected'); }
catch (e) { ok(e.reason === 'invalid', 'malformed code rejected'); }

const gnet = await joinRoom({ code: hnet.code.toLowerCase(), name: 'Guesty' });
const guest = new GuestSession(gnet, 'Guesty');
let gl = null; guest.onLobby = (l) => { gl = l; };
await wait(300);
ok(lobbies.at(-1)?.members.length === 2, 'host sees 2 players in the lobby');
ok(gl && gl.members.find((m) => m.name === 'Guesty')?.team === 1, 'guest is placed on the other team and receives the lobby');

try { await joinRoom({ code: hnet.code, name: 'third' }); ok(false, 'full room rejected'); }
catch (e) { ok(e.reason === 'full', 'full room rejected: ' + e.message); }

console.log('Match sync');
ok(host.canStart(), 'START MATCH enabled with 2 players');
let gview = null, you = null, gevents = [];
guest.onStart = (v, y) => { gview = v; you = y; };
guest.onEvents = (e) => gevents.push(...e);
const game = host.start();
await wait(200);
ok(gview && you === 2, 'guest receives match start and its player id');
// host loop for 6 s of game time at 60 fps (real time 1.2 s per 1 s?) -> run real-time-ish
const hostLoop = setInterval(() => { game.update(1 / 60); host.tick(1 / 60, game.drainEvents()); }, 16);
const guestLoop = setInterval(() => gview && gview.update(1 / 60), 16);
await wait(3600); // countdown 3 s
// guest moves right using the joystick (player-relative): their side is -1, so +jx moves world -x
for (let i = 0; i < 40; i++) { guest.input(1, 0); await wait(16); }
guest.input(0, 0);
await wait(300);
const gp = game.player(2);
ok(gp.x < -0.8, `guest joystick moves their player on the host (x=${gp.x.toFixed(2)})`);
const mirror = gview.player(2);
ok(Math.abs(mirror.x - gp.x) < 0.6, `guest mirror matches host position (${mirror.x.toFixed(2)} vs ${gp.x.toFixed(2)})`);
ok(gview.state === game.state, 'match state is synchronised: ' + gview.state);
// guest walks with body movement (step tracking) – 1.5 m towards the net (+z for the red side)
const zBefore = gp.z;
for (let i = 0; i < 5; i++) { guest.move(0, 0.3); guest.lastIn = 0; guest.input(0, 0.0001); await wait(35); }
await wait(500);
ok(gp.z - zBefore > 1.3, `guest body movement moves their player on the host (z ${zBefore.toFixed(2)} → ${gp.z.toFixed(2)})`);
guest.move(0, 5); guest.lastIn = 0; guest.input(0, 0.0001); await wait(400);
ok(gp.z - zBefore < 3, 'one message can\'t teleport a player (anti-cheat cap)');
// guest jump
guest.press('jump'); await wait(120);
ok(!gp.onGround || gp.landT > 0, 'guest JUMP button makes their player jump on the host');
ok(gevents.some((e) => e.type === 'jump'), 'events (jump) are streamed to the guest');
// ball + score sync: let the host (team 0) serve via its controls
const hp = game.player(1);
if (game.server === hp) { game.press(1, 'serve'); await wait(200); game.release(1, 'serve'); }
await wait(2500);
ok(Math.hypot(...gview.ball.p.map((v, i) => v - game.ball.p[i])) < 1.0, 'ball position is synchronised');
// force a point and check scores
game.state = 'rally'; game.ball.held = null; game.ball.lastTouch = { pid: 1, side: 1, kind: 'spike' };
game.ball.p = [0, 0.5, 20]; game.ball.v = [0, -5, 0];
await wait(400);
ok(gview.match.score.join() === game.match.score.join(), 'scores are synchronised: ' + gview.match.score.join('-'));
// pause from guest
guest.pause(true); await wait(150);
ok(game.paused && gview.paused, 'guest pause pauses the host match');
guest.pause(false); await wait(100);
console.log('Disconnect');
let closed = null; guest.onClose = (m) => { closed = m; };
gnet.close = gnet.close; // keep
// guest leaves -> AI takes over on host
const gnet2 = gnet; gnet2.close();
await wait(400);
ok(game.player(2).bot, 'when a guest leaves mid-match an AI takes over their player');
clearInterval(hostLoop); clearInterval(guestLoop); clearInterval(guest.pingTimer);
// host leaves -> guests notified
const h2 = await hostRoom({ cap: 4 });
const g2 = await joinRoom({ code: h2.code, name: 'p' });
let g2closed = null; g2.onClose = (m) => { g2closed = m; };
await wait(100); h2.close(); await wait(400);
ok(g2closed, 'guests are told when the host leaves: ' + g2closed);
console.log(failures ? `\n${failures} FAILED` : '\nALL NET TESTS PASSED');
server.close(); process.exit(failures ? 1 : 0);
