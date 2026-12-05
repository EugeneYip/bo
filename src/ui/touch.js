// Touch controls: floating virtual joystick (left), look-drag (right), action buttons.
// Writes to ctx.input.virtual { moveX, moveY, lookX, lookY, buttons:Set, pressed:Set }.

import { frag } from './util.js';
import { ICONS } from './brand.js';

export function createTouch(ui, ctx) {
  const el = frag(`<div class="wf-touch" hidden>
    <div class="wf-touch-move"><div class="base"><div class="knob"></div></div></div>
    <div class="wf-touch-look"></div>
    <div class="wf-touch-btns">
      <button type="button" class="tb jump" data-act="jump" aria-label="Jump">${ICONS.jump}<span>Jump</span></button>
      <button type="button" class="tb sprint" data-act="sprint" aria-label="Sprint">${ICONS.run}<span>Sprint</span></button>
      <button type="button" class="tb enter" data-act="interact" aria-label="Enter vehicle">${ICONS.car}<span>Enter</span></button>
      <button type="button" class="tb horn" data-act="horn" aria-label="Horn">${ICONS.horn}<span>Horn</span></button>
    </div>
    <div class="wf-touch-top">
      <button type="button" class="tt" data-ui="map" aria-label="Map">${ICONS.map}</button>
      <button type="button" class="tt" data-ui="pause" aria-label="Pause">${ICONS.pause}</button>
    </div>
  </div>`);
  ui.root.append(el);
  const v = ctx.input?.virtual;
  const base = el.querySelector('.base'), knob = el.querySelector('.knob');
  const moveZone = el.querySelector('.wf-touch-move'), lookZone = el.querySelector('.wf-touch-look');
  let stick = null, look = null;
  let lookAccX = 0, lookAccY = 0;
  const R = 56;

  function setLast() {
    if (ctx.input) ctx.input.lastDevice = 'touch';
  }

  moveZone.addEventListener('pointerdown', (e) => {
    if (stick) return;
    setLast();
    moveZone.setPointerCapture(e.pointerId);
    const r = moveZone.getBoundingClientRect();
    stick = { id: e.pointerId, ox: e.clientX, oy: e.clientY };
    base.style.transform = `translate3d(${e.clientX - r.left}px, ${e.clientY - r.top}px, 0)`;
    base.classList.add('on');
    knob.style.transform = 'translate3d(0,0,0)';
  });
  moveZone.addEventListener('pointermove', (e) => {
    if (!stick || stick.id !== e.pointerId) return;
    let dx = e.clientX - stick.ox, dy = e.clientY - stick.oy;
    const d = Math.hypot(dx, dy);
    if (d > R) {
      dx *= R / d;
      dy *= R / d;
    }
    knob.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    if (v) {
      v.moveX = dx / R;
      v.moveY = -dy / R;
      if (d > R * 1.25) v.buttons.add('sprint');
      else if (!sprintHeld) v.buttons.delete('sprint');
    }
  });
  const endStick = (e) => {
    if (!stick || stick.id !== e.pointerId) return;
    stick = null;
    base.classList.remove('on');
    if (v) {
      v.moveX = 0;
      v.moveY = 0;
      if (!sprintHeld) v.buttons.delete('sprint');
    }
  };
  moveZone.addEventListener('pointerup', endStick);
  moveZone.addEventListener('pointercancel', endStick);

  lookZone.addEventListener('pointerdown', (e) => {
    if (look) return;
    setLast();
    lookZone.setPointerCapture(e.pointerId);
    look = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  lookZone.addEventListener('pointermove', (e) => {
    if (!look || look.id !== e.pointerId) return;
    lookAccX += e.clientX - look.x;
    lookAccY += e.clientY - look.y;
    look.x = e.clientX;
    look.y = e.clientY;
  });
  const endLook = (e) => {
    if (look && look.id === e.pointerId) look = null;
  };
  lookZone.addEventListener('pointerup', endLook);
  lookZone.addEventListener('pointercancel', endLook);

  let sprintHeld = false;
  for (const b of el.querySelectorAll('.tb')) {
    const act = b.dataset.act;
    b.addEventListener('pointerdown', (e) => {
      setLast();
      b.setPointerCapture(e.pointerId);
      b.classList.add('down');
      if (!v) return;
      if (act === 'sprint') {
        sprintHeld = !sprintHeld; // sprint toggles
        b.classList.toggle('latched', sprintHeld);
        if (sprintHeld) v.buttons.add('sprint');
        else v.buttons.delete('sprint');
        return;
      }
      v.buttons.add(act);
      v.pressed.add(act);
      if (act === 'jump') {
        v.buttons.add('handbrake');
        v.pressed.add('handbrake');
      }
    });
    const up = () => {
      b.classList.remove('down');
      if (!v || act === 'sprint') return;
      v.buttons.delete(act);
      if (act === 'jump') v.buttons.delete('handbrake');
    };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
  }
  el.querySelector('.wf-touch-top').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ui]');
    if (!b) return;
    if (b.dataset.ui === 'map') ui.openMap();
    else ui.openPause();
  });

  return {
    el,
    show(on) {
      el.hidden = !on;
    },
    /** per-frame: convert accumulated drag into look axes (radians-ish per frame) */
    update(inVehicle) {
      if (!v) return;
      const k = 0.0055 * (ctx.input?.sensitivity || 1);
      v.lookX = lookAccX * k;
      v.lookY = lookAccY * k * (ctx.input?.invertY ? -1 : 1);
      lookAccX = 0;
      lookAccY = 0;
      el.classList.toggle('vehicle', !!inVehicle);
    },
    reset() {
      if (!v) return;
      v.moveX = v.moveY = v.lookX = v.lookY = 0;
      v.buttons.clear();
      sprintHeld = false;
    },
  };
}
