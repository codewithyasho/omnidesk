const { execFile } = require('child_process');
const { WIN_VK, WIN_EXTENDED_CODES, MAC_KEYCODE, X11_KEYSYM, translateCodeForTargetOS } = require('./key-maps');

function clamp01(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

function mapNormalizedToDisplayBounds(normX, normY, bounds) {
  const x = Math.round(bounds.x + clamp01(normX) * Math.max(1, bounds.width - 1));
  const y = Math.round(bounds.y + clamp01(normY) * Math.max(1, bounds.height - 1));
  return { x, y };
}

class NativeInputEngine {
  constructor() {
    this.platform = process.platform;
    this.koffi = null;
    this.backend = null;
    this.macFlags = {
      shift: false,
      ctrl: false,
      alt: false,
      meta: false
    };
    this.heldKeys = new Map(); // code -> keyChar
    this.heldMouseButtons = new Set();
    this.initError = null;
    this._init();
  }

  _init() {
    try {
      this.koffi = require('koffi');
    } catch (err) {
      this.initError = `koffi unavailable: ${err.message}`;
      return;
    }

    try {
      if (this.platform === 'win32') {
        this._initWindows();
      } else if (this.platform === 'darwin') {
        this._initMac();
      } else if (this.platform === 'linux') {
        this._initLinux();
      }
    } catch (err) {
      this.initError = err.message;
    }
  }

  _initWindows() {
    const koffi = this.koffi;
    const user32 = koffi.load('user32.dll');

    const MOUSEINPUT = koffi.struct('MOUSEINPUT', {
      dx: 'long',
      dy: 'long',
      mouseData: 'uint32',
      dwFlags: 'uint32',
      time: 'uint32',
      dwExtraInfo: 'uintptr_t'
    });

    const KEYBDINPUT = koffi.struct('KEYBDINPUT', {
      wVk: 'uint16',
      wScan: 'uint16',
      dwFlags: 'uint32',
      time: 'uint32',
      dwExtraInfo: 'uintptr_t'
    });

    const HARDWAREINPUT = koffi.struct('HARDWAREINPUT', {
      uMsg: 'uint32',
      wParamL: 'uint16',
      wParamH: 'uint16'
    });

    const INPUT_UNION = koffi.union('INPUT_UNION', {
      mi: MOUSEINPUT,
      ki: KEYBDINPUT,
      hi: HARDWAREINPUT
    });

    const INPUT = koffi.struct('INPUT', {
      type: 'uint32',
      u: INPUT_UNION
    });

    const SendInput = user32.func('__stdcall', 'SendInput', 'uint32', ['uint32', koffi.pointer(INPUT), 'int']);
    const SetCursorPos = user32.func('__stdcall', 'SetCursorPos', 'bool', ['int', 'int']);
    const GetSystemMetrics = user32.func('__stdcall', 'GetSystemMetrics', 'int', ['int']);

    this.backend = {
      type: 'win32',
      inputSize: koffi.sizeof(INPUT),
      SendInput,
      SetCursorPos,
      GetSystemMetrics,
      INPUT_MOUSE: 0,
      INPUT_KEYBOARD: 1,
      MOUSEEVENTF_MOVE: 0x0001,
      MOUSEEVENTF_LEFTDOWN: 0x0002,
      MOUSEEVENTF_LEFTUP: 0x0004,
      MOUSEEVENTF_RIGHTDOWN: 0x0008,
      MOUSEEVENTF_RIGHTUP: 0x0010,
      MOUSEEVENTF_MIDDLEDOWN: 0x0020,
      MOUSEEVENTF_MIDDLEUP: 0x0040,
      MOUSEEVENTF_WHEEL: 0x0800,
      MOUSEEVENTF_HWHEEL: 0x01000,
      MOUSEEVENTF_ABSOLUTE: 0x8000,
      MOUSEEVENTF_VIRTUALDESK: 0x4000,
      KEYEVENTF_EXTENDEDKEY: 0x0001,
      KEYEVENTF_KEYUP: 0x0002,
      KEYEVENTF_UNICODE: 0x0004
    };
  }

  _initMac() {
    const koffi = this.koffi;
    const cg = koffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics');
    const appServices = koffi.load('/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices');

    const CGPoint = koffi.struct('CGPoint', {
      x: 'double',
      y: 'double'
    });

    this.backend = {
      type: 'darwin',
      CGPoint,
      CGEventCreateMouseEvent: cg.func('CGEventCreateMouseEvent', 'void *', ['void *', 'uint32', CGPoint, 'uint32']),
      CGEventCreateKeyboardEvent: cg.func('CGEventCreateKeyboardEvent', 'void *', ['void *', 'uint16', 'bool']),
      CGEventCreateScrollWheelEvent: cg.func('CGEventCreateScrollWheelEvent', 'void *', ['void *', 'uint32', 'uint32', 'int32', 'int32']),
      CGEventKeyboardSetUnicodeString: cg.func('CGEventKeyboardSetUnicodeString', 'void', ['void *', 'ulong', 'uint16 *']),
      CGEventSetFlags: cg.func('CGEventSetFlags', 'void', ['void *', 'uint64']),
      CGEventPost: cg.func('CGEventPost', 'void', ['uint32', 'void *']),
      CFRelease: cg.func('CFRelease', 'void', ['void *']),
      AXIsProcessTrusted: appServices.func('AXIsProcessTrusted', 'bool', [])
    };
  }

  _initLinux() {
    const koffi = this.koffi;
    try {
      const x11 = koffi.load('libX11.so.6');
      const xtst = koffi.load('libXtst.so.6');
      const XOpenDisplay = x11.func('XOpenDisplay', 'void *', ['string']);
      const display = XOpenDisplay(null);
      if (!display) {
        this.backend = { type: 'linux-cli' };
        return;
      }
      this.backend = {
        type: 'linux-x11',
        display,
        XStringToKeysym: x11.func('XStringToKeysym', 'ulong', ['string']),
        XKeysymToKeycode: x11.func('XKeysymToKeycode', 'uint8', ['void *', 'ulong']),
        XTestFakeMotionEvent: xtst.func('XTestFakeMotionEvent', 'int', ['void *', 'int', 'int', 'int', 'ulong']),
        XTestFakeButtonEvent: xtst.func('XTestFakeButtonEvent', 'int', ['void *', 'uint', 'bool', 'ulong']),
        XTestFakeKeyEvent: xtst.func('XTestFakeKeyEvent', 'int', ['void *', 'uint', 'bool', 'ulong']),
        XFlush: x11.func('XFlush', 'int', ['void *'])
      };
    } catch {
      this.backend = { type: 'linux-cli' };
    }
  }

  isAccessibilityGranted() {
    if (this.platform === 'darwin' && this.backend?.AXIsProcessTrusted) {
      try {
        return Boolean(this.backend.AXIsProcessTrusted());
      } catch {
        return false;
      }
    }
    return true;
  }

  getStatus() {
    return {
      platform: this.platform,
      backend: this.backend?.type || 'none',
      accessibilityGranted: this.isAccessibilityGranted(),
      error: this.initError
    };
  }

  releaseAll(displayBounds) {
    try {
      for (const [code, keyChar] of Array.from(this.heldKeys.entries())) {
        this._keyEvent(code, keyChar, false);
      }
      this.heldKeys.clear();
      this.macFlags = { shift: false, ctrl: false, alt: false, meta: false };

      const bounds = displayBounds || { x: 0, y: 0, width: 1920, height: 1080 };
      for (const btn of Array.from(this.heldMouseButtons)) {
        this._mouseButton(btn, false, bounds.x, bounds.y);
      }
      this.heldMouseButtons.clear();
    } catch {
      // Defensive: never throw during cleanup
    }
  }

  typeText(text) {
    if (!text || !this.backend) return;
    const str = String(text).slice(0, 4096);
    try {
      if (this.backend.type === 'win32') {
        const inputs = [];
        for (let i = 0; i < str.length; i++) {
          const codeUnit = str.charCodeAt(i);
          inputs.push({
            type: this.backend.INPUT_KEYBOARD,
            u: { ki: { wVk: 0, wScan: codeUnit, dwFlags: this.backend.KEYEVENTF_UNICODE, time: 0, dwExtraInfo: 0 } }
          });
          inputs.push({
            type: this.backend.INPUT_KEYBOARD,
            u: { ki: { wVk: 0, wScan: codeUnit, dwFlags: this.backend.KEYEVENTF_UNICODE | this.backend.KEYEVENTF_KEYUP, time: 0, dwExtraInfo: 0 } }
          });
        }
        if (inputs.length) {
          this.backend.SendInput(inputs.length, inputs, this.backend.inputSize);
        }
        return;
      }

      if (this.backend.type === 'darwin') {
        for (let i = 0; i < str.length; i++) {
          const unit = [str.charCodeAt(i)];
          const down = this.backend.CGEventCreateKeyboardEvent(null, 0, true);
          if (down) {
            this.backend.CGEventKeyboardSetUnicodeString(down, 1, unit);
            this.backend.CGEventPost(0, down);
            this.backend.CFRelease(down);
          }
          const up = this.backend.CGEventCreateKeyboardEvent(null, 0, false);
          if (up) {
            this.backend.CGEventKeyboardSetUnicodeString(up, 1, unit);
            this.backend.CGEventPost(0, up);
            this.backend.CFRelease(up);
          }
        }
        return;
      }

      if (this.backend.type === 'linux-cli' || this.backend.type === 'linux-x11') {
        execFile('xdotool', ['type', '--clearmodifiers', '--delay', '4', '--', str], () => {});
      }
    } catch {
      // ignore transient input error
    }
  }

  handleEvent(ev, displayBounds) {
    if (!ev || typeof ev !== 'object' || !this.backend) return;
    const bounds = displayBounds || { x: 0, y: 0, width: 1920, height: 1080 };

    try {
      switch (ev.kind) {
        case 'mouse-move': {
          const pt = mapNormalizedToDisplayBounds(ev.x, ev.y, bounds);
          this._moveMouse(pt.x, pt.y);
          break;
        }
        case 'mouse-down':
        case 'mouse-up': {
          const isDown = ev.kind === 'mouse-down';
          const btn = Number(ev.button || 0);
          const pt = mapNormalizedToDisplayBounds(ev.x, ev.y, bounds);
          this._moveMouse(pt.x, pt.y);
          if (isDown) this.heldMouseButtons.add(btn);
          else this.heldMouseButtons.delete(btn);
          this._mouseButton(btn, isDown, pt.x, pt.y);
          break;
        }
        case 'mouse-wheel': {
          this._mouseWheel(ev.deltaX || 0, ev.deltaY || 0);
          break;
        }
        case 'key-down':
        case 'key-up': {
          const isDown = ev.kind === 'key-down';
          const code = translateCodeForTargetOS(ev.code, this.platform, ev.mapCtrlToCmd !== false);
          if (isDown) this.heldKeys.set(code, ev.key || '');
          else this.heldKeys.delete(code);
          this._keyEvent(code, ev.key, isDown);
          break;
        }
        case 'key-combo': {
          const keys = Array.isArray(ev.keys) ? ev.keys : [];
          for (const k of keys) this._keyEvent(k, '', true);
          for (let i = keys.length - 1; i >= 0; i--) this._keyEvent(keys[i], '', false);
          break;
        }
        case 'type-text': {
          this.typeText(ev.text);
          break;
        }
        case 'release-all': {
          this.releaseAll(bounds);
          break;
        }
      }
    } catch {
      // Never crash host process on single malformed input event
    }
  }

  _moveMouse(x, y) {
    if (this.backend.type === 'win32') {
      const vx = this.backend.GetSystemMetrics(76); // SM_XVIRTUALSCREEN
      const vy = this.backend.GetSystemMetrics(77); // SM_YVIRTUALSCREEN
      const vw = Math.max(1, this.backend.GetSystemMetrics(78)); // SM_CXVIRTUALSCREEN
      const vh = Math.max(1, this.backend.GetSystemMetrics(79)); // SM_CYVIRTUALSCREEN
      const absX = Math.round(((x - vx) * 65535) / Math.max(1, vw - 1));
      const absY = Math.round(((y - vy) * 65535) / Math.max(1, vh - 1));
      const input = [{
        type: this.backend.INPUT_MOUSE,
        u: {
          mi: {
            dx: absX,
            dy: absY,
            mouseData: 0,
            dwFlags: this.backend.MOUSEEVENTF_MOVE | this.backend.MOUSEEVENTF_ABSOLUTE | this.backend.MOUSEEVENTF_VIRTUALDESK,
            time: 0,
            dwExtraInfo: 0
          }
        }
      }];
      this.backend.SendInput(1, input, this.backend.inputSize);
      return;
    }

    if (this.backend.type === 'darwin') {
      const ev = this.backend.CGEventCreateMouseEvent(null, 5 /* kCGEventMouseMoved */, { x, y }, 0);
      if (ev) {
        this.backend.CGEventPost(0, ev);
        this.backend.CFRelease(ev);
      }
      return;
    }

    if (this.backend.type === 'linux-x11') {
      this.backend.XTestFakeMotionEvent(this.backend.display, -1, x, y, 0);
      this.backend.XFlush(this.backend.display);
      return;
    }

    if (this.backend.type === 'linux-cli') {
      execFile('xdotool', ['mousemove', String(x), String(y)], () => {});
    }
  }

  _mouseButton(button, isDown, x, y) {
    if (this.backend.type === 'win32') {
      let flag = isDown ? this.backend.MOUSEEVENTF_LEFTDOWN : this.backend.MOUSEEVENTF_LEFTUP;
      if (button === 1) flag = isDown ? this.backend.MOUSEEVENTF_MIDDLEDOWN : this.backend.MOUSEEVENTF_MIDDLEUP;
      if (button === 2) flag = isDown ? this.backend.MOUSEEVENTF_RIGHTDOWN : this.backend.MOUSEEVENTF_RIGHTUP;
      const input = [{
        type: this.backend.INPUT_MOUSE,
        u: {
          mi: { dx: 0, dy: 0, mouseData: 0, dwFlags: flag, time: 0, dwExtraInfo: 0 }
        }
      }];
      this.backend.SendInput(1, input, this.backend.inputSize);
      return;
    }

    if (this.backend.type === 'darwin') {
      let type = isDown ? 1 : 2;
      let cgBtn = 0;
      if (button === 2) {
        type = isDown ? 3 : 4;
        cgBtn = 1;
      } else if (button === 1) {
        type = isDown ? 25 : 26;
        cgBtn = 2;
      }
      const ev = this.backend.CGEventCreateMouseEvent(null, type, { x, y }, cgBtn);
      if (ev) {
        this.backend.CGEventPost(0, ev);
        this.backend.CFRelease(ev);
      }
      return;
    }

    if (this.backend.type === 'linux-x11') {
      const btn = button === 2 ? 3 : button === 1 ? 2 : 1;
      this.backend.XTestFakeButtonEvent(this.backend.display, btn, isDown, 0);
      this.backend.XFlush(this.backend.display);
      return;
    }

    if (this.backend.type === 'linux-cli') {
      const btn = button === 2 ? '3' : button === 1 ? '2' : '1';
      execFile('xdotool', [isDown ? 'mousedown' : 'mouseup', btn], () => {});
    }
  }

  _mouseWheel(deltaX, deltaY) {
    if (this.backend.type === 'win32') {
      const inputs = [];
      if (deltaY) {
        const amount = Math.round(-Math.sign(deltaY) * Math.max(40, Math.min(240, Math.abs(deltaY))));
        inputs.push({
          type: this.backend.INPUT_MOUSE,
          u: { mi: { dx: 0, dy: 0, mouseData: amount >>> 0, dwFlags: this.backend.MOUSEEVENTF_WHEEL, time: 0, dwExtraInfo: 0 } }
        });
      }
      if (deltaX) {
        const amount = Math.round(Math.sign(deltaX) * Math.max(40, Math.min(240, Math.abs(deltaX))));
        inputs.push({
          type: this.backend.INPUT_MOUSE,
          u: { mi: { dx: 0, dy: 0, mouseData: amount >>> 0, dwFlags: this.backend.MOUSEEVENTF_HWHEEL, time: 0, dwExtraInfo: 0 } }
        });
      }
      if (inputs.length) this.backend.SendInput(inputs.length, inputs, this.backend.inputSize);
      return;
    }

    if (this.backend.type === 'darwin') {
      const dy = Math.round(-deltaY / 25);
      const dx = Math.round(-deltaX / 25);
      const ev = this.backend.CGEventCreateScrollWheelEvent(null, 0, 2, dy, dx);
      if (ev) {
        this.backend.CGEventPost(0, ev);
        this.backend.CFRelease(ev);
      }
      return;
    }

    if (this.backend.type === 'linux-x11') {
      if (deltaY !== 0) {
        const btn = deltaY < 0 ? 4 : 5;
        this.backend.XTestFakeButtonEvent(this.backend.display, btn, true, 0);
        this.backend.XTestFakeButtonEvent(this.backend.display, btn, false, 0);
        this.backend.XFlush(this.backend.display);
      }
    }
  }

  _keyEvent(code, keyChar, isDown) {
    if (this.backend.type === 'win32') {
      const vk = WIN_VK[code];
      if (vk) {
        let flags = isDown ? 0 : this.backend.KEYEVENTF_KEYUP;
        if (WIN_EXTENDED_CODES.has(code)) flags |= this.backend.KEYEVENTF_EXTENDEDKEY;
        const input = [{
          type: this.backend.INPUT_KEYBOARD,
          u: { ki: { wVk: vk, wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } }
        }];
        this.backend.SendInput(1, input, this.backend.inputSize);
        return;
      }
      if (keyChar && keyChar.length === 1) {
        const codeUnit = keyChar.charCodeAt(0);
        const flags = this.backend.KEYEVENTF_UNICODE | (isDown ? 0 : this.backend.KEYEVENTF_KEYUP);
        const input = [{
          type: this.backend.INPUT_KEYBOARD,
          u: { ki: { wVk: 0, wScan: codeUnit, dwFlags: flags, time: 0, dwExtraInfo: 0 } }
        }];
        this.backend.SendInput(1, input, this.backend.inputSize);
      }
      return;
    }

    if (this.backend.type === 'darwin') {
      if (code === 'ShiftLeft' || code === 'ShiftRight') this.macFlags.shift = isDown;
      if (code === 'ControlLeft' || code === 'ControlRight') this.macFlags.ctrl = isDown;
      if (code === 'AltLeft' || code === 'AltRight') this.macFlags.alt = isDown;
      if (code === 'MetaLeft' || code === 'MetaRight') this.macFlags.meta = isDown;

      const keyCode = MAC_KEYCODE[code];
      if (keyCode === undefined) return;
      const ev = this.backend.CGEventCreateKeyboardEvent(null, keyCode, isDown);
      if (ev) {
        let flags = 0;
        if (this.macFlags.shift) flags |= 0x00020000;
        if (this.macFlags.ctrl) flags |= 0x00040000;
        if (this.macFlags.alt) flags |= 0x00080000;
        if (this.macFlags.meta) flags |= 0x00100000;
        this.backend.CGEventSetFlags(ev, flags);
        this.backend.CGEventPost(0, ev);
        this.backend.CFRelease(ev);
      }
      return;
    }

    if (this.backend.type === 'linux-x11') {
      const symName = X11_KEYSYM[code] || (keyChar && keyChar.length === 1 ? keyChar : null);
      if (!symName) return;
      const keysym = this.backend.XStringToKeysym(symName);
      if (!keysym) return;
      const keycode = this.backend.XKeysymToKeycode(this.backend.display, keysym);
      if (!keycode) return;
      this.backend.XTestFakeKeyEvent(this.backend.display, keycode, isDown, 0);
      this.backend.XFlush(this.backend.display);
      return;
    }

    if (this.backend.type === 'linux-cli') {
      const symName = X11_KEYSYM[code] || keyChar;
      if (!symName) return;
      execFile('xdotool', [isDown ? 'keydown' : 'keyup', symName], () => {});
    }
  }
}

module.exports = {
  NativeInputEngine,
  mapNormalizedToDisplayBounds,
  clamp01
};
