// Menu navigation for keyboard and gamepad. Each open screen pushes a scope:
//   nav.push({ root, onBack, onTab? })  → arrows / d-pad move focus among [data-nav] elements
//   inside root (spatially), Enter / A activates, Esc / B calls onBack, LB / RB call onTab(±1).
// Sliders and segmented controls react to left/right while focused.

export function createNav() {
  const stack = [];
  let raf = 0;
  const prevPad = [];
  let repeatAt = 0, repeatDir = null;

  const top = () => stack[stack.length - 1];

  function items(scope) {
    return [...scope.root.querySelectorAll('[data-nav]')].filter((e) => !e.disabled && e.offsetParent !== null);
  }

  function focus(el) {
    if (!el) return;
    el.focus({ preventScroll: false });
    el.scrollIntoView?.({ block: 'nearest' });
  }

  function current(scope) {
    const a = document.activeElement;
    return a && scope.root.contains(a) && a.matches('[data-nav]') ? a : null;
  }

  function move(dir) {
    const sc = top();
    if (!sc) return;
    const list = items(sc);
    if (!list.length) return;
    const cur = current(sc);
    if (!cur) return focus(list[0]);
    // segmented / range controls consume left-right
    if (dir === 'left' || dir === 'right') {
      if (cur.type === 'range') {
        const step = +cur.step || 0.05;
        cur.value = String(Math.min(+cur.max, Math.max(+cur.min, +cur.value + (dir === 'right' ? step : -step))));
        cur.dispatchEvent(new Event('input', { bubbles: true }));
        return;
      }
      if (cur.dataset.seg != null) {
        const seg = cur.closest('.wf-seg');
        const opts = [...seg.querySelectorAll('button')];
        const i = opts.indexOf(seg.querySelector('button.on') || cur);
        const n = opts[Math.min(opts.length - 1, Math.max(0, i + (dir === 'right' ? 1 : -1)))];
        n.click();
        focus(n);
        return;
      }
    }
    const r0 = cur.getBoundingClientRect();
    const cx = r0.left + r0.width / 2, cy = r0.top + r0.height / 2;
    let best = null, bs = Infinity;
    for (const e of list) {
      if (e === cur) continue;
      const r = e.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const dx = x - cx, dy = y - cy;
      let primary, cross;
      if (dir === 'up') (primary = -dy), (cross = Math.abs(dx));
      else if (dir === 'down') (primary = dy), (cross = Math.abs(dx));
      else if (dir === 'left') (primary = -dx), (cross = Math.abs(dy));
      else (primary = dx), (cross = Math.abs(dy));
      if (primary <= 2) continue;
      const score = primary + cross * 2.2;
      if (score < bs) {
        bs = score;
        best = e;
      }
    }
    if (best) focus(best);
    else if (dir === 'down' || dir === 'up') {
      // wrap vertically
      const i = list.indexOf(cur);
      focus(list[(i + (dir === 'down' ? 1 : -1) + list.length) % list.length]);
    }
  }

  function activate() {
    const sc = top();
    const cur = sc && current(sc);
    if (cur) cur.click();
  }

  function onKey(e) {
    const sc = top();
    if (!sc) return false;
    const map = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
    if (map[e.code]) {
      move(map[e.code]);
      e.preventDefault();
      return true;
    }
    if (e.code === 'Escape' || e.code === 'Backspace') {
      sc.onBack?.();
      e.preventDefault();
      return true;
    }
    if ((e.code === 'Enter' || e.code === 'Space') && current(sc)) {
      // native buttons already click on Enter/Space; only handle non-button elements
      if (!/BUTTON|INPUT/.test(document.activeElement.tagName)) {
        activate();
        e.preventDefault();
      }
      return true;
    }
    if (e.code === 'KeyQ' || e.code === 'KeyE') {
      if (sc.onTab) {
        sc.onTab(e.code === 'KeyE' ? 1 : -1);
        return true;
      }
    }
    return false;
  }

  function poll() {
    raf = 0;
    if (!stack.length) return;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const t = performance.now();
    for (const pad of pads) {
      if (!pad) continue;
      const prev = prevPad[pad.index] || [];
      const btn = (i) => !!pad.buttons[i]?.pressed;
      const edge = (i) => btn(i) && !prev[i];
      let dir = null;
      if (btn(12) || pad.axes[1] < -0.6) dir = 'up';
      else if (btn(13) || pad.axes[1] > 0.6) dir = 'down';
      else if (btn(14) || pad.axes[0] < -0.6) dir = 'left';
      else if (btn(15) || pad.axes[0] > 0.6) dir = 'right';
      if (dir) {
        if (dir !== repeatDir) {
          move(dir);
          repeatDir = dir;
          repeatAt = t + 380;
        } else if (t > repeatAt) {
          move(dir);
          repeatAt = t + 120;
        }
      } else repeatDir = null;
      if (edge(0)) activate();
      if (edge(1)) top()?.onBack?.();
      if (edge(9)) (top()?.onStart || top()?.onBack)?.();
      if (edge(4)) top()?.onTab?.(-1);
      if (edge(5)) top()?.onTab?.(1);
      prevPad[pad.index] = pad.buttons.map((b) => b.pressed);
    }
    raf = requestAnimationFrame(poll);
  }

  return {
    get active() {
      return stack.length > 0;
    },
    push(scope) {
      stack.push(scope);
      // seed edge state so the button that opened the menu does not immediately re-trigger
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      for (const pad of pads) if (pad) prevPad[pad.index] = pad.buttons.map((b) => b.pressed);
      if (scope.autofocus !== false) requestAnimationFrame(() => focus(scope.initial || items(scope)[0]));
      if (!raf) raf = requestAnimationFrame(poll);
    },
    pop(scope) {
      const i = stack.lastIndexOf(scope);
      if (i >= 0) stack.splice(i, 1);
      const t = top();
      if (t) requestAnimationFrame(() => focus(current(t) || t.lastFocus || items(t)[0]));
    },
    remember(scope) {
      scope.lastFocus = current(scope);
    },
    onKey,
    focusFirst() {
      const sc = top();
      if (sc) focus(items(sc)[0]);
    },
  };
}
