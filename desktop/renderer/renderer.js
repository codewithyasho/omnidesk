(() => {
  const $ = (id) => document.getElementById(id);

  function formatId(raw) {
    const digits = String(raw || '').replace(/\D/g, '').slice(0, 9);
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }

  function randomPin() {
    return String(Math.floor(100000 + Math.random() * 900000));
  }

  function getWsUrl(httpUrl) {
    const clean = String(httpUrl || 'http://localhost:3080').trim().replace(/\/+$/, '');
    const withProto = clean.startsWith('http') ? clean : `https://${clean}`;
    return withProto.replace(/^http/, 'ws') + '/ws';
  }

  function getHttpUrl(raw) {
    const clean = String(raw || 'http://localhost:3080').trim().replace(/\/+$/, '');
    return clean.startsWith('http') ? clean : `https://${clean}`;
  }

  const QUALITY_PRESETS = {
    high: { maxBitrate: 8_000_000, maxFramerate: 60, maxW: 1600, jpegQ: 0.78, intervalMs: 45 },
    balanced: { maxBitrate: 3_500_000, maxFramerate: 30, maxW: 1280, jpegQ: 0.62, intervalMs: 65 },
    low: { maxBitrate: 1_200_000, maxFramerate: 20, maxW: 960, jpegQ: 0.48, intervalMs: 105 }
  };

  const appState = {
    appInfo: null,
    config: null,
    pin: randomPin(),
    displays: [],
    activeDisplayId: null,

    // Host state
    hostWs: null,
    hostReconnectTimer: null,
    hostPingTimer: null,
    hostReconnectAttempts: 0,
    hostIceServers: [],
    hostSessions: new Map(),
    pendingApprovalResolve: null,

    // Viewer state
    viewerWs: null,
    viewerPc: null,
    viewerDc: null,
    viewerSessionId: null,
    viewerIceServers: [],
    viewerHostInfo: null,
    viewerUsingRelay: false,
    viewerRelayTimer: null,
    viewerIceRestartTimer: null,
    viewerPingTimer: null,
    viewerLastPingAt: 0,
    viewerRttMs: null,
    viewerPrevBytes: 0,
    viewerPrevBytesTs: 0,
    viewerFpsInterval: null,
    viewerFpsCounter: 0,
    viewerUnreadChat: 0,
    viewerPin: '',
    lastMoveAt: 0
  };

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function syncSleepBlocker() {
    const active = appState.hostSessions.size > 0 || Boolean(appState.viewerSessionId);
    window.omnidesk.setSessionActive(active);
  }

  // ==================== HOST ENGINE ====================

  function setServerOnlineUI(online, label) {
    const dot = $('server-dot');
    dot.classList.toggle('online', online);
    dot.classList.toggle('offline', !online);
    $('server-state-text').textContent = label;
    $('host-online-pill').textContent = online ? 'Ready' : 'Offline';
    $('host-online-pill').classList.toggle('online', online);
  }

  async function refreshDisplays() {
    const res = await window.omnidesk.getDisplays();
    appState.displays = res.displays || [];
    appState.activeDisplayId = res.activeDisplayId;

    const sel = $('host-display-select');
    sel.innerHTML = '';
    for (const d of appState.displays) {
      const opt = document.createElement('option');
      opt.value = d.displayId;
      opt.textContent = `${d.name} (${d.bounds.width}×${d.bounds.height})`;
      if (d.displayId === appState.activeDisplayId) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  function sendHostWs(payload) {
    if (appState.hostWs && appState.hostWs.readyState === WebSocket.OPEN) {
      appState.hostWs.send(JSON.stringify(payload));
    }
  }

  function updateHostActiveBanner() {
    const banner = $('host-active-banner');
    syncSleepBlocker();
    if (appState.hostSessions.size === 0) {
      banner.classList.add('hidden');
      return;
    }
    banner.classList.remove('hidden');
    const first = appState.hostSessions.values().next().value;
    $('host-viewer-label').textContent = `${first.viewerInfo?.name || 'Remote user'} is controlling your screen`;
    $('host-transport-label').textContent = first.usingRelay ? 'WS Relay Mode' : 'WebRTC P2P';
  }

  async function applyHostQuality(pc, quality = 'balanced') {
    if (!pc) return;
    const preset = QUALITY_PRESETS[quality] || QUALITY_PRESETS.balanced;
    try {
      const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (!sender) return;
      const params = sender.getParameters();
      if (!params.encodings || !params.encodings.length) params.encodings = [{}];
      params.degradationPreference = 'maintain-resolution';
      params.encodings[0].maxBitrate = preset.maxBitrate;
      params.encodings[0].maxFramerate = preset.maxFramerate;
      await sender.setParameters(params);
    } catch {
      // Some platforms restrict specific encoder parameters
    }
  }

  async function captureScreenStream(displayId) {
    await refreshDisplays();
    const target = appState.displays.find((d) => d.displayId === String(displayId)) || appState.displays[0];
    if (!target) throw new Error('No display source available');
    await window.omnidesk.setActiveDisplay(target.displayId);
    appState.activeDisplayId = target.displayId;

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource: 'desktop',
          chromeMediaSourceId: target.sourceId,
          maxFrameRate: 60
        }
      }
    });

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack && 'contentHint' in videoTrack) {
      videoTrack.contentHint = 'detail';
    }
    return stream;
  }

  function startHostRelayLoop(sessionId, quality = 'balanced') {
    const sess = appState.hostSessions.get(sessionId);
    if (!sess || !sess.stream) return;
    stopHostRelayLoop(sess);
    sess.usingRelay = true;
    updateHostActiveBanner();

    const video = document.createElement('video');
    video.srcObject = sess.stream;
    video.muted = true;
    video.play().catch(() => {});

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const cfg = QUALITY_PRESETS[quality] || QUALITY_PRESETS.balanced;

    sess.relayVideo = video;
    sess.relayTimer = setInterval(() => {
      if (!video.videoWidth || !video.videoHeight) return;
      if (!appState.hostWs || appState.hostWs.readyState !== WebSocket.OPEN) return;
      if (appState.hostWs.bufferedAmount > 1024 * 1024) return;
      const scale = Math.min(1, cfg.maxW / video.videoWidth);
      const w = Math.max(1, Math.round(video.videoWidth * scale));
      const h = Math.max(1, Math.round(video.videoHeight * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.drawImage(video, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/jpeg', cfg.jpegQ);
      const base64 = dataUrl.split(',')[1];
      sendHostWs({ type: 'relay-frame', sessionId, data: base64 });
    }, cfg.intervalMs);
  }

  function stopHostRelayLoop(sess) {
    if (sess.relayTimer) {
      clearInterval(sess.relayTimer);
      sess.relayTimer = null;
    }
    if (sess.relayVideo) {
      sess.relayVideo.srcObject = null;
      sess.relayVideo = null;
    }
  }

  function cleanupHostSession(sessionId) {
    const sess = appState.hostSessions.get(sessionId);
    if (!sess) return;
    stopHostRelayLoop(sess);
    window.omnidesk.releaseAllInputs();
    if (sess.pc) {
      try { sess.pc.close(); } catch {}
    }
    if (sess.stream) {
      sess.stream.getTracks().forEach((t) => t.stop());
    }
    appState.hostSessions.delete(sessionId);
    updateHostActiveBanner();
  }

  function sendToHostSession(sessionId, payload, relayType = 'relay-control') {
    const sess = appState.hostSessions.get(sessionId);
    if (!sess) return;
    if (sess.dc && sess.dc.readyState === 'open') {
      sess.dc.send(JSON.stringify(payload));
    } else {
      sendHostWs({ type: relayType, sessionId, ...payload });
    }
  }

  async function handleHostControlMessage(sessionId, msg) {
    if (!msg || typeof msg !== 'object') return;
    const sess = appState.hostSessions.get(sessionId);
    if (!sess) return;

    switch (msg.kind) {
      case 'mouse-move':
      case 'mouse-down':
      case 'mouse-up':
      case 'mouse-wheel':
      case 'key-down':
      case 'key-up':
      case 'key-combo':
      case 'type-text':
      case 'release-all':
        window.omnidesk.injectInput(msg);
        break;

      case 'clipboard-get': {
        const text = await window.omnidesk.readClipboard();
        sendToHostSession(sessionId, { kind: 'clipboard', text }, 'relay-clipboard');
        break;
      }

      case 'clipboard-set':
        await window.omnidesk.writeClipboard(msg.text || '');
        break;

      case 'chat':
        appendHostChat(msg.text, false);
        $('host-drawer-chat').classList.remove('hidden');
        break;

      case 'file-chunk': {
        const res = await window.omnidesk.saveIncomingFileChunk(msg);
        if (res.done) {
          window.omnidesk.showNotification('OmniDesk File Received', `Saved ${msg.name} to Downloads/OmniDesk`);
        }
        break;
      }

      case 'switch-display': {
        const newStream = await captureScreenStream(msg.displayId);
        const newTrack = newStream.getVideoTracks()[0];
        if (sess.pc && newTrack) {
          const sender = sess.pc.getSenders().find((s) => s.track?.kind === 'video');
          if (sender) await sender.replaceTrack(newTrack);
        }
        if (sess.stream) sess.stream.getTracks().forEach((t) => t.stop());
        sess.stream = newStream;
        if (sess.relayVideo) sess.relayVideo.srcObject = newStream;
        break;
      }

      case 'quality':
        sess.quality = msg.quality || 'balanced';
        await applyHostQuality(sess.pc, sess.quality);
        if (sess.usingRelay) startHostRelayLoop(sessionId, sess.quality);
        break;
    }
  }

  function promptHostApproval(viewerInfo) {
    return new Promise((resolve) => {
      $('approval-desc').textContent = `${viewerInfo?.name || 'A remote user'} (${viewerInfo?.platform || 'unknown'}, ${viewerInfo?.ip || ''}) wants to control this computer.`;
      $('modal-approval').classList.remove('hidden');
      appState.pendingApprovalResolve = resolve;
    });
  }

  $('btn-approve-viewer').addEventListener('click', () => {
    $('modal-approval').classList.add('hidden');
    appState.pendingApprovalResolve?.(true);
    appState.pendingApprovalResolve = null;
  });

  $('btn-deny-viewer').addEventListener('click', () => {
    $('modal-approval').classList.add('hidden');
    appState.pendingApprovalResolve?.(false);
    appState.pendingApprovalResolve = null;
  });

  function connectHostSocket() {
    clearTimeout(appState.hostReconnectTimer);
    clearInterval(appState.hostPingTimer);
    if (appState.hostWs) {
      const stale = appState.hostWs;
      appState.hostWs = null;
      stale.onopen = stale.onclose = stale.onerror = stale.onmessage = null;
      try { stale.close(); } catch {}
    }

    const wsUrl = getWsUrl(appState.config.serverUrl);
    setServerOnlineUI(false, 'Connecting…');

    const ws = new WebSocket(wsUrl);
    appState.hostWs = ws;

    ws.onopen = () => {
      if (appState.hostWs !== ws) return;
      appState.hostReconnectAttempts = 0;
      ws.send(JSON.stringify({
        type: 'register-host',
        deviceId: appState.config.deviceId,
        hostSecret: appState.config.hostSecret,
        hostInfo: {
          name: appState.appInfo.hostname,
          platform: appState.appInfo.platform,
          arch: appState.appInfo.arch,
          version: appState.appInfo.version
        }
      }));
      clearInterval(appState.hostPingTimer);
      appState.hostPingTimer = setInterval(() => {
        if (appState.hostWs === ws) sendHostWs({ type: 'ping' });
      }, 15_000);
    };

    ws.onclose = (ev) => {
      if (appState.hostWs !== ws) return;
      appState.hostWs = null;
      clearInterval(appState.hostPingTimer);
      setServerOnlineUI(false, 'Reconnecting…');
      appState.hostReconnectAttempts += 1;
      const baseDelay = ev?.code === 4001 ? 5000 : 1000 * Math.pow(1.6, Math.min(appState.hostReconnectAttempts, 6));
      const delay = Math.min(15_000, baseDelay);
      appState.hostReconnectTimer = setTimeout(connectHostSocket, delay);
    };

    ws.onerror = () => {
      if (appState.hostWs !== ws) return;
      setServerOnlineUI(false, 'Server Unreachable');
    };

    ws.onmessage = async (ev) => {
      if (appState.hostWs !== ws) return;
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }

      switch (msg.type) {
        case 'host-registered':
          appState.hostIceServers = msg.iceServers || [];
          if (msg.deviceId && msg.deviceId !== appState.config.deviceId) {
            appState.config.deviceId = msg.deviceId;
            await window.omnidesk.saveConfig({ deviceId: msg.deviceId });
          }
          $('my-device-id').textContent = formatId(appState.config.deviceId);
          setServerOnlineUI(true, 'Connected');
          break;

        case 'incoming-viewer': {
          appState.hostSessions.set(msg.sessionId, {
            nonce: msg.nonce,
            viewerInfo: msg.viewerInfo,
            pc: null,
            dc: null,
            stream: null,
            quality: 'balanced',
            usingRelay: false
          });
          sendHostWs({
            type: 'host-challenge',
            sessionId: msg.sessionId,
            unattendedSalt: appState.config.unattendedSalt || null,
            requiresApproval: appState.config.requireApproval
          });
          break;
        }

        case 'auth-response': {
          const sess = appState.hostSessions.get(msg.sessionId);
          if (!sess) return;
          const check = await window.omnidesk.verifyChallenge({
            nonce: sess.nonce,
            currentPin: appState.pin,
            pinProof: msg.pinProof,
            unattendedProof: msg.unattendedProof
          });

          if (!check.ok) {
            sendHostWs({ type: 'auth-result', sessionId: msg.sessionId, ok: false, reason: 'Incorrect PIN or Password' });
            cleanupHostSession(msg.sessionId);
            return;
          }

          if (appState.config.requireApproval && check.method !== 'unattended') {
            const approved = await promptHostApproval(sess.viewerInfo);
            if (!approved) {
              sendHostWs({ type: 'auth-result', sessionId: msg.sessionId, ok: false, reason: 'Denied by host user' });
              cleanupHostSession(msg.sessionId);
              return;
            }
          }

          try {
            sess.stream = await captureScreenStream(appState.activeDisplayId);
          } catch (err) {
            sendHostWs({ type: 'auth-result', sessionId: msg.sessionId, ok: false, reason: `Screen capture failed: ${err.message}` });
            cleanupHostSession(msg.sessionId);
            return;
          }

          sendHostWs({ type: 'auth-result', sessionId: msg.sessionId, ok: true });
          sendHostWs({
            type: 'host-meta',
            sessionId: msg.sessionId,
            displays: appState.displays.map((d) => ({ id: d.displayId, name: d.name })),
            activeId: appState.activeDisplayId
          });
          updateHostActiveBanner();
          window.omnidesk.showNotification('OmniDesk Session Started', `${sess.viewerInfo?.name || 'Remote user'} connected.`);
          break;
        }

        case 'webrtc-offer': {
          const sess = appState.hostSessions.get(msg.sessionId);
          if (!sess || !sess.stream) return;

          if (!sess.pc) {
            const pc = new RTCPeerConnection({ iceServers: appState.hostIceServers });
            sess.pc = pc;

            pc.ondatachannel = (e) => {
              const dc = e.channel;
              sess.dc = dc;
              dc.onopen = () => {
                dc.send(JSON.stringify({
                  kind: 'displays',
                  displays: appState.displays.map((d) => ({ id: d.displayId, name: d.name })),
                  activeId: appState.activeDisplayId
                }));
              };
              dc.onmessage = (mev) => {
                try { handleHostControlMessage(msg.sessionId, JSON.parse(mev.data)); } catch {}
              };
            };

            pc.onicecandidate = (e) => {
              if (e.candidate) {
                sendHostWs({ type: 'ice-candidate', sessionId: msg.sessionId, candidate: e.candidate });
              }
            };

            sess.stream.getTracks().forEach((track) => pc.addTrack(track, sess.stream));
          }

          await sess.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          const answer = await sess.pc.createAnswer();
          await sess.pc.setLocalDescription(answer);
          await applyHostQuality(sess.pc, sess.quality);
          sendHostWs({ type: 'webrtc-answer', sessionId: msg.sessionId, sdp: answer });
          break;
        }

        case 'ice-candidate': {
          const sess = appState.hostSessions.get(msg.sessionId);
          if (sess?.pc && msg.candidate) {
            try { await sess.pc.addIceCandidate(new RTCIceCandidate(msg.candidate)); } catch {}
          }
          break;
        }

        case 'relay-mode':
          startHostRelayLoop(msg.sessionId, msg.quality);
          break;

        case 'relay-input':
        case 'relay-control':
        case 'relay-clipboard':
        case 'relay-file':
        case 'relay-chat':
          handleHostControlMessage(msg.sessionId, msg.payload || msg);
          break;

        case 'session-ended':
          cleanupHostSession(msg.sessionId);
          break;
      }
    };
  }

  function appendHostChat(text, isMe) {
    const div = document.createElement('div');
    div.className = `chat-msg ${isMe ? 'me' : ''}`;
    div.textContent = text;
    $('host-chat-messages').appendChild(div);
    $('host-chat-messages').scrollTop = $('host-chat-messages').scrollHeight;
  }

  $('host-chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('host-chat-input').value.trim();
    if (!text) return;
    $('host-chat-input').value = '';
    appendHostChat(text, true);
    for (const sessionId of appState.hostSessions.keys()) {
      sendToHostSession(sessionId, { kind: 'chat', text }, 'relay-chat');
    }
  });

  // ==================== VIEWER ENGINE ====================

  function sendViewerWs(payload) {
    if (appState.viewerWs && appState.viewerWs.readyState === WebSocket.OPEN) {
      appState.viewerWs.send(JSON.stringify(payload));
    }
  }

  function sendViewerControl(payload) {
    if (!appState.viewerUsingRelay && appState.viewerDc && appState.viewerDc.readyState === 'open') {
      appState.viewerDc.send(JSON.stringify(payload));
      return;
    }
    if (appState.viewerSessionId) {
      sendViewerWs({
        type: payload.relayType || 'relay-input',
        sessionId: appState.viewerSessionId,
        payload
      });
    }
  }

  function resetViewerSession(errorMsg) {
    clearTimeout(appState.viewerRelayTimer);
    clearTimeout(appState.viewerIceRestartTimer);
    clearInterval(appState.viewerFpsInterval);
    clearInterval(appState.viewerPingTimer);
    if (appState.viewerPc) {
      try { appState.viewerPc.close(); } catch {}
      appState.viewerPc = null;
    }
    appState.viewerDc = null;
    if (appState.viewerWs) {
      const staleViewer = appState.viewerWs;
      appState.viewerWs = null;
      staleViewer.onopen = staleViewer.onclose = staleViewer.onerror = staleViewer.onmessage = null;
      try { staleViewer.close(); } catch {}
    }
    appState.viewerSessionId = null;
    appState.viewerUsingRelay = false;
    appState.viewerRttMs = null;
    appState.viewerPrevBytes = 0;
    appState.viewerPrevBytesTs = 0;
    syncSleepBlocker();

    $('viewer-video').srcObject = null;
    $('viewer-video').classList.remove('hidden');
    $('viewer-canvas').classList.add('hidden');
    $('session-view').classList.add('hidden');
    $('dashboard-view').classList.remove('hidden');
    $('btn-viewer-connect').disabled = false;
    if (errorMsg) {
      $('viewer-error').textContent = errorMsg;
      $('viewer-error').classList.remove('hidden');
    }
  }

  function switchViewerToRelay() {
    if (appState.viewerUsingRelay || !appState.viewerSessionId) return;
    appState.viewerUsingRelay = true;
    $('viewer-video').classList.add('hidden');
    $('viewer-canvas').classList.remove('hidden');
    $('viewer-overlay').classList.add('hidden');
    $('viewer-transport-badge').textContent = 'WS Relay';
    sendViewerWs({
      type: 'relay-mode',
      sessionId: appState.viewerSessionId,
      mode: 'ws-relay',
      quality: $('viewer-quality-select').value
    });
  }

  function renderViewerRelayFrame(base64) {
    const canvas = $('viewer-canvas');
    const ctx = canvas.getContext('2d');
    const img = new Image();
    img.onload = () => {
      if (canvas.width !== img.width || canvas.height !== img.height) {
        canvas.width = img.width;
        canvas.height = img.height;
      }
      ctx.drawImage(img, 0, 0);
      appState.viewerFpsCounter += 1;
      $('viewer-overlay').classList.add('hidden');
    };
    img.src = `data:image/jpeg;base64,${base64}`;
  }

  function populateViewerDisplays(displays, activeId) {
    const sel = $('viewer-display-select');
    sel.innerHTML = '';
    for (const d of displays) {
      const opt = document.createElement('option');
      opt.value = d.id;
      opt.textContent = d.name || `Display ${sel.length + 1}`;
      if (d.id === activeId) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  async function attemptIceRestart() {
    if (!appState.viewerPc || appState.viewerUsingRelay || !appState.viewerSessionId) return;
    try {
      const offer = await appState.viewerPc.createOffer({ iceRestart: true });
      await appState.viewerPc.setLocalDescription(offer);
      sendViewerWs({ type: 'webrtc-offer', sessionId: appState.viewerSessionId, sdp: offer });
    } catch {
      switchViewerToRelay();
    }
  }

  async function startViewerWebRTC() {
    if ($('chk-force-relay').checked) {
      switchViewerToRelay();
      return;
    }
    const pc = new RTCPeerConnection({ iceServers: appState.viewerIceServers });
    appState.viewerPc = pc;

    const dc = pc.createDataChannel('omnidesk-control', { ordered: true });
    appState.viewerDc = dc;
    dc.onopen = () => {
      $('viewer-transport-badge').textContent = 'WebRTC P2P';
      sendViewerControl({ kind: 'quality', quality: $('viewer-quality-select').value, relayType: 'relay-control' });
    };
    dc.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        if (data.kind === 'clipboard') $('viewer-clip-text').value = data.text || '';
        if (data.kind === 'chat') appendViewerChat(data.text, false);
        if (data.kind === 'displays') populateViewerDisplays(data.displays || [], data.activeId);
      } catch {}
    };

    pc.addTransceiver('video', { direction: 'recvonly' });
    pc.ontrack = (e) => {
      const video = $('viewer-video');
      if (e.streams && e.streams[0]) video.srcObject = e.streams[0];
      else {
        const stream = video.srcObject || new MediaStream();
        stream.addTrack(e.track);
        video.srcObject = stream;
      }
      $('viewer-overlay').classList.add('hidden');
      $('viewer-transport-badge').textContent = 'WebRTC P2P';
      clearTimeout(appState.viewerRelayTimer);
    };

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        sendViewerWs({ type: 'ice-candidate', sessionId: appState.viewerSessionId, candidate: e.candidate });
      }
    };

    pc.oniceconnectionstatechange = () => {
      const st = pc.iceConnectionState;
      if (st === 'connected' || st === 'completed') {
        clearTimeout(appState.viewerIceRestartTimer);
      } else if (st === 'disconnected') {
        clearTimeout(appState.viewerIceRestartTimer);
        appState.viewerIceRestartTimer = setTimeout(() => {
          if (pc.iceConnectionState === 'disconnected') attemptIceRestart();
        }, 3000);
      } else if (st === 'failed') {
        switchViewerToRelay();
      }
    };

    appState.viewerRelayTimer = setTimeout(() => {
      if (!$('viewer-video').srcObject) switchViewerToRelay();
    }, 8500);

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    sendViewerWs({ type: 'webrtc-offer', sessionId: appState.viewerSessionId, sdp: offer });
  }

  $('viewer-connect-form').addEventListener('submit', (e) => {
    e.preventDefault();
    $('viewer-error').classList.add('hidden');

    const targetId = $('partner-id').value.replace(/\D/g, '');
    const pin = $('partner-pin').value.trim();
    if (targetId.length !== 9) {
      $('viewer-error').textContent = 'Partner ID must be 9 digits.';
      $('viewer-error').classList.remove('hidden');
      return;
    }
    if (!pin) {
      $('viewer-error').textContent = 'Enter the PIN or Unattended Password.';
      $('viewer-error').classList.remove('hidden');
      return;
    }

    appState.viewerPin = pin;
    $('btn-viewer-connect').disabled = true;

    const ws = new WebSocket(getWsUrl(appState.config.serverUrl));
    appState.viewerWs = ws;

    ws.onopen = () => {
      if (appState.viewerWs !== ws) return;
      $('dashboard-view').classList.add('hidden');
      $('session-view').classList.remove('hidden');
      $('viewer-overlay').classList.remove('hidden');
      $('viewer-overlay-text').textContent = 'Contacting remote PC…';

      ws.send(JSON.stringify({
        type: 'connect-request',
        targetId,
        viewerInfo: {
          name: appState.appInfo.hostname,
          platform: appState.appInfo.platform
        }
      }));

      appState.viewerPingTimer = setInterval(() => {
        appState.viewerLastPingAt = performance.now();
        sendViewerWs({ type: 'ping' });
      }, 4000);
    };

    ws.onerror = () => {
      if (appState.viewerWs !== ws) return;
      resetViewerSession('Could not reach signaling server.');
    };
    ws.onclose = () => {
      if (appState.viewerWs !== ws) return;
      if (!$('session-view').classList.contains('hidden')) {
        resetViewerSession('Connection closed.');
      }
    };

    ws.onmessage = async (ev) => {
      if (appState.viewerWs !== ws) return;
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }

      switch (msg.type) {
        case 'pong':
          if (appState.viewerLastPingAt) {
            appState.viewerRttMs = Math.round(performance.now() - appState.viewerLastPingAt);
          }
          break;

        case 'error':
          resetViewerSession(msg.message || 'Connection failed.');
          break;

        case 'session-pending':
          appState.viewerSessionId = msg.sessionId;
          appState.viewerIceServers = msg.iceServers || [];
          appState.viewerHostInfo = msg.hostInfo || {};
          syncSleepBlocker();
          $('viewer-remote-title').textContent = `${appState.viewerHostInfo.name || 'Remote PC'} (${appState.viewerHostInfo.platform || ''})`;
          break;

        case 'host-challenge': {
          $('viewer-overlay-text').textContent = msg.requiresApproval ? 'Waiting for friend to allow access…' : 'Authenticating…';
          const pinProof = await window.omnidesk.sha256(`${msg.nonce}:${appState.viewerPin}`);
          let unattendedProof = '';
          if (msg.unattendedSalt) {
            const salted = await window.omnidesk.sha256(`${msg.unattendedSalt}:${appState.viewerPin}`);
            unattendedProof = await window.omnidesk.sha256(`${msg.nonce}:${salted}`);
          }
          sendViewerWs({ type: 'auth-response', sessionId: appState.viewerSessionId, pinProof, unattendedProof });
          break;
        }

        case 'auth-result':
          if (!msg.ok) {
            resetViewerSession(msg.reason || 'Authentication failed.');
            return;
          }
          await saveRecentDevice(targetId, appState.viewerHostInfo);
          $('viewer-overlay-text').textContent = 'Starting video stream…';
          startViewerFpsHud();
          await startViewerWebRTC();
          break;

        case 'webrtc-answer':
          if (appState.viewerPc && msg.sdp) {
            await appState.viewerPc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          }
          break;

        case 'ice-candidate':
          if (appState.viewerPc && msg.candidate) {
            try { await appState.viewerPc.addIceCandidate(new RTCIceCandidate(msg.candidate)); } catch {}
          }
          break;

        case 'host-meta':
          if (msg.displays) populateViewerDisplays(msg.displays, msg.activeId);
          break;

        case 'relay-frame':
          renderViewerRelayFrame(msg.data);
          break;

        case 'relay-clipboard':
          $('viewer-clip-text').value = msg.text || '';
          break;

        case 'relay-chat':
          appendViewerChat(msg.text, false);
          break;

        case 'session-ended':
          resetViewerSession(`Session ended: ${msg.reason || 'Disconnected'}`);
          break;
      }
    };
  });

  function startViewerFpsHud() {
    clearInterval(appState.viewerFpsInterval);
    appState.viewerFpsCounter = 0;
    appState.viewerPrevBytes = 0;
    appState.viewerPrevBytesTs = performance.now();

    appState.viewerFpsInterval = setInterval(async () => {
      const rttTxt = appState.viewerRttMs !== null ? `${appState.viewerRttMs}ms` : '…';
      if (!appState.viewerUsingRelay && appState.viewerPc) {
        try {
          const stats = await appState.viewerPc.getStats();
          let fps = 0;
          let width = 0;
          let height = 0;
          let bytes = 0;
          stats.forEach((r) => {
            if (r.type === 'inbound-rtp' && r.kind === 'video') {
              fps = Math.round(r.framesPerSecond || 0);
              width = r.frameWidth || 0;
              height = r.frameHeight || 0;
              bytes = r.bytesReceived || 0;
            }
          });
          const now = performance.now();
          const dt = Math.max(0.1, (now - appState.viewerPrevBytesTs) / 1000);
          const mbps = appState.viewerPrevBytes > 0 ? (((bytes - appState.viewerPrevBytes) * 8) / dt / 1_000_000).toFixed(1) : '0.0';
          appState.viewerPrevBytes = bytes;
          appState.viewerPrevBytesTs = now;
          const resTxt = width && height ? `${width}×${height}` : '';
          $('viewer-stats-hud').textContent = `${fps} FPS · ${mbps} Mbps · ${rttTxt} ${resTxt}`.trim();
          return;
        } catch {}
      }
      $('viewer-stats-hud').textContent = `${appState.viewerFpsCounter} FPS · ${rttTxt}`;
      appState.viewerFpsCounter = 0;
    }, 1000);
  }

  function getViewerSurface() {
    return appState.viewerUsingRelay ? $('viewer-canvas') : $('viewer-video');
  }

  function getNormCoords(e) {
    const rect = getViewerSurface().getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height))
    };
  }

  [$('viewer-video'), $('viewer-canvas')].forEach((el) => {
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('mousemove', (e) => {
      const now = performance.now();
      if (now - appState.lastMoveAt < 12) return;
      appState.lastMoveAt = now;
      const pos = getNormCoords(e);
      if (pos) sendViewerControl({ kind: 'mouse-move', x: pos.x, y: pos.y });
    });
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      $('viewer-stage-wrap').focus();
      const pos = getNormCoords(e);
      if (pos) sendViewerControl({ kind: 'mouse-down', button: e.button, x: pos.x, y: pos.y });
    });
    el.addEventListener('mouseup', (e) => {
      e.preventDefault();
      const pos = getNormCoords(e);
      if (pos) sendViewerControl({ kind: 'mouse-up', button: e.button, x: pos.x, y: pos.y });
    });
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      sendViewerControl({ kind: 'mouse-wheel', deltaX: e.deltaX, deltaY: e.deltaY });
    }, { passive: false });
  });

  function isInputField(e) {
    const tag = e.target?.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  window.addEventListener('blur', () => {
    if (!$('session-view').classList.contains('hidden')) {
      sendViewerControl({ kind: 'release-all' });
    }
  });

  window.addEventListener('keydown', (e) => {
    if ($('session-view').classList.contains('hidden') || isInputField(e)) return;
    if (e.code === 'F11') return;
    e.preventDefault();
    sendViewerControl({
      kind: 'key-down',
      code: e.code,
      key: e.key,
      mapCtrlToCmd: $('viewer-map-cmd').checked
    });
  });

  window.addEventListener('keyup', (e) => {
    if ($('session-view').classList.contains('hidden') || isInputField(e)) return;
    e.preventDefault();
    sendViewerControl({
      kind: 'key-up',
      code: e.code,
      key: e.key,
      mapCtrlToCmd: $('viewer-map-cmd').checked
    });
  });

  // ==================== UI WIRING & HELPERS ====================

  async function saveRecentDevice(id, info) {
    const list = (appState.config.recents || []).filter((r) => r.id !== id);
    list.unshift({ id, name: info?.name || 'Remote PC', platform: info?.platform || 'unknown', at: Date.now() });
    appState.config.recents = list.slice(0, 8);
    await window.omnidesk.saveConfig({ recents: appState.config.recents });
    renderRecents();
  }

  function renderRecents() {
    const container = $('desktop-recents');
    const recents = appState.config?.recents || [];
    if (!recents.length) {
      container.innerHTML = '<p class="muted small">No recent connections yet.</p>';
      return;
    }
    container.innerHTML = '';
    for (const r of recents) {
      const div = document.createElement('div');
      div.className = 'recent-item';
      div.innerHTML = `<div><strong>${escapeHtml(r.name)}</strong><div class="muted small">${formatId(r.id)} · ${escapeHtml(r.platform)}</div></div><span class="btn btn-sm">Fill</span>`;
      div.addEventListener('click', () => {
        $('partner-id').value = formatId(r.id);
        $('partner-id').dispatchEvent(new Event('input'));
        $('partner-pin').focus();
      });
      container.appendChild(div);
    }
  }

  let probeTimer = null;
  $('partner-id').addEventListener('input', (e) => {
    e.target.value = formatId(e.target.value);
    const digits = e.target.value.replace(/\D/g, '');
    const probe = $('partner-probe');
    clearTimeout(probeTimer);
    if (digits.length < 9) {
      probe.textContent = '';
      probe.className = 'probe-text';
      return;
    }
    probe.textContent = 'Checking status…';
    probeTimer = setTimeout(async () => {
      try {
        const res = await fetch(`${getHttpUrl(appState.config.serverUrl)}/api/device/${digits}`);
        const data = await res.json();
        if (data.online) {
          probe.textContent = `Online: ${data.hostInfo.name} (${data.hostInfo.platform})`;
          probe.className = 'probe-text ok';
        } else {
          probe.textContent = 'Device is offline';
          probe.className = 'probe-text err';
        }
      } catch {
        probe.textContent = '';
      }
    }, 250);
  });

  $('btn-open-guide').addEventListener('click', () => $('modal-guide').classList.remove('hidden'));
  $('btn-close-guide').addEventListener('click', () => $('modal-guide').classList.add('hidden'));

  $('btn-save-server').addEventListener('click', async () => {
    const val = $('server-url-input').value.trim();
    if (!val) return;
    await window.omnidesk.saveConfig({ serverUrl: val });
    appState.config.serverUrl = val.replace(/\/+$/, '');
    connectHostSocket();
  });

  $('btn-copy-id').addEventListener('click', async () => {
    await window.omnidesk.writeClipboard(formatId(appState.config.deviceId));
    $('btn-copy-id').textContent = 'Copied!';
    setTimeout(() => ($('btn-copy-id').textContent = 'Copy ID'), 1400);
  });

  $('btn-copy-invite').addEventListener('click', async () => {
    const msg = `OmniDesk Remote Control\nServer: ${appState.config.serverUrl}\nDevice ID: ${formatId(appState.config.deviceId)}\nPIN: ${appState.pin}`;
    await window.omnidesk.writeClipboard(msg);
    $('btn-copy-invite').textContent = 'Copied!';
    setTimeout(() => ($('btn-copy-invite').textContent = 'Copy Invite'), 1400);
  });

  $('btn-refresh-pin').addEventListener('click', () => {
    appState.pin = randomPin();
    $('my-pin').textContent = appState.pin;
  });

  $('chk-require-approval').addEventListener('change', async (e) => {
    appState.config.requireApproval = e.target.checked;
    await window.omnidesk.saveConfig({ requireApproval: e.target.checked });
  });

  $('host-display-select').addEventListener('change', async (e) => {
    appState.activeDisplayId = e.target.value;
    await window.omnidesk.setActiveDisplay(e.target.value);
  });

  $('btn-host-stop').addEventListener('click', () => {
    for (const sessionId of Array.from(appState.hostSessions.keys())) {
      sendHostWs({ type: 'end-session', sessionId, reason: 'HOST_STOPPED' });
      cleanupHostSession(sessionId);
    }
  });

  $('btn-host-downloads').addEventListener('click', () => window.omnidesk.openDownloadsFolder());
  $('btn-host-chat').addEventListener('click', () => $('host-drawer-chat').classList.toggle('hidden'));

  // Unattended Modal
  $('btn-set-unattended').addEventListener('click', () => {
    $('unattended-input').value = '';
    $('modal-unattended').classList.remove('hidden');
  });
  $('btn-cancel-unattended').addEventListener('click', () => $('modal-unattended').classList.add('hidden'));
  $('btn-save-unattended').addEventListener('click', async () => {
    const pw = $('unattended-input').value;
    const res = await window.omnidesk.setUnattendedPassword(pw);
    if (!res.ok) return alert(res.error);
    appState.config.hasUnattendedPassword = true;
    appState.config.unattendedSalt = res.unattendedSalt;
    $('unattended-status').textContent = 'Enabled (password set)';
    $('modal-unattended').classList.add('hidden');
  });
  $('btn-clear-unattended').addEventListener('click', async () => {
    await window.omnidesk.clearUnattendedPassword();
    appState.config.hasUnattendedPassword = false;
    appState.config.unattendedSalt = null;
    $('unattended-status').textContent = 'Not configured';
    $('modal-unattended').classList.add('hidden');
  });

  // Viewer Toolbar & Drawers
  $('viewer-btn-disconnect').addEventListener('click', () => {
    sendViewerControl({ kind: 'release-all' });
    if (appState.viewerSessionId) sendViewerWs({ type: 'end-session', sessionId: appState.viewerSessionId });
    resetViewerSession();
  });

  $('viewer-btn-fit').addEventListener('click', () => {
    const isNative = $('viewer-stage-wrap').classList.toggle('native-zoom');
    $('viewer-btn-fit').textContent = isNative ? '1:1' : 'Fit';
  });

  $('viewer-btn-fullscreen').addEventListener('click', () => {
    if (!document.fullscreenElement) $('session-view').requestFullscreen?.();
    else document.exitFullscreen?.();
  });

  $('viewer-display-select').addEventListener('change', (e) => {
    sendViewerControl({ kind: 'switch-display', displayId: e.target.value, relayType: 'relay-control' });
  });

  $('viewer-quality-select').addEventListener('change', (e) => {
    sendViewerControl({ kind: 'quality', quality: e.target.value, relayType: 'relay-control' });
  });

  $('viewer-btn-shortcuts').addEventListener('click', (e) => {
    e.stopPropagation();
    $('viewer-shortcut-menu').classList.toggle('hidden');
  });
  document.addEventListener('click', () => $('viewer-shortcut-menu').classList.add('hidden'));
  $('viewer-shortcut-menu').querySelectorAll('button[data-keys]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sendViewerControl({ kind: 'key-combo', keys: btn.dataset.keys.split('+') });
    });
  });

  function toggleViewerDrawer(id) {
    ['viewer-drawer-clipboard', 'viewer-drawer-files', 'viewer-drawer-chat'].forEach((d) => {
      if (d === id) $(d).classList.toggle('hidden');
      else $(d).classList.add('hidden');
    });
    if (id === 'viewer-drawer-chat') {
      appState.viewerUnreadChat = 0;
      $('viewer-chat-badge').classList.add('hidden');
    }
  }

  $('viewer-btn-clipboard').addEventListener('click', () => toggleViewerDrawer('viewer-drawer-clipboard'));
  $('viewer-btn-files').addEventListener('click', () => toggleViewerDrawer('viewer-drawer-files'));
  $('viewer-btn-chat').addEventListener('click', () => toggleViewerDrawer('viewer-drawer-chat'));
  document.querySelectorAll('[data-close]').forEach((b) => {
    b.addEventListener('click', () => $(b.dataset.close).classList.add('hidden'));
  });

  $('viewer-btn-push-clip').addEventListener('click', () => {
    sendViewerControl({ kind: 'clipboard-set', text: $('viewer-clip-text').value, relayType: 'relay-clipboard' });
  });
  $('viewer-btn-pull-clip').addEventListener('click', () => {
    sendViewerControl({ kind: 'clipboard-get', relayType: 'relay-clipboard' });
  });
  $('viewer-btn-type-text').addEventListener('click', () => {
    const text = $('viewer-clip-text').value;
    if (text) sendViewerControl({ kind: 'type-text', text });
  });

  async function sendViewerFile(file) {
    const transferId = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const row = document.createElement('div');
    row.className = 'transfer-item';
    row.textContent = `Sending ${file.name} (0%)…`;
    $('viewer-file-transfers').prepend(row);

    const chunkSize = 32 * 1024;
    const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));
    const buf = await file.arrayBuffer();

    for (let i = 0; i < totalChunks; i++) {
      const slice = new Uint8Array(buf.slice(i * chunkSize, (i + 1) * chunkSize));
      let binary = '';
      for (let j = 0; j < slice.length; j++) binary += String.fromCharCode(slice[j]);
      sendViewerControl({
        kind: 'file-chunk',
        relayType: 'relay-file',
        transferId,
        name: file.name,
        size: file.size,
        index: i,
        total: totalChunks,
        data: btoa(binary)
      });
      const pct = Math.round(((i + 1) / totalChunks) * 100);
      row.textContent = pct === 100 ? `Sent ${file.name} ✓` : `Sending ${file.name} (${pct}%)…`;
      await new Promise((r) => setTimeout(r, 4));
    }
  }

  $('viewer-file-input').addEventListener('change', (e) => {
    for (const f of e.target.files) sendViewerFile(f);
    e.target.value = '';
  });
  const vDrop = $('viewer-dropzone');
  vDrop.addEventListener('dragover', (e) => { e.preventDefault(); });
  vDrop.addEventListener('drop', (e) => {
    e.preventDefault();
    for (const f of e.dataTransfer.files) sendViewerFile(f);
  });

  function appendViewerChat(text, isMe) {
    const div = document.createElement('div');
    div.className = `chat-msg ${isMe ? 'me' : ''}`;
    div.textContent = text;
    $('viewer-chat-messages').appendChild(div);
    $('viewer-chat-messages').scrollTop = $('viewer-chat-messages').scrollHeight;
    if (!isMe && $('viewer-drawer-chat').classList.contains('hidden')) {
      appState.viewerUnreadChat += 1;
      $('viewer-chat-badge').textContent = appState.viewerUnreadChat;
      $('viewer-chat-badge').classList.remove('hidden');
    }
  }

  $('viewer-chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('viewer-chat-input').value.trim();
    if (!text) return;
    $('viewer-chat-input').value = '';
    appendViewerChat(text, true);
    sendViewerControl({ kind: 'chat', text, relayType: 'relay-chat' });
  });

  async function refreshMacPerms() {
    const perms = await window.omnidesk.getMacPermissions();
    if (!perms.isMac) return;
    $('mac-perm-banner').classList.remove('hidden');
    const sc = $('mac-screen-status');
    const ax = $('mac-ax-status');
    const screenOk = perms.screen === 'granted';
    sc.textContent = screenOk ? 'Granted ✓' : `Action needed (${perms.screen})`;
    sc.classList.toggle('ok', screenOk);
    ax.textContent = perms.accessibility ? 'Granted ✓' : 'Action needed';
    ax.classList.toggle('ok', perms.accessibility);
  }

  $('btn-recheck-mac').addEventListener('click', refreshMacPerms);
  $('btn-open-mac-screen').addEventListener('click', () => window.omnidesk.openMacSettings('screen'));
  $('btn-open-mac-ax').addEventListener('click', () => window.omnidesk.openMacSettings('accessibility'));

  async function boot() {
    appState.appInfo = await window.omnidesk.getAppInfo();
    appState.config = await window.omnidesk.getConfig();

    const pName = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[appState.appInfo.platform] || appState.appInfo.platform;
    $('os-badge').textContent = `${pName} · ${appState.appInfo.arch}`;
    $('input-status-line').textContent = `Host: ${appState.appInfo.hostname} · Native input: ${appState.appInfo.inputStatus.backend}`;
    $('server-url-input').value = appState.config.serverUrl;
    $('my-device-id').textContent = formatId(appState.config.deviceId);
    $('my-pin').textContent = appState.pin;
    $('chk-require-approval').checked = appState.config.requireApproval;
    $('unattended-status').textContent = appState.config.hasUnattendedPassword ? 'Enabled (password set)' : 'Not configured';

    renderRecents();
    await refreshDisplays();
    await refreshMacPerms();
    connectHostSocket();
  }

  boot();
})();
