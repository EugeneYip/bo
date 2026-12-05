// Unified input: keyboard + mouse (pointer lock) + gamepad + touch (virtual sticks set by ui/touch.js).
// Systems query *actions* rather than raw keys:
//   input.axis('moveX'|'moveY'|'lookX'|'lookY')  -> number
//   input.down('sprint'|'jump'|'interact'|...)   -> boolean (held)
//   input.pressed('interact')                    -> boolean (went down this frame)
// Call input.endFrame() once per rendered frame (the engine does this).

const KEYMAP = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  sprint: ['ShiftLeft', 'ShiftRight'],
  jump: ['Space'],
  handbrake: ['Space'],
  interact: ['KeyF', 'Enter'],
  horn: ['KeyH'],
  camera: ['KeyC'],
  map: ['KeyM'],
  pause: ['Escape', 'KeyP'],
  phone: ['Tab'],
  lookBack: ['KeyQ'],
  crouch: ['ControlLeft'],
  reset: ['KeyR'],
  debug: ['Backquote'],
};

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.justDown = new Set();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheel = 0;
    this.mouseButtons = new Set();
    this.pointerLocked = false;
    this.enabled = true;
    // Virtual (touch) state, written by ui/touch.js
    this.virtual = { moveX: 0, moveY: 0, lookX: 0, lookY: 0, buttons: new Set(), pressed: new Set() };
    this.gamepad = null;
    this.lastDevice = 'keyboard'; // 'keyboard' | 'gamepad' | 'touch'
    this.sensitivity = 1;
    this.invertY = false;

    addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      if (!this.keys.has(e.code)) this.justDown.add(e.code);
      this.keys.add(e.code);
      this.lastDevice = 'keyboard';
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    canvas.addEventListener('mousedown', (e) => {
      this.mouseButtons.add(e.button);
      this.lastDevice = 'keyboard';
    });
    addEventListener('mouseup', (e) => this.mouseButtons.delete(e.button));
    addEventListener('mousemove', (e) => {
      if (this.pointerLocked) {
        this.mouseDX += e.movementX;
        this.mouseDY += e.movementY;
      } else if (this.mouseButtons.has(0) || this.mouseButtons.has(2)) {
        // drag-to-look fallback when pointer lock is unavailable
        this.mouseDX += e.movementX;
        this.mouseDY += e.movementY;
      }
    });
    canvas.addEventListener('wheel', (e) => {
      this.wheel += Math.sign(e.deltaY);
    }, { passive: true });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === canvas;
    });
    addEventListener('gamepadconnected', (e) => {
      this.gamepad = e.gamepad.index;
    });
  }

  requestPointerLock() {
    if (this.lastDevice === 'touch') return;
    try {
      const p = this.canvas.requestPointerLock?.({ unadjustedMovement: true });
      if (p && p.catch) p.catch(() => this.canvas.requestPointerLock?.());
    } catch {
      /* ignore */
    }
  }

  exitPointerLock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  _pad() {
    if (this.gamepad == null) return null;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    return pads[this.gamepad] || null;
  }

  _key(action) {
    const codes = KEYMAP[action];
    if (!codes) return false;
    for (const c of codes) if (this.keys.has(c)) return true;
    return false;
  }

  down(action) {
    if (!this.enabled) return false;
    if (this._key(action)) return true;
    if (this.virtual.buttons.has(action)) return true;
    const pad = this._pad();
    if (pad) {
      const b = (i) => pad.buttons[i] && pad.buttons[i].pressed;
      switch (action) {
        case 'jump': return b(0);
        case 'handbrake': return b(0) || b(5);
        case 'interact': return b(3);
        case 'sprint': return b(10) || b(1);
        case 'camera': return b(8);
        case 'pause': return b(9);
        case 'map': return b(8);
        case 'horn': return b(11);
        case 'lookBack': return b(4);
        case 'accelerate': return pad.buttons[7]?.value > 0.1;
        case 'brake': return pad.buttons[6]?.value > 0.1;
      }
    }
    return false;
  }

  pressed(action) {
    if (!this.enabled) return false;
    const codes = KEYMAP[action] || [];
    for (const c of codes) if (this.justDown.has(c)) return true;
    if (this.virtual.pressed.has(action)) return true;
    return false;
  }

  /** Analog axes in [-1, 1]. moveY: +1 = forward. */
  axis(name) {
    if (!this.enabled) return 0;
    let v = 0;
    switch (name) {
      case 'moveX': v = (this._key('right') ? 1 : 0) - (this._key('left') ? 1 : 0); break;
      case 'moveY': v = (this._key('forward') ? 1 : 0) - (this._key('back') ? 1 : 0); break;
      case 'lookX': v = this.mouseDX * 0.0022 * this.sensitivity; break;
      case 'lookY': v = this.mouseDY * 0.0022 * this.sensitivity * (this.invertY ? -1 : 1); break;
    }
    if (this.virtual[name]) v += this.virtual[name];
    const pad = this._pad();
    if (pad) {
      const dz = (x) => (Math.abs(x) < 0.15 ? 0 : (x - Math.sign(x) * 0.15) / 0.85);
      switch (name) {
        case 'moveX': v += dz(pad.axes[0] || 0); break;
        case 'moveY': v -= dz(pad.axes[1] || 0); break;
        case 'lookX': v += dz(pad.axes[2] || 0) * 0.05 * this.sensitivity; break;
        case 'lookY': v += dz(pad.axes[3] || 0) * 0.05 * this.sensitivity; break;
      }
      if (Math.abs(v) > 0.01) this.lastDevice = 'gamepad';
    }
    return Math.max(-1, Math.min(1, v)) * (name.startsWith('look') ? 1 : 1);
  }

  /** Analog throttle/brake for vehicles in [0,1]. */
  throttle() {
    const pad = this._pad();
    const t = pad ? pad.buttons[7]?.value || 0 : 0;
    return Math.max(t, this._key('forward') ? 1 : 0, Math.max(0, this.virtual.moveY));
  }
  brake() {
    const pad = this._pad();
    const t = pad ? pad.buttons[6]?.value || 0 : 0;
    return Math.max(t, this._key('back') ? 1 : 0, Math.max(0, -this.virtual.moveY));
  }

  consumeWheel() {
    const w = this.wheel;
    this.wheel = 0;
    return w;
  }

  endFrame() {
    this.justDown.clear();
    this.virtual.pressed.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
  }
}
