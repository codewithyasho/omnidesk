const http = require('http');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const compression = require('compression');
const { WebSocketServer, WebSocket } = require('ws');

const RELAYABLE_TYPES = new Set([
  'webrtc-offer',
  'webrtc-answer',
  'ice-candidate',
  'relay-mode',
  'relay-frame',
  'relay-input',
  'relay-control',
  'relay-chat',
  'relay-clipboard',
  'relay-file',
  'host-meta'
]);

function normalizeDeviceId(id) {
  return String(id || '').replace(/\D/g, '');
}

function generateDeviceId(existingMap) {
  for (let i = 0; i < 32; i++) {
    const num = crypto.randomInt(100000000, 999999999);
    const str = String(num);
    if (!existingMap.has(str)) return str;
  }
  return String(crypto.randomInt(100000000, 999999999));
}

function getIceServersFromEnv() {
  const iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' }
  ];

  if (process.env.TURN_URL) {
    const turnEntry = { urls: process.env.TURN_URL.split(',').map((s) => s.trim()).filter(Boolean) };
    if (process.env.TURN_USERNAME) turnEntry.username = process.env.TURN_USERNAME;
    if (process.env.TURN_CREDENTIAL) turnEntry.credential = process.env.TURN_CREDENTIAL;
    iceServers.push(turnEntry);
  }

  return iceServers;
}

function safeSend(ws, payload) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  ws.send(JSON.stringify(payload));
  return true;
}

function createOmniDeskServer(options = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors());
  app.use(compression());
  app.use(express.json({ limit: '1mb' }));

  const publicDir = options.publicDir || path.join(__dirname, 'public');
  app.use(express.static(publicDir, { maxAge: '1h' }));

  const hosts = new Map(); // deviceId -> { ws, hostInfo, hostSecretHash, connectedAt }
  const sessions = new Map(); // sessionId -> { sessionId, hostId, hostWs, viewerWs, nonce, authenticated, createdAt }
  const authFailures = new Map(); // clientKey -> { count, resetAt }

  function recordAuthFailure(clientKey) {
    const now = Date.now();
    const entry = authFailures.get(clientKey);
    if (!entry || now > entry.resetAt) {
      authFailures.set(clientKey, { count: 1, resetAt: now + 60_000 });
      return 1;
    }
    entry.count += 1;
    return entry.count;
  }

  function isRateLimited(clientKey) {
    const entry = authFailures.get(clientKey);
    if (!entry) return false;
    if (Date.now() > entry.resetAt) {
      authFailures.delete(clientKey);
      return false;
    }
    return entry.count >= 8;
  }

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'omnidesk-signaling',
      hostsOnline: hosts.size,
      activeSessions: sessions.size,
      uptimeSec: Math.floor(process.uptime())
    });
  });

  app.get('/api/ice-config', (_req, res) => {
    res.json({
      iceServers: getIceServersFromEnv()
    });
  });

  app.get('/api/device/:id', (req, res) => {
    const id = normalizeDeviceId(req.params.id);
    if (id.length !== 9) {
      return res.status(400).json({ online: false, error: 'INVALID_ID' });
    }
    const host = hosts.get(id);
    if (!host || host.ws.readyState !== WebSocket.OPEN) {
      return res.json({ online: false });
    }
    return res.json({
      online: true,
      hostInfo: host.hostInfo
    });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 8 * 1024 * 1024
  });

  function cleanupSession(sessionId, reason = 'DISCONNECTED', notifyWs = null) {
    const session = sessions.get(sessionId);
    if (!session) return;
    sessions.delete(sessionId);
    session.viewerWs.sessionIds?.delete(sessionId);
    session.hostWs.sessionIds?.delete(sessionId);

    if (notifyWs !== 'viewer') {
      safeSend(session.viewerWs, { type: 'session-ended', sessionId, reason });
    }
    if (notifyWs !== 'host') {
      safeSend(session.hostWs, { type: 'session-ended', sessionId, reason });
    }
  }

  wss.on('connection', (ws, req) => {
    const clientIp = req.headers['x-forwarded-for']?.toString().split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
    ws.isAlive = true;
    ws.sessionIds = new Set();
    ws.role = null;
    ws.deviceId = null;

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (raw, isBinary) => {
      if (isBinary) return; // All protocol messages are JSON envelopes
      let msg;
      try {
        msg = JSON.parse(raw.toString('utf8'));
      } catch {
        safeSend(ws, { type: 'error', code: 'BAD_JSON', message: 'Invalid JSON payload' });
        return;
      }

      if (!msg || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case 'ping': {
          safeSend(ws, { type: 'pong', ts: Date.now() });
          break;
        }

        case 'register-host': {
          const requestedId = normalizeDeviceId(msg.deviceId);
          const secret = typeof msg.hostSecret === 'string' ? msg.hostSecret : '';
          const secretHash = secret
            ? crypto.createHash('sha256').update(secret).digest('hex')
            : null;

          let assignedId = requestedId.length === 9 ? requestedId : generateDeviceId(hosts);
          const existing = hosts.get(assignedId);
          if (existing && existing.ws !== ws && existing.ws.readyState === WebSocket.OPEN) {
            if (existing.hostSecretHash && secretHash && existing.hostSecretHash === secretHash) {
              // Same host reconnecting: close stale socket cleanly
              try {
                existing.ws.close(4001, 'Replaced by newer host connection');
              } catch {
                // ignore
              }
            } else {
              assignedId = generateDeviceId(hosts);
            }
          }

          if (ws.deviceId && ws.deviceId !== assignedId) {
            hosts.delete(ws.deviceId);
          }

          const hostInfo = {
            name: String(msg.hostInfo?.name || 'Remote PC').slice(0, 64),
            platform: String(msg.hostInfo?.platform || 'unknown').slice(0, 24),
            arch: String(msg.hostInfo?.arch || 'unknown').slice(0, 24),
            version: String(msg.hostInfo?.version || '1.0.0').slice(0, 16)
          };

          ws.role = 'host';
          ws.deviceId = assignedId;
          hosts.set(assignedId, {
            ws,
            hostInfo,
            hostSecretHash: secretHash,
            connectedAt: Date.now()
          });

          safeSend(ws, {
            type: 'host-registered',
            deviceId: assignedId,
            iceServers: getIceServersFromEnv()
          });
          break;
        }

        case 'connect-request': {
          if (isRateLimited(clientIp)) {
            safeSend(ws, {
              type: 'error',
              code: 'RATE_LIMITED',
              message: 'Too many failed authentication attempts. Wait 60 seconds.'
            });
            return;
          }

          const targetId = normalizeDeviceId(msg.targetId);
          if (targetId.length !== 9) {
            safeSend(ws, {
              type: 'error',
              code: 'INVALID_ID',
              message: 'Device ID must be 9 digits (e.g. 123-456-789).'
            });
            return;
          }

          const host = hosts.get(targetId);
          if (!host || host.ws.readyState !== WebSocket.OPEN) {
            safeSend(ws, {
              type: 'error',
              code: 'HOST_OFFLINE',
              message: `Device ${targetId} is offline or not reachable.`
            });
            return;
          }

          if (host.ws === ws) {
            safeSend(ws, {
              type: 'error',
              code: 'SELF_CONNECT',
              message: 'Cannot connect to your own device ID from the same socket.'
            });
            return;
          }

          const sessionId = crypto.randomUUID();
          const nonce = crypto.randomBytes(24).toString('hex');

          sessions.set(sessionId, {
            sessionId,
            hostId: targetId,
            hostWs: host.ws,
            viewerWs: ws,
            nonce,
            authenticated: false,
            createdAt: Date.now()
          });

          ws.role = ws.role || 'viewer';
          ws.sessionIds.add(sessionId);
          host.ws.sessionIds.add(sessionId);

          const viewerInfo = {
            name: String(msg.viewerInfo?.name || 'Remote Viewer').slice(0, 64),
            platform: String(msg.viewerInfo?.platform || 'web').slice(0, 32),
            ip: clientIp
          };

          safeSend(host.ws, {
            type: 'incoming-viewer',
            sessionId,
            nonce,
            viewerInfo
          });

          safeSend(ws, {
            type: 'session-pending',
            sessionId,
            targetId,
            nonce,
            hostInfo: host.hostInfo,
            iceServers: getIceServersFromEnv()
          });
          break;
        }

        case 'host-challenge': {
          const session = sessions.get(msg.sessionId);
          if (!session || session.hostWs !== ws) return;
          safeSend(session.viewerWs, {
            type: 'host-challenge',
            sessionId: session.sessionId,
            nonce: session.nonce,
            unattendedSalt: msg.unattendedSalt || null,
            requiresApproval: Boolean(msg.requiresApproval)
          });
          break;
        }

        case 'auth-response': {
          const session = sessions.get(msg.sessionId);
          if (!session || session.viewerWs !== ws) return;
          safeSend(session.hostWs, {
            type: 'auth-response',
            sessionId: session.sessionId,
            pinProof: typeof msg.pinProof === 'string' ? msg.pinProof : '',
            unattendedProof: typeof msg.unattendedProof === 'string' ? msg.unattendedProof : ''
          });
          break;
        }

        case 'auth-result': {
          const session = sessions.get(msg.sessionId);
          if (!session || session.hostWs !== ws) return;

          if (msg.ok) {
            session.authenticated = true;
            safeSend(session.viewerWs, {
              type: 'auth-result',
              sessionId: session.sessionId,
              ok: true,
              hostInfo: hosts.get(session.hostId)?.hostInfo || null
            });
          } else {
            recordAuthFailure(clientIp);
            safeSend(session.viewerWs, {
              type: 'auth-result',
              sessionId: session.sessionId,
              ok: false,
              reason: String(msg.reason || 'Invalid PIN or access denied')
            });
            cleanupSession(session.sessionId, 'AUTH_FAILED', 'viewer');
          }
          break;
        }

        case 'end-session': {
          const session = sessions.get(msg.sessionId);
          if (!session) return;
          if (session.hostWs !== ws && session.viewerWs !== ws) return;
          const origin = session.hostWs === ws ? 'host' : 'viewer';
          cleanupSession(session.sessionId, msg.reason || 'USER_DISCONNECTED', origin);
          break;
        }

        default: {
          if (!RELAYABLE_TYPES.has(msg.type)) {
            safeSend(ws, { type: 'error', code: 'UNKNOWN_TYPE', message: `Unsupported message type: ${msg.type}` });
            return;
          }

          const session = sessions.get(msg.sessionId);
          if (!session || !session.authenticated) {
            safeSend(ws, { type: 'error', code: 'UNAUTHORIZED_SESSION', message: 'Session is not authenticated.' });
            return;
          }

          if (session.hostWs === ws) {
            safeSend(session.viewerWs, msg);
          } else if (session.viewerWs === ws) {
            safeSend(session.hostWs, msg);
          }
          break;
        }
      }
    });

    ws.on('close', () => {
      if (ws.deviceId) {
        const current = hosts.get(ws.deviceId);
        if (current && current.ws === ws) {
          hosts.delete(ws.deviceId);
        }
      }

      for (const sessionId of Array.from(ws.sessionIds)) {
        const session = sessions.get(sessionId);
        if (!session) continue;
        const origin = session.hostWs === ws ? 'host' : 'viewer';
        cleanupSession(sessionId, 'PEER_DISCONNECTED', origin);
      }
    });
  });

  const heartbeatInterval = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 25_000);
  heartbeatInterval.unref();

  async function start(port = Number(process.env.PORT || 3080), host = process.env.HOST || '0.0.0.0') {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.removeListener('error', reject);
        resolve(server.address());
      });
    });
  }

  async function stop() {
    clearInterval(heartbeatInterval);
    for (const ws of wss.clients) {
      try {
        ws.terminate();
      } catch {
        // ignore
      }
    }
    wss.close();
    if (server.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
  }

  return { app, server, wss, hosts, sessions, start, stop };
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3080);
  const instance = createOmniDeskServer();
  instance
    .start(port)
    .then((addr) => {
      console.log(`OmniDesk Signaling, Relay & Web Controller listening on http://localhost:${addr.port}`);
    })
    .catch((err) => {
      console.error('Failed to start OmniDesk server:', err);
      process.exit(1);
    });
}

module.exports = {
  createOmniDeskServer,
  normalizeDeviceId,
  generateDeviceId,
  getIceServersFromEnv
};
