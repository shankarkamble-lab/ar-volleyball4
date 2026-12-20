// AR Volleyball – static web server + WebSocket room relay.
// Usage: npm start   (PORT env var, default 8080; set HTTPS_KEY / HTTPS_CERT for local HTTPS)
// Rooms: host creates a room and receives a unique 6-letter code; guests join with the code.
// The host's browser runs the authoritative game simulation; the server validates
// room codes / capacity and relays messages between host and guests.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT || 8080);
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };

function serveStatic(req, res) {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, rooms: rooms.size })); return; }
  let p = decodeURIComponent(url.pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(data);
  });
}

const server = process.env.HTTPS_KEY && process.env.HTTPS_CERT
  ? https.createServer({ key: fs.readFileSync(process.env.HTTPS_KEY), cert: fs.readFileSync(process.env.HTTPS_CERT) }, serveStatic)
  : http.createServer(serveStatic);

/** @type {Map<string, {code:string, host:any, cap:number, guests:Map<string, any>, started:boolean, meta:any, created:number}>} */
const rooms = new Map();
let nextId = 1;

function makeCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 6; i++) c += ALPHABET[(Math.random() * ALPHABET.length) | 0];
    if (!rooms.has(c)) return c;
  }
}
const send = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });
wss.on('connection', (ws) => {
  ws.id = 'p' + nextId++;
  ws.room = null; ws.isHost = false; ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'create') {
      if (ws.room) return;
      const code = makeCode();
      const cap = Math.max(2, Math.min(4, Number(m.cap) || 2));
      rooms.set(code, { code, host: ws, cap, guests: new Map(), started: false, meta: m.meta || {}, created: Date.now() });
      ws.room = code; ws.isHost = true;
      send(ws, { t: 'created', code, id: ws.id });
    } else if (m.t === 'join') {
      const code = String(m.code || '').toUpperCase().trim();
      const room = rooms.get(code);
      if (!room) return send(ws, { t: 'error', reason: 'invalid', message: 'Room not found. Check the code.' });
      if (room.guests.size + 1 >= room.cap) return send(ws, { t: 'error', reason: 'full', message: 'This room is full.' });
      if (room.started && !room.meta.allowLate) return send(ws, { t: 'error', reason: 'started', message: 'The match has already started.' });
      room.guests.set(ws.id, ws); ws.room = code;
      send(ws, { t: 'joined', code, id: ws.id, meta: room.meta });
      send(room.host, { t: 'peer-join', id: ws.id, name: String(m.name || 'Player').slice(0, 16) });
    } else if (m.t === 'relay') {
      const room = rooms.get(ws.room); if (!room) return;
      if (ws.isHost) {
        if (m.to === 'all') for (const g of room.guests.values()) send(g, { t: 'msg', from: 'host', data: m.data });
        else { const g = room.guests.get(m.to); if (g) send(g, { t: 'msg', from: 'host', data: m.data }); }
      } else send(room.host, { t: 'msg', from: ws.id, data: m.data });
    } else if (m.t === 'started') {
      const room = rooms.get(ws.room); if (room && ws.isHost) room.started = !!m.value;
    } else if (m.t === 'kick') {
      const room = rooms.get(ws.room); if (!room || !ws.isHost) return;
      const g = room.guests.get(m.id); if (g) { send(g, { t: 'error', reason: m.reason || 'kicked', message: m.message || 'Removed from room' }); g.close(); }
    }
  });
  ws.on('close', () => {
    const room = rooms.get(ws.room); if (!room) return;
    if (ws.isHost) {
      for (const g of room.guests.values()) { send(g, { t: 'closed', message: 'The host left the room.' }); g.close(); }
      rooms.delete(room.code);
    } else {
      room.guests.delete(ws.id);
      send(room.host, { t: 'peer-leave', id: ws.id });
    }
  });
});

// heartbeat + cleanup of stale rooms
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); }
  const now = Date.now();
  for (const [code, r] of rooms) if (now - r.created > 6 * 3600e3) { r.host.close(); rooms.delete(code); }
}, 15000).unref();

server.listen(PORT, () => console.log(`AR Volleyball server on ${process.env.HTTPS_KEY ? 'https' : 'http'}://localhost:${PORT}  (WebSocket at /ws)`));
export { server, rooms };
