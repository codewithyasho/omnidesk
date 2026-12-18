# OmniDesk — Step-by-Step User Guide (For Everyone)

Welcome to **OmniDesk** — a free, fast, private remote-control app that works across **Windows, macOS, Linux/Ubuntu, and any Web Browser** (no paid license, no time limits, no account signup required).

---

## How OmniDesk Works (In 30 Seconds)

There are two sides in a remote session:
1. **The Computer Being Helped ("Host")** — runs the **OmniDesk Desktop App** and shares its 9-digit **Device ID** + **PIN**.
2. **The Helper ("Controller")** — uses either the **OmniDesk Desktop App** *or* **any Web Browser** (Chrome, Edge, Safari, Firefox) to view and control the Host's screen, mouse, and keyboard.

To find each other over the internet, both sides point to the same **OmniDesk Server URL** (you can run it for free right from your own PC in 1 click, or host it free on Render/Docker).

---

## Part 1: Starting OmniDesk on Your Windows PC (2 Double-Clicks)

On your Windows Desktop, you now have two icons:

### 1. Double-click **`OmniDesk Server & Tunnel`**
- This starts the OmniDesk server on your PC.
- If you have `cloudflared` installed (free, no account needed — install once via `winget install Cloudflare.cloudflared`), it automatically prints a public link that looks like:
  `https://random-words-here.trycloudflare.com`
- **Keep this window open** while you and your friend are connected.
- Send that `https://...trycloudflare.com` link to your friend!

### 2. Double-click **`OmniDesk`**
- This opens the **OmniDesk Desktop App** (also located in `desktop/dist/win-unpacked/OmniDesk.exe`, plus a single-file portable version `desktop/dist/OmniDesk 1.0.0.exe`).
- At the top-right **Server bar**, paste your `https://...trycloudflare.com` link and click **Connect**.
- Wait until the dot turns **green ("Connected")**.

---

## Part 2: Setting Up Your Friend's MacBook (First Time Only — ~2 Minutes)

Send your friend the project folder (or GitHub repo link) and your `https://...trycloudflare.com` link.

1. **Open Terminal on the MacBook** (press `Cmd + Space`, type `Terminal`, press `Enter`).
2. Run this single command inside the `remote_pc_control` folder:
   ```bash
   bash scripts/install-mac-friend.sh https://YOUR-LINK.trycloudflare.com
   ```
   *(If they don't have Node.js yet, the script installs it automatically via Homebrew or tells them the 1-click installer link from `nodejs.org`.)*
3. **Give macOS Permission to Share Screen & Control Mouse/Keyboard:**
   - Inside OmniDesk on the MacBook, a yellow box appears at the top: **macOS Setup Required for Remote Control**.
   - Click **Open Settings** next to **1. Screen Recording** → turn the switch **ON** for **OmniDesk** (or **Electron**).
   - Click **Open Settings** next to **2. Accessibility** → turn the switch **ON** for **OmniDesk** (or **Electron**).
   - Click **Re-check** inside OmniDesk — both badges will turn green (`Granted ✓`).
4. **Share the ID & PIN:**
   - Your friend clicks **Copy Invite** (or reads you their **9-digit Device ID** and **6-digit PIN**).

> **Tip for Reconnecting Later (Unattended Access):**  
> While controlling your friend's MacBook, click **Configure** next to **Unattended Access** on their OmniDesk window and set a permanent password. Next time, you can connect anytime without them needing to read a new PIN!

---

## Part 3: Connecting & Controlling (Windows ↔ MacBook ↔ Linux)

### Option A: From the OmniDesk Desktop App
1. Under **Control Another Computer**, type your friend's **9-digit Device ID** (for example `482-910-334`).
2. Enter their **6-digit PIN** (or Unattended Password).
3. Click **Connect & Control**.

### Option B: From Any Web Browser (No Install Needed for the Viewer!)
1. Open `https://YOUR-LINK.trycloudflare.com` in Chrome, Edge, or Safari.
2. Enter the **9-digit Device ID** and **PIN**.
3. Click **Connect & Control**.

---

## Part 4: Controlling a MacBook from Windows (Helpful Shortcuts!)

- **Automatic `Ctrl ↔ Cmd` Translation (ON by default):**  
  Leave the **`Ctrl↔Cmd`** checkbox checked in the top toolbar! When you press `Ctrl+C`, `Ctrl+V`, `Ctrl+A`, `Ctrl+W`, or `Ctrl+T` on your Windows keyboard, OmniDesk automatically sends `⌘+C`, `⌘+V`, `⌘+A`, `⌘+W`, `⌘+T` to the MacBook.
- **Shortcuts Menu (`Shortcuts ▾`):**  
  Click **Shortcuts ▾** in the toolbar for 1-click Mac and Windows system combos:
  - **Mac Spotlight (`⌘ + Space`)** — quickly open apps or Settings on the MacBook
  - **Mac App Switch (`⌘ + Tab`)**
  - **Mac Quit App (`⌘ + Q`)**
  - **Win Task Manager / Run Dialog / Alt+Tab**
- **Type Text (for tricky symbols or passwords):**  
  Open **Clipboard** → paste a password or command → click **Type Text**. OmniDesk types it character-by-character using Unicode so keyboard layout differences never scramble special symbols (`@`, `#`, `£`, `~`).
- **Send Files:**  
  Click **Files** in the toolbar and drag & drop any installer, script, or document. It saves straight into the remote computer's **`Downloads/OmniDesk`** folder.
- **Multi-Monitor & Quality:**  
  Use the **Display** dropdown to switch monitors, and the **Quality** dropdown (`High 60fps / Balanced / Low Bandwidth`) to match your internet speed.

---

## Part 5: Linux / Ubuntu Notes

- Run `npm run setup` then `npm run desktop` (or build `.AppImage` / `.deb` with `npm run build:linux`).
- **Important for Ubuntu 22.04 / 24.04:** Remote mouse/keyboard injection works best on **X11 (`Ubuntu on Xorg`)**. If your Ubuntu login uses Wayland and mouse clicks don't register, log out, click the gear icon on the login screen, select **Ubuntu on Xorg**, and log back in (or install `xdotool`).

---

## Part 6: Hosting the Server 24/7 for Free (Optional)

If you don't want to keep `OmniDesk Server & Tunnel` running on your PC:
1. Push this folder to a free GitHub repository.
2. Create a free Web Service on **Render** (`render.com`) pointing to the repo — `render.yaml` is already included!
3. Render gives you a permanent `https://your-app.onrender.com` URL that you and your friend can save in OmniDesk forever.

---

## Troubleshooting

| Problem | Quick Fix |
| :--- | :--- |
| **"Server Unreachable"** | Make sure `OmniDesk Server & Tunnel` is running and both computers use the exact same URL (`https://...` without a trailing slash issue). |
| **Can see MacBook screen, but mouse/clicks don't move** | On the MacBook, open **System Settings → Privacy & Security → Accessibility** and make sure **OmniDesk / Electron** is toggled **ON**. Restart OmniDesk once after enabling. |
| **Black screen on MacBook** | On the MacBook, enable **Screen Recording** under **Privacy & Security → Screen Recording** and restart OmniDesk. |
| **Stuck on "Connecting" behind strict Wi-Fi / mobile hotspot** | Check **Use WebSocket Relay** before connecting (or wait ~8 seconds — OmniDesk automatically switches from WebRTC P2P to WebSocket Relay). |
| **MacBook goes to sleep mid-setup** | OmniDesk automatically blocks display sleep while a session is active, so long setup sessions stay alive. |
