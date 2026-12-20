// Deployment configuration.
export const CONFIG = {
  // 'auto': use the bundled WebSocket relay if this page is served by server/server.js,
  //         otherwise fall back to PeerJS (WebRTC peer-to-peer).
  // 'ws'  : always use the relay at WS_URL (or this page's host).
  // 'peer': always use PeerJS.
  NET_BACKEND: 'auto',
  // Example: 'wss://my-volleyball.onrender.com/ws' – lets a static host (GitHub Pages, Netlify)
  // use a relay server deployed elsewhere.
  WS_URL: '',

  // PeerJS settings (only used with the 'peer' backend)
  PEER_PREFIX: 'arvolley-x7-',
  PEER_SERVER: null, // e.g. { host: 'my-peerjs.example.com', port: 443, path: '/', secure: true }
  // STUN is enough on most Wi-Fi. Phones on mobile data often need a TURN server:
  // add one here, e.g. { urls: 'turn:turn.example.com:3478', username: 'u', credential: 'p' }
  ICE_SERVERS: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};
