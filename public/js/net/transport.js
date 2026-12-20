// Network transports with one interface:
//   host:  hostRoom({cap, meta})  -> { code, onJoin(id,name), onLeave(id), onMessage(id,data), send(id,data), broadcast(data), setStarted(v), kick(id,reason,msg), close() }
//   guest: joinRoom({code, name}) -> { id, code, meta, onMessage(data), onClose(msg), send(data), close() }
// Backends:
//   'ws'   – our Node relay server (server/server.js). Most reliable; works through any NAT.
//   'peer' – WebRTC peer-to-peer via the free PeerJS cloud broker. No server needed,
//            but some mobile networks block P2P; add TURN servers in config.js.
import { CONFIG } from '../config.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const randomCode = () => Array.from({ length: 6 }, () => ALPHABET[(Math.random() * ALPHABET.length) | 0]).join('');
export const normaliseCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

let resolvedBackend = null;
export async function detectBackend() {
  if (resolvedBackend) return resolvedBackend;
  if (CONFIG.NET_BACKEND === 'ws' || CONFIG.NET_BACKEND === 'peer') return (resolvedBackend = CONFIG.NET_BACKEND);
  if (CONFIG.WS_URL) return (resolvedBackend = 'ws');
  if (location.protocol === 'file:') return (resolvedBackend = 'peer');
  try {
    const r = await fetch('/health', { cache: 'no-store' });
    if (r.ok && (await r.json()).ok) return (resolvedBackend = 'ws');
  } catch { /* static hosting */ }
  return (resolvedBackend = 'peer');
}
const wsUrl = () => CONFIG.WS_URL || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;

export class NetError extends Error { constructor(reason, message) { super(message); this.reason = reason; } }

function openWs() {
  return new Promise((res, rej) => {
    const ws = new WebSocket(wsUrl());
    const to = setTimeout(() => { ws.close(); rej(new NetError('network', 'Could not reach the game server.')); }, 10000);
    ws.onopen = () => { clearTimeout(to); res(ws); };
    ws.onerror = () => { clearTimeout(to); rej(new NetError('network', 'Could not reach the game server.')); };
  });
}

// ---------------- WebSocket relay ----------------
async function wsHost({ cap, meta }) {
  const ws = await openWs();
  const h = { code: null, backend: 'ws', onJoin() {}, onLeave() {}, onMessage() {}, onClose() {} };
  const sendRaw = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
  h.send = (to, data) => sendRaw({ t: 'relay', to, data });
  h.broadcast = (data) => sendRaw({ t: 'relay', to: 'all', data });
  h.setStarted = (value) => sendRaw({ t: 'started', value });
  h.kick = (id, reason, message) => sendRaw({ t: 'kick', id, reason, message });
  h.close = () => ws.close();
  await new Promise((res, rej) => {
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.t === 'created') { h.code = m.code; res(); }
      else if (m.t === 'peer-join') h.onJoin(m.id, m.name);
      else if (m.t === 'peer-leave') h.onLeave(m.id);
      else if (m.t === 'msg') h.onMessage(m.from, m.data);
      else if (m.t === 'error') rej(new NetError(m.reason, m.message));
    };
    ws.onclose = () => h.onClose('Connection to server lost.');
    sendRaw({ t: 'create', cap, meta });
  });
  return h;
}

async function wsJoin({ code, name }) {
  const ws = await openWs();
  const g = { backend: 'ws', code, onMessage() {}, onClose() {} };
  g.send = (data) => ws.readyState === 1 && ws.send(JSON.stringify({ t: 'relay', data }));
  g.close = () => { g.onClose = () => {}; ws.close(); };
  await new Promise((res, rej) => {
    let joined = false;
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.t === 'joined') { joined = true; g.id = m.id; g.meta = m.meta; res(); }
      else if (m.t === 'error') { if (!joined) rej(new NetError(m.reason, m.message)); else g.onClose(m.message); }
      else if (m.t === 'msg') g.onMessage(m.data);
      else if (m.t === 'closed') g.onClose(m.message);
    };
    ws.onclose = () => { if (!joined) rej(new NetError('network', 'Connection closed.')); else g.onClose('Connection lost.'); };
    ws.send(JSON.stringify({ t: 'join', code, name }));
  });
  return g;
}

// ---------------- PeerJS (WebRTC) ----------------
const peerOpts = () => ({ debug: 0, config: { iceServers: CONFIG.ICE_SERVERS }, ...(CONFIG.PEER_SERVER || {}) });

function requirePeer() {
  if (!window.Peer) throw new NetError('network', 'PeerJS failed to load.');
  return window.Peer;
}

async function peerHost({ cap, meta }) {
  const Peer = requirePeer();
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomCode();
    const peer = new Peer(CONFIG.PEER_PREFIX + code, peerOpts());
    const ok = await new Promise((res, rej) => {
      const to = setTimeout(() => rej(new NetError('network', 'Could not reach the PeerJS broker.')), 12000);
      peer.on('open', () => { clearTimeout(to); res(true); });
      peer.on('error', (err) => { clearTimeout(to); if (err.type === 'unavailable-id') res(false); else rej(new NetError('network', 'Network error: ' + err.type)); });
    }).catch((e) => { peer.destroy(); throw e; });
    if (!ok) { peer.destroy(); continue; }
    const conns = new Map();
    const h = { code, backend: 'peer', onJoin() {}, onLeave() {}, onMessage() {}, onClose() {} };
    let started = false;
    h.send = (id, data) => { const c = conns.get(id); if (c && c.open) c.send(data); };
    h.broadcast = (data) => { for (const c of conns.values()) if (c.open) c.send(data); };
    h.setStarted = (v) => { started = v; };
    h.kick = (id, reason, message) => { const c = conns.get(id); if (c) { c.send({ __sys: 'error', reason, message }); setTimeout(() => c.close(), 300); } };
    h.close = () => peer.destroy();
    peer.on('connection', (conn) => {
      conn.on('open', () => {
        if (conns.size + 1 >= cap) { conn.send({ __sys: 'error', reason: 'full', message: 'This room is full.' }); setTimeout(() => conn.close(), 400); return; }
        if (started && !meta.allowLate) { conn.send({ __sys: 'error', reason: 'started', message: 'The match has already started.' }); setTimeout(() => conn.close(), 400); return; }
        conns.set(conn.peer, conn);
        conn.send({ __sys: 'welcome', meta, id: conn.peer });
        h.onJoin(conn.peer, String(conn.metadata?.name || 'Player').slice(0, 16));
      });
      conn.on('data', (d) => { if (conns.has(conn.peer)) h.onMessage(conn.peer, d); });
      conn.on('close', () => { if (conns.delete(conn.peer)) h.onLeave(conn.peer); });
    });
    peer.on('disconnected', () => peer.reconnect());
    return h;
  }
  throw new NetError('network', 'Could not create a room. Try again.');
}

async function peerJoin({ code, name }) {
  const Peer = requirePeer();
  const peer = new Peer(undefined, peerOpts());
  const g = { backend: 'peer', code, onMessage() {}, onClose() {} };
  let conn;
  try {
    await new Promise((res, rej) => {
      const to = setTimeout(() => rej(new NetError('network', 'Timed out connecting to the room. The network may block peer-to-peer; try a different network or use the relay server.')), 15000);
      let welcomed = false;
      peer.on('error', (err) => {
        clearTimeout(to);
        if (err.type === 'peer-unavailable') rej(new NetError('invalid', 'Room not found. Check the code.'));
        else if (!welcomed) rej(new NetError('network', 'Network error: ' + err.type));
      });
      peer.on('open', () => {
        conn = peer.connect(CONFIG.PEER_PREFIX + code, { reliable: true, metadata: { name } });
        conn.on('data', (d) => {
          if (d && d.__sys === 'welcome') { welcomed = true; clearTimeout(to); g.id = peer.id; g.meta = d.meta; res(); }
          else if (d && d.__sys === 'error') { clearTimeout(to); if (!welcomed) rej(new NetError(d.reason, d.message)); else g.onClose(d.message); }
          else if (welcomed) g.onMessage(d);
        });
        conn.on('close', () => { if (welcomed) g.onClose('The host left the room.'); });
      });
    });
  } catch (e) { peer.destroy(); throw e; }
  g.send = (data) => conn && conn.open && conn.send(data);
  g.close = () => { g.onClose = () => {}; peer.destroy(); };
  return g;
}

export async function hostRoom(opts) {
  return (await detectBackend()) === 'ws' ? wsHost(opts) : peerHost(opts);
}
export async function joinRoom(opts) {
  const code = normaliseCode(opts.code);
  if (code.length !== 6) throw new NetError('invalid', 'Room codes have 6 characters.');
  return (await detectBackend()) === 'ws' ? wsJoin({ ...opts, code }) : peerJoin({ ...opts, code });
}
