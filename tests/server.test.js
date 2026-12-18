const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { WebSocket } = require('../server/node_modules/ws');
const { createOmniDeskServer, normalizeDeviceId, generateDeviceId } = require('../server/server');

function sha256(str) {
  return crypto.createHash('sha256').update(str).digest('hex');
}

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function waitForMessage(ws, predicate) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('Timed out waiting for WebSocket message'));
    }, 5000);

    function onMsg(raw) {
      const msg = JSON.parse(raw.toString('utf8'));
      if (!predicate || predicate(msg)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(msg);
      }
    }
    ws.on('message', onMsg);
  });
}

test('normalizeDeviceId and generateDeviceId produce valid 9-digit IDs', () => {
  assert.equal(normalizeDeviceId('123-456-789'), '123456789');
  assert.equal(normalizeDeviceId('abc123456789xyz'), '123456789');
  const map = new Map();
  const id = generateDeviceId(map);
  assert.match(id, /^\d{9}$/);
});

test('Signaling server end-to-end auth, WebRTC relay, and WS fallback relay', async () => {
  const srv = createOmniDeskServer();
  const addr = await srv.start(0, '127.0.0.1');
  const baseHttp = `http://127.0.0.1:${addr.port}`;
  const baseWs = `ws://127.0.0.1:${addr.port}/ws`;

  try {
    // 1. Health & ICE endpoints
    const healthRes = await fetch(`${baseHttp}/api/health`);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.hostsOnline, 0);

    const iceRes = await fetch(`${baseHttp}/api/ice-config`);
    const ice = await iceRes.json();
    assert.ok(Array.isArray(ice.iceServers) && ice.iceServers.length >= 2);

    // 2. Web UI served
    const uiRes = await fetch(`${baseHttp}/`);
    const uiHtml = await uiRes.text();
    assert.equal(uiRes.status, 200);
    assert.ok(uiHtml.includes('OmniDesk'));

    // 3. Register host
    const hostWs = await connectWs(baseWs);
    const hostRegisteredP = waitForMessage(hostWs, (m) => m.type === 'host-registered');
    hostWs.send(JSON.stringify({
      type: 'register-host',
      deviceId: '987654321',
      hostSecret: 'secret-token-1',
      hostInfo: { name: 'MacBook-Friend', platform: 'darwin', arch: 'arm64' }
    }));
    const reg = await hostRegisteredP;
    assert.equal(reg.deviceId, '987654321');

    // Probe device API
    const probeRes = await fetch(`${baseHttp}/api/device/987-654-321`);
    const probe = await probeRes.json();
    assert.equal(probe.online, true);
    assert.equal(probe.hostInfo.platform, 'darwin');

    // 4. Viewer connects with wrong PIN first -> rejected
    const viewerWs = await connectWs(baseWs);
    const incomingP = waitForMessage(hostWs, (m) => m.type === 'incoming-viewer');
    const pendingP = waitForMessage(viewerWs, (m) => m.type === 'session-pending');

    viewerWs.send(JSON.stringify({
      type: 'connect-request',
      targetId: '987654321',
      viewerInfo: { name: 'Win-PC', platform: 'win32' }
    }));

    const [incoming, pending] = await Promise.all([incomingP, pendingP]);
    assert.equal(incoming.sessionId, pending.sessionId);

    const hostPin = '654321';
    const unattendedSalt = 'salt123';
    const unattendedHash = sha256(`${unattendedSalt}:mySecretPass`);

    const challengeP = waitForMessage(viewerWs, (m) => m.type === 'host-challenge');
    hostWs.send(JSON.stringify({
      type: 'host-challenge',
      sessionId: incoming.sessionId,
      unattendedSalt,
      requiresApproval: false
    }));
    const challenge = await challengeP;

    const authRespP = waitForMessage(hostWs, (m) => m.type === 'auth-response');
    viewerWs.send(JSON.stringify({
      type: 'auth-response',
      sessionId: pending.sessionId,
      pinProof: sha256(`${challenge.nonce}:000000`),
      unattendedProof: ''
    }));
    const badResp = await authRespP;
    assert.notEqual(badResp.pinProof, sha256(`${incoming.nonce}:${hostPin}`));

    const failResultP = waitForMessage(viewerWs, (m) => m.type === 'auth-result');
    hostWs.send(JSON.stringify({
      type: 'auth-result',
      sessionId: incoming.sessionId,
      ok: false,
      reason: 'Wrong PIN'
    }));
    const failResult = await failResultP;
    assert.equal(failResult.ok, false);

    // 5. Viewer cannot relay on unauthenticated/closed session
    const unauthErrP = waitForMessage(viewerWs, (m) => m.type === 'error');
    viewerWs.send(JSON.stringify({
      type: 'relay-input',
      sessionId: pending.sessionId,
      payload: { kind: 'mouse-move', x: 0.5, y: 0.5 }
    }));
    const unauthErr = await unauthErrP;
    assert.equal(unauthErr.code, 'UNAUTHORIZED_SESSION');

    // 6. Viewer reconnects with valid unattended password -> accepted + relays work
    const incoming2P = waitForMessage(hostWs, (m) => m.type === 'incoming-viewer');
    const pending2P = waitForMessage(viewerWs, (m) => m.type === 'session-pending');
    viewerWs.send(JSON.stringify({
      type: 'connect-request',
      targetId: '987654321',
      viewerInfo: { name: 'Win-PC', platform: 'win32' }
    }));
    const [incoming2, pending2] = await Promise.all([incoming2P, pending2P]);

    const challenge2P = waitForMessage(viewerWs, (m) => m.type === 'host-challenge');
    hostWs.send(JSON.stringify({
      type: 'host-challenge',
      sessionId: incoming2.sessionId,
      unattendedSalt,
      requiresApproval: false
    }));
    const ch2 = await challenge2P;

    const authResp2P = waitForMessage(hostWs, (m) => m.type === 'auth-response');
    const userSalted = sha256(`${ch2.unattendedSalt}:mySecretPass`);
    viewerWs.send(JSON.stringify({
      type: 'auth-response',
      sessionId: pending2.sessionId,
      pinProof: sha256(`${ch2.nonce}:mySecretPass`),
      unattendedProof: sha256(`${ch2.nonce}:${userSalted}`)
    }));
    const goodResp = await authResp2P;
    assert.equal(goodResp.unattendedProof, sha256(`${incoming2.nonce}:${unattendedHash}`));

    const okResultP = waitForMessage(viewerWs, (m) => m.type === 'auth-result');
    hostWs.send(JSON.stringify({ type: 'auth-result', sessionId: incoming2.sessionId, ok: true }));
    const okResult = await okResultP;
    assert.equal(okResult.ok, true);

    // Relay WebRTC offer & WS fallback input
    const offerOnHostP = waitForMessage(hostWs, (m) => m.type === 'webrtc-offer');
    viewerWs.send(JSON.stringify({
      type: 'webrtc-offer',
      sessionId: pending2.sessionId,
      sdp: { type: 'offer', sdp: 'v=0...' }
    }));
    const offerOnHost = await offerOnHostP;
    assert.equal(offerOnHost.sdp.type, 'offer');

    const frameOnViewerP = waitForMessage(viewerWs, (m) => m.type === 'relay-frame');
    hostWs.send(JSON.stringify({
      type: 'relay-frame',
      sessionId: incoming2.sessionId,
      data: 'ZmFrZWpwZWc='
    }));
    const frameOnViewer = await frameOnViewerP;
    assert.equal(frameOnViewer.data, 'ZmFrZWpwZWc=');

    hostWs.close();
    viewerWs.close();
  } finally {
    await srv.stop();
  }
});
