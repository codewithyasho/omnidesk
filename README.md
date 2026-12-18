# OmniDesk — Open-Source Cross-Platform Remote PC Control

[![CI Tests](https://github.com/codewithyasho/omnidesk/actions/workflows/ci.yml/badge.svg)](https://github.com/codewithyasho/omnidesk/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
![Platforms](https://img.shields.io/badge/Platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Web-brightgreen)

**OmniDesk** is a free, open-source, self-hostable remote desktop control solution (like AnyDesk / TeamViewer) built with **WebRTC P2P + WebSocket Relay fallback**, **Electron**, **Koffi native OS input**, and a **Browser Web Controller**.

Control **Windows ↔ macOS ↔ Linux/Ubuntu** over the internet or LAN — from the **OmniDesk Desktop App** or straight from **any modern web browser**.

> Looking for simple step-by-step instructions? Read the **[User Guide](./USER_GUIDE.md)**.

---

## Features

- **Cross-Platform Desktop App (Host + Controller):** Windows (`x64`/`arm64`), macOS (`Intel` + `Apple Silicon`), and Linux (`x64`/`arm64`).
- **Browser Web Controller:** Control any host machine from Chrome, Safari, Edge, or Firefox with zero viewer install.
- **Ultra-Low-Latency WebRTC + Automatic Relay Fallback:** Direct P2P video/data channels (`detail` content hint + up to 8 Mbps @ 60fps), automatic ICE restart on brief Wi-Fi drops, and seamless WebSocket relay fallback behind strict firewalls.
- **Zero-Compiler Native Input Engine (`koffi`):**
  - **Windows:** `user32.dll` (`SendInput` with virtual-desktop multi-monitor coordinates & Unicode typing)
  - **macOS:** `CoreGraphics` + `ApplicationServices` (`CGEvent*`, `AXIsProcessTrusted`, `CGEventKeyboardSetUnicodeString`)
  - **Linux:** `libX11` + `libXtst` (with `xdotool` fallback)
- **Cross-OS Smart Shortcuts:** Automatic **`Ctrl ↔ Cmd`** translation when controlling macOS from Windows/Linux (or vice versa), plus a 1-click OS shortcut menu (`⌘+Space`, `⌘+Tab`, `Ctrl+Alt+Del`, etc.).
- **Long-Session Reliability:** `powerSaveBlocker` prevents display sleep during sessions, stuck-key `releaseAll()` on window blur/disconnect, live FPS/Mbps/RTT stats HUD, and renderer crash recovery.
- **Built-In Tools:** 9-digit Device ID + PIN, optional **Unattended Access Password**, bidirectional clipboard sync + **Unicode Type Text**, drag-and-drop file transfer (`Downloads/OmniDesk`), multi-monitor switching, live chat, and a macOS Permissions Wizard.

---

## Quick Start

### 1. Install Dependencies
```bash
npm run setup
```

### 2. Start the Signaling Server + Public Tunnel (Free, No Account Needed)
- **Windows:**
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/start-tunnel.ps1
  ```
- **macOS / Linux:**
  ```bash
  bash scripts/start-tunnel.sh
  ```

### 3. Launch the Desktop App
```bash
npm run desktop
```
Or open the server URL in any browser to use the **Web Controller**.

---

## Building Native Installers

- **Windows** (`.exe` installer & portable): `npm run build:win`
- **macOS** (universal `.dmg` & `.zip`): `npm run build:mac`
- **Linux** (`.AppImage` & `.deb`): `npm run build:linux`
- **Automated Multi-OS Releases:** Tag a release (`git tag v1.0.0 && git push --tags`) to build installers for Windows, macOS, and Linux via [GitHub Actions](./.github/workflows/build.yml).

---

## Project Structure

```text
├── server/                 # Express + WebSocket signaling, relay & Web Controller UI
│   ├── server.js
│   └── public/             # Browser Web Controller app
├── desktop/                # Electron Desktop App (Windows, macOS, Linux)
│   ├── main.js
│   ├── preload.js
│   ├── input/              # Native FFI input engine (user32, CoreGraphics, X11)
│   └── renderer/           # Desktop dashboard & remote viewer UI
├── scripts/                # Cloudflare tunnel, setup & helper scripts
├── tests/                  # Automated unit & integration tests (node --test)
├── USER_GUIDE.md           # Beginner-friendly walkthrough
├── CONTRIBUTING.md
├── SECURITY.md
└── LICENSE
```

---

## Testing

```bash
npm test
```

## License

Released under the [MIT License](./LICENSE).
