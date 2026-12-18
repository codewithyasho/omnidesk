const test = require('node:test');
const assert = require('node:assert/strict');
const {
  WIN_VK,
  MAC_KEYCODE,
  X11_KEYSYM,
  translateCodeForTargetOS
} = require('../desktop/input/key-maps');
const {
  NativeInputEngine,
  mapNormalizedToDisplayBounds,
  clamp01
} = require('../desktop/input/native-input');

test('Key maps cover core Windows, macOS, and Linux keys', () => {
  for (const code of ['KeyA', 'KeyZ', 'Digit0', 'Digit9', 'Enter', 'Escape', 'Space', 'Backspace', 'ArrowUp', 'MetaLeft', 'ControlLeft', 'F1', 'F12']) {
    assert.ok(WIN_VK[code] !== undefined, `Missing WIN_VK for ${code}`);
    assert.ok(MAC_KEYCODE[code] !== undefined, `Missing MAC_KEYCODE for ${code}`);
    assert.ok(X11_KEYSYM[code] !== undefined, `Missing X11_KEYSYM for ${code}`);
  }
});

test('Cross-OS Ctrl <-> Cmd translation works symmetrically', () => {
  assert.equal(translateCodeForTargetOS('ControlLeft', 'darwin', true), 'MetaLeft');
  assert.equal(translateCodeForTargetOS('ControlRight', 'darwin', true), 'MetaRight');
  assert.equal(translateCodeForTargetOS('ControlLeft', 'darwin', false), 'ControlLeft');

  assert.equal(translateCodeForTargetOS('MetaLeft', 'win32', true), 'ControlLeft');
  assert.equal(translateCodeForTargetOS('MetaRight', 'linux', true), 'ControlRight');
  assert.equal(translateCodeForTargetOS('KeyC', 'darwin', true), 'KeyC');
});

test('Normalized coordinates map accurately to multi-monitor display bounds', () => {
  assert.equal(clamp01(-0.5), 0);
  assert.equal(clamp01(1.5), 1);

  const bounds = { x: 1920, y: 0, width: 1512, height: 982 };
  assert.deepEqual(mapNormalizedToDisplayBounds(0, 0, bounds), { x: 1920, y: 0 });
  assert.deepEqual(mapNormalizedToDisplayBounds(1, 1, bounds), { x: 1920 + 1511, y: 981 });
  assert.deepEqual(mapNormalizedToDisplayBounds(0.5, 0.5, bounds), { x: 1920 + 756, y: 491 });
});

test('NativeInputEngine initializes cleanly on host OS', () => {
  const engine = new NativeInputEngine();
  const status = engine.getStatus();
  assert.equal(status.platform, process.platform);
  assert.equal(status.error, null);
  if (process.platform === 'win32') {
    assert.equal(status.backend, 'win32');
    assert.equal(engine.backend.inputSize, 40);
  }
  assert.doesNotThrow(() => engine.releaseAll({ x: 0, y: 0, width: 1920, height: 1080 }));
  assert.doesNotThrow(() => engine.handleEvent(null));
});
