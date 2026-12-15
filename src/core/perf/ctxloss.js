// [perf] perf s10: WebGL context loss -> save and reload.
//
// The static geometry (perf/georelease.js) and textures (perf/texrelease.js) drop their CPU copies
// once they are on the GPU, so after a context loss (a GPU reset, a driver update, a laptop or phone
// reclaiming a background tab's context) three.js could not upload them again: the world would come
// back empty or broken. Instead:
//   webglcontextlost      preventDefault (the browser may restore), stop the frame loop (nothing is
//                         simulated or drawn into a dead context), save through the game's own save
//                         system, show a small notice
//   webglcontextrestored  save again (the same state: the loop is stopped) and reload the page; the
//                         save brings the player back where they stood (game/index.js beginPlay)
//   no restore            a context lost while the page is visible and not restored within
//                         FALLBACK_MS reloads anyway (a new page gets a new context)
// Capture mode (?capture, the screenshot tools) only reports the loss (console.error and
// __game.errors): a reload there would silently restart a scripted capture.
//
//   installContextLossGuard(engine)   on the engine's canvas; state on engine.contextLoss

const FALLBACK_MS = 10000;

export function installContextLossGuard(engine) {
  const canvas = engine.renderer.domElement;
  const params = new URLSearchParams(location.search);
  const capture = params.has('capture');
  const state = (engine.contextLoss = { lost: 0, restored: 0, saved: 0, reloading: false });
  let note = null;
  let fallback = 0;

  const save = () => {
    try {
      // the existing save system (game/index.js autosave, forced): money, story, discoveries, position
      if (engine.ctx?.missions?.save) {
        engine.ctx.missions.save();
        state.saved++;
      }
    } catch (e) {
      console.warn('context loss: save failed', e);
    }
  };
  const reload = () => {
    if (state.reloading) return;
    state.reloading = true;
    clearTimeout(fallback);
    save();
    if (note) note.textContent = 'Graphics were reset, reloading…';
    location.reload();
  };
  const showNote = () => {
    if (note || typeof document === 'undefined') return;
    note = document.createElement('div');
    note.id = 'wfb-context-lost';
    note.setAttribute('role', 'status');
    note.textContent = 'Graphics were reset, reloading…';
    Object.assign(note.style, {
      position: 'fixed',
      left: '50%',
      bottom: '12%',
      transform: 'translateX(-50%)',
      padding: '10px 18px',
      borderRadius: '10px',
      background: 'rgba(12,14,18,0.82)',
      color: '#f2f2f2',
      font: '600 15px/1.3 system-ui, sans-serif',
      zIndex: '100000',
      pointerEvents: 'none',
    });
    document.body.appendChild(note);
  };
  const armFallback = () => {
    clearTimeout(fallback);
    if (!state.reloading && engine.running === false && state.lost > state.restored && !document.hidden) fallback = setTimeout(reload, FALLBACK_MS);
  };

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    state.lost++;
    if (capture) {
      const msg = 'WebGL context lost';
      console.error(msg);
      window.__game?.errors?.push?.(msg);
      return;
    }
    engine.stop();
    save();
    showNote();
    armFallback();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    state.restored++;
    if (capture) return;
    reload();
  });
  // a hidden tab's loss waits for the tab to come back before the fallback clock starts
  document.addEventListener('visibilitychange', () => {
    if (state.lost > state.restored) armFallback();
  });
}
