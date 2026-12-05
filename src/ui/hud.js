// PLACEHOLDER HUD + loading screen. Owned by the UI agent, who replaces it with the full
// menu / HUD / minimap / map / pause / dialogue system. Contract (keep stable):
//   ctx.ui.setLoading(progress 0..1, label)
//   ctx.ui.hideLoading()
//   ctx.ui.setHudVisible(bool)
//   ctx.ui.modalOpen           true while a menu/map/pause overlay captures input
//   ctx.ui.toast(text)         short notification
//   ctx.ui.lateUpdate(dt)

import { districtAt } from '../world/world.js';

export function createUI(ctx) {
  const root = document.getElementById('ui-root');
  root.innerHTML = `
    <style>
      #ui-root { position: fixed; inset: 0; pointer-events: none; font-family: system-ui, sans-serif; color: #fff; }
      .wf-loading { position: fixed; inset: 0; background: #0b0d12; display: grid; place-items: center; pointer-events: auto; z-index: 10; transition: opacity .6s; }
      .wf-loading .box { width: min(420px, 80vw); }
      .wf-loading h1 { font: 900 44px/1 system-ui; letter-spacing: -1px; margin: 0 0 18px; }
      .wf-loading h1 span { color: #c8102e; }
      .wf-bar { height: 4px; background: #222; border-radius: 2px; overflow: hidden; }
      .wf-bar i { display: block; height: 100%; width: 0; background: #c8102e; transition: width .2s; }
      .wf-label { margin-top: 10px; font-size: 12px; opacity: .6; letter-spacing: .08em; text-transform: uppercase; }
      .wf-hud { position: fixed; inset: 0; }
      .wf-clock { position: absolute; top: 18px; right: 22px; text-align: right; text-shadow: 0 1px 3px #0008; }
      .wf-clock b { font: 700 20px system-ui; }
      .wf-money { font: 800 26px system-ui; color: #fff; } .wf-money small { color: #f2b632; font-size: 15px; margin-right: 4px; }
      .wf-loc { position: absolute; bottom: 24px; right: 24px; font: 700 15px system-ui; text-shadow: 0 1px 3px #000a; opacity: .9; }
      .wf-toast { position: absolute; top: 80px; left: 50%; transform: translateX(-50%); background: #000a; padding: 8px 16px; border-radius: 6px; font-size: 14px; opacity: 0; transition: opacity .3s; }
      .wf-hint { position: absolute; bottom: 24px; left: 50%; transform: translateX(-50%); font-size: 13px; background: #0008; padding: 6px 12px; border-radius: 6px; }
    </style>
    <div class="wf-loading"><div class="box"><h1>WICKED <span>FAST</span></h1><div class="wf-bar"><i></i></div><div class="wf-label">Loading</div></div></div>
    <div class="wf-hud" style="display:none">
      <div class="wf-clock"><b class="t">16:00</b><div class="wf-money"><small>$</small><span class="m">250</span></div></div>
      <div class="wf-loc"></div>
      <div class="wf-toast"></div>
      <div class="wf-hint">Click to look around · WASD to move · Shift to sprint · Space to jump</div>
    </div>`;
  const $ = (s) => root.querySelector(s);
  const loading = $('.wf-loading'), hud = $('.wf-hud');
  let toastTimer = 0, locTimer = 0;
  ctx.engine.canvas.addEventListener('click', () => {
    if (!ui.modalOpen) ctx.input.requestPointerLock();
    $('.wf-hint').style.display = 'none';
  });
  const ui = {
    name: 'ui',
    modalOpen: false,
    money: 250,
    setLoading(p, label) {
      $('.wf-bar i').style.width = `${Math.round(p * 100)}%`;
      if (label) $('.wf-label').textContent = label;
    },
    hideLoading() {
      if (ctx.params.has('capture')) loading.style.display = 'none';
      loading.style.opacity = 0;
      setTimeout(() => (loading.style.display = 'none'), 650);
      hud.style.display = '';
    },
    setHudVisible(v) {
      hud.style.display = v ? '' : 'none';
    },
    toast(text) {
      const t = $('.wf-toast');
      t.textContent = text;
      t.style.opacity = 1;
      toastTimer = 2.5;
    },
    lateUpdate(dt) {
      const h = ctx.sky?.hours ?? 12;
      $('.t').textContent = `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;
      $('.m').textContent = ui.money;
      if (toastTimer > 0 && (toastTimer -= dt) <= 0) $('.wf-toast').style.opacity = 0;
      if ((locTimer -= dt) <= 0) {
        locTimer = 0.5;
        const p = ctx.player?.position;
        const d = p && districtAt(p.x, p.z);
        $('.wf-loc').textContent = d ? d.name : '';
      }
    },
  };
  return ui;
}
