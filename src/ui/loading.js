// Loading screen: logo, skyline line art, a red-brick "Freedom Trail" progress bar and
// rotating Boston facts.

import { frag, setText } from './util.js';
import { logoHTML, skylineSVG } from './brand.js';
import { TRIVIA, LOADING_LINES } from './data.js';

export function createLoading(ui, ctx) {
  const el = frag(`<div class="wf-loading">
    <div class="wf-loading-glow"></div>
    ${skylineSVG('wf-loading-sky')}
    <div class="wf-loading-center">${logoHTML('md')}</div>
    <div class="wf-loading-foot">
      <div class="wf-loading-row"><span class="lbl"></span><span class="pct">0<small>%</small></span></div>
      <div class="wf-trailbar"><i></i></div>
      <div class="wf-fact"><span class="wf-eyebrow">Did you know?</span><p></p></div>
    </div>
  </div>`);
  ui.root.append(el);
  const bar = el.querySelector('.wf-trailbar i');
  const lbl = el.querySelector('.lbl');
  const pct = el.querySelector('.pct');
  const fact = el.querySelector('.wf-fact p');
  let fi = Math.floor((Date.now() / 1000) % TRIVIA.length);
  fact.textContent = TRIVIA[fi];
  setText(lbl, LOADING_LINES[0]);
  const timer = setInterval(() => {
    fi = (fi + 1) % TRIVIA.length;
    fact.classList.remove('in');
    void fact.offsetWidth;
    fact.textContent = TRIVIA[fi];
    fact.classList.add('in');
  }, 4200);
  let shown = 0;

  return {
    set(p, label) {
      shown = Math.max(shown, Math.min(1, p));
      bar.style.clipPath = `inset(0 ${(100 - shown * 100).toFixed(1)}% 0 0)`;
      pct.firstChild.nodeValue = String(Math.round(shown * 100));
      if (label) setText(lbl, label);
    },
    hide() {
      clearInterval(timer);
      this.set(1);
      if (ctx.params.has('capture')) {
        el.remove();
        return;
      }
      el.classList.add('out');
      setTimeout(() => el.remove(), 900);
    },
  };
}
