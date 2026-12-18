(() => {
  const $ = (id) => document.getElementById(id);

  // Pure-JS SHA-256 fallback for HTTP LAN contexts where crypto.subtle is unavailable
  function sha256Fallback(str) {
    const utf8 = new TextEncoder().encode(str);
    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;

    const l = utf8.length;
    const totalLen = Math.ceil((l + 9) / 64) * 64;
    const buf = new Uint8Array(totalLen);
    buf.set(utf8);
    buf[l] = 0x80;
    const bitLen = l * 8;
    const view = new DataView(buf.buffer);
    view.setUint32(totalLen - 4, bitLen >>> 0, false);
    view.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false);

    const w = new Uint32Array(64);
    const rotr = (n, x) => (x >>> n) | (x << (32 - n));

    for (let i = 0; i < totalLen; i += 64) {
      for (let t = 0; t < 16; t++) w[t] = view.getUint32(i + t * 4, false);
      for (let t = 16; t < 64; t++) {
        const s0 = rotr(7, w[t - 15]) ^ rotr(18, w[t - 15]) ^ (w[t - 15] >>> 3);
        const s1 = rotr(17, w[t - 2]) ^ rotr(19, w[t - 2]) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let t = 0; t < 64; t++) {
        const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + K[t] + w[t]) >>> 0;
        const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }

    return [h0, h1, h2, h3, h4, h5, h6, h7]
      .map((v) => v.toString(16).padStart(8, '0'))
      .join('');
  }

  async function sha256Hex(str) {
    if (window.crypto?.subtle) {
      const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
      return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    return sha256Fallback(str);
  }

  function formatId(raw) {
    const digits = String(raw || '').replace(/\D/g, '').slice(0, 9);
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }

  function getBaseUrls() {
    const custom = $('server-url').value.trim();
    if (!custom) {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      return { http: location.origin, ws: `${proto}//${location.host}/ws` };
    }
    const clean = custom.replace(/\/+$/, '');
    const http = clean.startsWith('http') ? clean : `https://${clean}`;
    const ws = http.replace(/^http/, 'ws') + '/ws';
    return { http, ws };
  }

  const state = {
    ws: null,
    pc: null,
    dc: null,
    sessionId: null,
    iceServers: [],
    hostInfo: null,
    usingRelay: false,
    preferRelay: false,
    remoteDisplays: [],
    unreadChat: 0,
    relayFallbackTimer: null,
    iceRestartTimer: null,
    pingTimer: null,
    lastPingAt: 0,
    rttMs: null,
    prevBytes: 0,
    prevBytesTs: 0,
    lastMoveAt: 0,
    fpsCounter: 0,
    fpsInterval: null,
    pin: ''
  };

  function setStatus(online, text) {
    const pill = $('server-status');
    pill.classList.toggle('online', online);
    pill.classList.toggle('offline', !online);
    $('server-status-text').textContent = text;
  }

  async function checkServerHealth() {
    try {
      const { http } = getBaseUrls();
      const res = await fetch(`${http}/api/health`);
      const data = await res.json();
      if (data.ok) {
        setStatus(true, `Server Online (${data.hostsOnline} host${data.hostsOnline === 1 ? '' : 's'})`);
      } else {
        setStatus(false, 'Server Error');
      }
    } catch {
      setStatus(false, 'Server Unreachable');
    }
  }

  function loadRecents() {
    try {
      return JSON.parse(localStorage.getItem('omnidesk_recents') || '[]');
    } catch {
      return [];
    }
  }

  function saveRecent(id, hostInfo) {
    const list = loadRecents().filter((item) => item.id !== id);
    list.unshift({
      id,
      name: hostInfo?.name || 'Remote PC',
      platform: hostInfo?.platform || 'unknown',
      at: Date.now()
    });
    localStorage.setItem('omnidesk_recents', JSON.stringify(list.slice(0, 8)));
    renderRecents();
  }

  function renderRecents() {
    const container = $('recent-list');
    const recents = loadRecents();
    if (!recents.length) {
      container.innerHTML = '<p class="muted small">No recent connections yet.</p>';
      return;
    }
    container.innerHTML = '';
    for (const item of recents) {
      const div = document.createElement('div');
      div.className = 'recent-item';
      div.innerHTML = `
        <div>
          <strong>${escapeHtml(item.name)}</strong>
          <div class="muted small">${formatId(item.id)} · ${escapeHtml(item.platform)}</div>
        </div>
        <span class="btn btn-sm">Fill</span>
      `;
      div.addEventListener('click', () => {
        $('target-id').value = formatId(item.id);
        $('target-id').dispatchEvent(new Event('input'));
        $('target-pin').focus();
      });
      container.appendChild(div);
    }
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  let probeTimer = null;
  $('target-id').addEventListener('input', (e) => {
    e.target.value = formatId(e.target.value);
    const digits = e.target.value.replace(/\D/g, '');
    const probe = $('device-probe');
    clearTimeout(probeTimer);
    if (digits.length < 9) {
      probe.textContent = '';
      probe.className = 'probe-text';
      return;
    }
    probe.textContent = 'Checking availability…';
    probeTimer = setTimeout(async () => {
      try {
        const { http } = getBaseUrls();
        const res = await fetch(`${http}/api/device/${digits}`);
        const data = await res.json();
        if (data.online) {
          probe.textContent = `Online: ${data.hostInfo.name} (${data.hostInfo.platform})`;
          probe.className = 'probe-text ok';
        } else {
          probe.textContent = 'Device is currently offline';
          probe.className = 'probe-text err';
        }
      } catch {
        probe.textContent = '';
      }
    }, 250);
  });

  function showError(msg) {
    const el = $('connect-error');
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  function hideError() {
    $('connect-error').classList.add('hidden');
  }

  function sendSignal(payload) {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify(payload));
    }
  }

  function sendControlPayload(payload) {
    if (!state.usingRelay && state.dc && state.dc.readyState === 'open') {
      state.dc.send(JSON.stringify(payload));
      return true;
    }
    if (state.sessionId) {
      sendSignal({
        type: payload.relayType || 'relay-input',
        sessionId: state.sessionId,
        payload
      });
      return true;
    }
    return false;
  }

  function showSessionView() {
    $('connect-view').classList.add('hidden');
    $('session-view').classList.remove('hidden');
    $('session-overlay').classList.remove('hidden');
    $('overlay-text').textContent = 'Authenticating with remote PC…';
  }

  function resetToConnectView(errorMsg) {
    clearTimeout(state.relayFallbackTimer);
    clearTimeout(state.iceRestartTimer);
    clearInterval(state.fpsInterval);
    clearInterval(state.pingTimer);
    if (state.pc) {
      try { state.pc.close(); } catch {}
      state.pc = null;
    }
    state.dc = null;
    if (state.ws) {
      const stale = state.ws;
      state.ws = null;
      stale.onopen = stale.onclose = stale.onerror = stale.onmessage = null;
      try { stale.close(); } catch {}
    }
    state.sessionId = null;
    state.usingRelay = false;
    state.rttMs = null;
    state.prevBytes = 0;
    state.prevBytesTs = 0;
    $('remote-video').srcObject = null;
    $('remote-video').classList.remove('hidden');
    $('relay-canvas').classList.add('hidden');
    $('session-view').classList.add('hidden');
    $('connect-view').classList.remove('hidden');
    $('connect-btn').disabled = false;
    if (errorMsg) showError(errorMsg);
  }

  function updateTransportBadge(label) {
    $('transport-badge').textContent = label;
  }

  function switchToRelayMode() {
    if (state.usingRelay) return;
    state.usingRelay = true;
    $('remote-video').classList.add('hidden');
    $('relay-canvas').classList.remove('hidden');
    $('session-overlay').classList.add('hidden');
    updateTransportBadge('WS Relay');
    sendSignal({
      type: 'relay-mode',
      sessionId: state.sessionId,
      mode: 'ws-relay',
      quality: $('quality-select').value
    });
  }

  function handleIncomingControlMessage(data) {
    if (!data || typeof data !== 'object') return;
    if (data.kind === 'clipboard') {
      $('clipboard-text').value = data.text || '';
    } else if (data.kind === 'chat') {
      appendChatMessage(data.text, false);
    } else if (data.kind === 'displays') {
      populateDisplays(data.displays || [], data.activeId);
    }
  }

  function populateDisplays(displays, activeId) {
    const sel = $('display-select');
    sel.innerHTML = '';
    for (const d of displays) {
      const opt = document.createElement('option');
      opt.value = d.id;
      opt.textContent = d.name || `Display ${sel.length + 1}`;
      if (d.id === activeId) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  async function startWebRTC() {
    if (state.preferRelay) {
      switchToRelayMode();
      return;
    }

    const pc = new RTCPeerConnection({ iceServers: state.iceServers });
    state.pc = pc;

    const dc = pc.createDataChannel('omnidesk-control', { ordered: true });
    state.dc = dc;
    dc.onopen = () => {
      updateTransportBadge('WebRTC P2P');
      sendControlPayload({ kind: 'quality', quality: $('quality-select').value });
    };
    dc.onmessage = (ev) => {
      try {
        handleIncomingControlMessage(JSON.parse(ev.data));
      } catch {}
    };

    pc.addTransceiver('video', { direction: 'recvonly' });
    pc.addTransceiver('audio', { direction: 'recvonly' });

    pc.ontrack = (ev) => {
      const video = $('remote-video');
      if (ev.streams && ev.streams[0]) {
        video.srcObject = ev.streams[0];
      } else {
        const stream = video.srcObject || new MediaStream();
        stream.addTrack(ev.track);
        video.srcObject = stream;
      }
      $('session-overlay').classList.add('hidden');
      updateTransportBadge('WebRTC P2P');
      clearTimeout(state.relayFallbackTimer);
    };

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        sendSignal({
          type: 'ice-candidate',
          sessionId: state.sessionId,
          candidate: ev.candidate
        });
      }
    };

    pc.oniceconnectionstatechange = () => {
      const st = pc.iceConnectionState;
      if (st === 'connected' || st === 'completed') {
        clearTimeout(state.iceRestartTimer);
      } else if (st === 'disconnected') {
        clearTimeout(state.iceRestartTimer);
        state.iceRestartTimer = setTimeout(async () => {
          if (pc.iceConnectionState === 'disconnected' && !state.usingRelay && state.sessionId) {
            try {
              const restartOffer = await pc.createOffer({ iceRestart: true });
              await pc.setLocalDescription(restartOffer);
              sendSignal({ type: 'webrtc-offer', sessionId: state.sessionId, sdp: restartOffer });
            } catch {
              switchToRelayMode();
            }
          }
        }, 3000);
      } else if (st === 'failed') {
        switchToRelayMode();
      }
    };

    state.relayFallbackTimer = setTimeout(() => {
      if (!$('remote-video').srcObject) {
        switchToRelayMode();
      }
    }, 8500);

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    sendSignal({
      type: 'webrtc-offer',
      sessionId: state.sessionId,
      sdp: offer
    });
  }

  function renderRelayFrame(base64Jpeg) {
    const canvas = $('relay-canvas');
    const ctx = canvas.getContext('2d');
    const img = new Image();
    img.onload = () => {
      if (canvas.width !== img.width || canvas.height !== img.height) {
        canvas.width = img.width;
        canvas.height = img.height;
      }
      ctx.drawImage(img, 0, 0);
      state.fpsCounter += 1;
      $('session-overlay').classList.add('hidden');
    };
    img.src = `data:image/jpeg;base64,${base64Jpeg}`;
  }

  $('connect-form').addEventListener('submit', (e) => {
    e.preventDefault();
    hideError();

    const targetId = $('target-id').value.replace(/\D/g, '');
    const pin = $('target-pin').value.trim();
    if (targetId.length !== 9) {
      showError('Please enter a valid 9-digit Device ID.');
      return;
    }
    if (!pin) {
      showError('Please enter the PIN or Unattended Password.');
      return;
    }

    state.pin = pin;
    state.preferRelay = $('prefer-relay').checked;
    $('connect-btn').disabled = true;

    const { ws: wsUrl } = getBaseUrls();
    const ws = new WebSocket(wsUrl);
    state.ws = ws;

    ws.onopen = () => {
      if (state.ws !== ws) return;
      showSessionView();
      ws.send(JSON.stringify({
        type: 'connect-request',
        targetId,
        viewerInfo: {
          name: 'Web Browser',
          platform: navigator.platform || 'web'
        }
      }));
      state.pingTimer = setInterval(() => {
        state.lastPingAt = performance.now();
        sendSignal({ type: 'ping' });
      }, 4000);
    };

    ws.onerror = () => {
      if (state.ws !== ws) return;
      resetToConnectView('Could not connect to signaling server.');
    };

    ws.onclose = () => {
      if (state.ws !== ws) return;
      if (!$('session-view').classList.contains('hidden')) {
        resetToConnectView('Connection closed.');
      }
    };

    ws.onmessage = async (ev) => {
      if (state.ws !== ws) return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }

      switch (msg.type) {
        case 'pong':
          if (state.lastPingAt) {
            state.rttMs = Math.round(performance.now() - state.lastPingAt);
          }
          break;

        case 'error':
          resetToConnectView(msg.message || 'Connection error.');
          break;

        case 'session-pending':
          state.sessionId = msg.sessionId;
          state.iceServers = msg.iceServers || [];
          state.hostInfo = msg.hostInfo || {};
          $('remote-title').textContent = `${state.hostInfo.name || 'Remote PC'} (${state.hostInfo.platform || ''})`;
          break;

        case 'host-challenge': {
          $('overlay-text').textContent = msg.requiresApproval
            ? 'Waiting for host approval & verifying PIN…'
            : 'Verifying credentials…';
          const pinProof = await sha256Hex(`${msg.nonce}:${state.pin}`);
          let unattendedProof = '';
          if (msg.unattendedSalt) {
            const saltedHash = await sha256Hex(`${msg.unattendedSalt}:${state.pin}`);
            unattendedProof = await sha256Hex(`${msg.nonce}:${saltedHash}`);
          }
          sendSignal({
            type: 'auth-response',
            sessionId: state.sessionId,
            pinProof,
            unattendedProof
          });
          break;
        }

        case 'auth-result':
          if (!msg.ok) {
            resetToConnectView(msg.reason || 'Authentication failed.');
            return;
          }
          saveRecent(targetId, state.hostInfo);
          $('overlay-text').textContent = 'Starting remote desktop stream…';
          startFpsHud();
          await startWebRTC();
          break;

        case 'webrtc-answer':
          if (state.pc && msg.sdp) {
            await state.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          }
          break;

        case 'ice-candidate':
          if (state.pc && msg.candidate) {
            try {
              await state.pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
            } catch {}
          }
          break;

        case 'host-meta':
          if (msg.displays) populateDisplays(msg.displays, msg.activeId);
          break;

        case 'relay-frame':
          renderRelayFrame(msg.data);
          break;

        case 'relay-clipboard':
          $('clipboard-text').value = msg.text || '';
          break;

        case 'relay-chat':
          appendChatMessage(msg.text, false);
          break;

        case 'session-ended':
          resetToConnectView(`Session ended: ${msg.reason || 'Disconnected'}`);
          break;
      }
    };
  });

  function startFpsHud() {
    clearInterval(state.fpsInterval);
    state.fpsCounter = 0;
    state.prevBytes = 0;
    state.prevBytesTs = performance.now();
    state.fpsInterval = setInterval(async () => {
      const rttTxt = state.rttMs !== null ? `${state.rttMs}ms` : '…';
      if (!state.usingRelay && state.pc) {
        try {
          const stats = await state.pc.getStats();
          let fps = 0;
          let width = 0;
          let height = 0;
          let bytes = 0;
          stats.forEach((report) => {
            if (report.type === 'inbound-rtp' && report.kind === 'video') {
              fps = Math.round(report.framesPerSecond || 0);
              width = report.frameWidth || 0;
              height = report.frameHeight || 0;
              bytes = report.bytesReceived || 0;
            }
          });
          const now = performance.now();
          const dt = Math.max(0.1, (now - state.prevBytesTs) / 1000);
          const mbps = state.prevBytes > 0 ? (((bytes - state.prevBytes) * 8) / dt / 1_000_000).toFixed(1) : '0.0';
          state.prevBytes = bytes;
          state.prevBytesTs = now;
          const resTxt = width && height ? `${width}×${height}` : '';
          $('stats-hud').textContent = `${fps} FPS · ${mbps} Mbps · ${rttTxt} ${resTxt}`.trim();
          return;
        } catch {}
      }
      $('stats-hud').textContent = `${state.fpsCounter} FPS · ${rttTxt}`;
      state.fpsCounter = 0;
    }, 1000);
  }

  // Mouse & Keyboard Input Capture on Active Surface
  function getActiveSurface() {
    return state.usingRelay ? $('relay-canvas') : $('remote-video');
  }

  function getNormalizedCoords(e) {
    const el = getActiveSurface();
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    return { x, y };
  }

  function attachSurfaceEvents(el) {
    el.addEventListener('contextmenu', (e) => e.preventDefault());

    el.addEventListener('mousemove', (e) => {
      const now = performance.now();
      if (now - state.lastMoveAt < 12) return;
      state.lastMoveAt = now;
      const pos = getNormalizedCoords(e);
      if (!pos) return;
      sendControlPayload({ kind: 'mouse-move', x: pos.x, y: pos.y });
    });

    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      $('stage-wrap').focus();
      const pos = getNormalizedCoords(e);
      if (!pos) return;
      sendControlPayload({ kind: 'mouse-down', button: e.button, x: pos.x, y: pos.y });
    });

    el.addEventListener('mouseup', (e) => {
      e.preventDefault();
      const pos = getNormalizedCoords(e);
      if (!pos) return;
      sendControlPayload({ kind: 'mouse-up', button: e.button, x: pos.x, y: pos.y });
    });

    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      sendControlPayload({ kind: 'mouse-wheel', deltaX: e.deltaX, deltaY: e.deltaY });
    }, { passive: false });
  }

  attachSurfaceEvents($('remote-video'));
  attachSurfaceEvents($('relay-canvas'));

  function shouldIgnoreKeyEvent(e) {
    const tag = e.target?.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  function buildKeyPayload(type, e) {
    return {
      kind: type,
      code: e.code,
      key: e.key,
      ctrlKey: e.ctrlKey,
      altKey: e.altKey,
      shiftKey: e.shiftKey,
      metaKey: e.metaKey,
      mapCtrlToCmd: $('map-cmd-ctrl').checked
    };
  }

  window.addEventListener('blur', () => {
    if (!$('session-view').classList.contains('hidden')) {
      sendControlPayload({ kind: 'release-all' });
    }
  });

  window.addEventListener('keydown', (e) => {
    if ($('session-view').classList.contains('hidden') || shouldIgnoreKeyEvent(e)) return;
    if (e.code === 'F11') return;
    e.preventDefault();
    sendControlPayload(buildKeyPayload('key-down', e));
  });

  window.addEventListener('keyup', (e) => {
    if ($('session-view').classList.contains('hidden') || shouldIgnoreKeyEvent(e)) return;
    e.preventDefault();
    sendControlPayload(buildKeyPayload('key-up', e));
  });

  // Toolbar Actions
  $('btn-disconnect').addEventListener('click', () => {
    sendControlPayload({ kind: 'release-all' });
    if (state.sessionId) sendSignal({ type: 'end-session', sessionId: state.sessionId });
    resetToConnectView();
  });

  $('btn-fit').addEventListener('click', () => {
    const wrap = $('stage-wrap');
    const isNative = wrap.classList.toggle('native-zoom');
    $('btn-fit').textContent = isNative ? '1:1' : 'Fit';
  });

  $('btn-fullscreen').addEventListener('click', () => {
    if (!document.fullscreenElement) {
      $('session-view').requestFullscreen?.();
    } else {
      document.exitFullscreen?.();
    }
  });

  $('display-select').addEventListener('change', (e) => {
    sendControlPayload({ kind: 'switch-display', displayId: e.target.value, relayType: 'relay-control' });
  });

  $('quality-select').addEventListener('change', (e) => {
    sendControlPayload({ kind: 'quality', quality: e.target.value, relayType: 'relay-control' });
  });

  // Shortcut menu
  $('btn-shortcuts').addEventListener('click', (e) => {
    e.stopPropagation();
    $('shortcut-menu').classList.toggle('hidden');
  });

  document.addEventListener('click', () => $('shortcut-menu').classList.add('hidden'));

  $('shortcut-menu').querySelectorAll('button[data-keys]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const keys = btn.dataset.keys.split('+');
      sendControlPayload({ kind: 'key-combo', keys });
    });
  });

  // Drawers
  function toggleDrawer(id) {
    ['drawer-clipboard', 'drawer-files', 'drawer-chat'].forEach((d) => {
      if (d === id) $(d).classList.toggle('hidden');
      else $(d).classList.add('hidden');
    });
    if (id === 'drawer-chat') {
      state.unreadChat = 0;
      $('chat-badge').classList.add('hidden');
    }
  }

  $('btn-clipboard').addEventListener('click', () => toggleDrawer('drawer-clipboard'));
  $('btn-files').addEventListener('click', () => toggleDrawer('drawer-files'));
  $('btn-chat').addEventListener('click', () => toggleDrawer('drawer-chat'));
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => $(btn.dataset.close).classList.add('hidden'));
  });

  $('btn-push-clip').addEventListener('click', () => {
    const text = $('clipboard-text').value;
    sendControlPayload({ kind: 'clipboard-set', text, relayType: 'relay-clipboard' });
  });

  $('btn-pull-clip').addEventListener('click', () => {
    sendControlPayload({ kind: 'clipboard-get', relayType: 'relay-clipboard' });
  });

  $('btn-type-text').addEventListener('click', () => {
    const text = $('clipboard-text').value;
    if (text) sendControlPayload({ kind: 'type-text', text });
  });

  $('btn-open-guide').addEventListener('click', () => $('modal-guide').classList.remove('hidden'));
  $('btn-close-guide').addEventListener('click', () => $('modal-guide').classList.add('hidden'));

  // File transfer
  async function sendFile(file) {
    const transferId = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const row = document.createElement('div');
    row.className = 'transfer-item';
    row.textContent = `Sending ${file.name} (0%)…`;
    $('file-transfers').prepend(row);

    const chunkSize = 32 * 1024;
    const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));
    const buf = await file.arrayBuffer();

    for (let i = 0; i < totalChunks; i++) {
      const slice = new Uint8Array(buf.slice(i * chunkSize, (i + 1) * chunkSize));
      let binary = '';
      for (let j = 0; j < slice.length; j++) binary += String.fromCharCode(slice[j]);
      const data = btoa(binary);

      sendControlPayload({
        kind: 'file-chunk',
        relayType: 'relay-file',
        transferId,
        name: file.name,
        size: file.size,
        index: i,
        total: totalChunks,
        data
      });
      const pct = Math.round(((i + 1) / totalChunks) * 100);
      row.textContent = pct === 100 ? `Sent ${file.name} ✓` : `Sending ${file.name} (${pct}%)…`;
      await new Promise((r) => setTimeout(r, 4));
    }
  }

  $('file-input').addEventListener('change', (e) => {
    for (const file of e.target.files) sendFile(file);
    e.target.value = '';
  });

  const dropzone = $('file-dropzone');
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    for (const file of e.dataTransfer.files) sendFile(file);
  });

  // Chat
  function appendChatMessage(text, isMe) {
    const div = document.createElement('div');
    div.className = `chat-msg ${isMe ? 'me' : ''}`;
    div.textContent = text;
    $('chat-messages').appendChild(div);
    $('chat-messages').scrollTop = $('chat-messages').scrollHeight;
    if (!isMe && $('drawer-chat').classList.contains('hidden')) {
      state.unreadChat += 1;
      $('chat-badge').textContent = state.unreadChat;
      $('chat-badge').classList.remove('hidden');
    }
  }

  $('chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('chat-input').value.trim();
    if (!text) return;
    $('chat-input').value = '';
    appendChatMessage(text, true);
    sendControlPayload({ kind: 'chat', text, relayType: 'relay-chat' });
  });

  $('server-url').addEventListener('change', checkServerHealth);
  renderRecents();
  checkServerHealth();
})();
