// Wicked Fast: Boston — user interface root. Loading screen, title menu, HUD, minimap,
// full-screen map, pause menu, dialogue, toasts, tips and touch controls.
//
// Public contract (ctx.ui) — stable, other systems may call these:
//   setLoading(p 0..1, label)        hideLoading()            setHudVisible(bool)
//   modalOpen                        true while a menu / map / pause overlay captures input
//   toast(text, {icon, kind, seconds})
//   dialogue(speaker, text, seconds?)                         queue a subtitle line
//   objective(text, {target:{x,z}, title}?)  objective(null) clears
//   setObjectiveTarget({x,z} | null)
//   prompt(key, text) / prompt(null)  interaction prompt (key shown as keyboard/pad/touch glyph)
//   tip(id, title, html, {seconds, force})                    tutorial card (shown once per id)
//   waypoint {x,z}|null  + setWaypoint(p)                     player-placed map waypoint
//   addMapMarker(id, {x,z,type,name,color}) / removeMapMarker(id)
//   banner(title, subtitle, eyebrow)                          big center-top banner
//   missionComplete(title, reward)
//   openMap() closeMap() openPause() closePause() returnToTitle()
//   update(dt) / lateUpdate(dt)       engine system hooks (order 1000)
// URL flags: ?menu=1 force title · ?autostart=1 skip title · ?ui=map|pause|settings|controls|
//   missions|credits open an overlay · ?uidemo=1|drive populate HUD sample content · ?uihud=1 keeps the HUD in camera views · ?touch=1

import { Vector3 } from 'three';
import { GROUP, groups } from '../core/physics.js';
import './ui.css';
import { preloadFonts } from './fonts.js';
import { ROADS, PARKS, DISTRICTS } from '../world/mapdata.js';
import { ICONS, weatherIcon, key } from './brand.js';
import { AREA_INFO } from './data.js';
import { frag, setText, setStyle, toggleClass, fmtDistance, fmtClock, fmtMoney, clamp, esc, pointInPoly, distToPolyline, distToPolyEdge, isTouchDevice } from './util.js';
import { createSettings } from './settings.js';
import { createNav } from './nav.js';
import { createLoading } from './loading.js';
import { createMinimap } from './minimap.js';
import { createBigMap } from './bigmap.js';
import { createTitle } from './title.js';
import { createPause } from './pause.js';
import { createTouch } from './touch.js';
import { createRouter } from './route.js';
import { buildMapData } from './maprender.js';
import { createProgress } from './progress.js';
import { pumpStills } from './stills.js';

const SPEEDO_MAX = 120;
const OCC_RAYS = groups(GROUP.CAMERA, GROUP.STATIC | GROUP.VEHICLE);
const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const PAD_GLYPH = { F: 'Y', E: 'Y', Enter: 'Y', Space: 'A', Shift: 'B', H: 'R3', M: 'View', Esc: 'Menu', R: 'X', C: 'View', Q: 'LB' };

function speedoSVG() {
  const cx = 100, cy = 100;
  let ticks = '', labels = '';
  for (let v = 0; v <= SPEEDO_MAX; v += 5) {
    const a = ((135 + (270 * v) / SPEEDO_MAX) * Math.PI) / 180;
    const major = v % 20 === 0, mid = v % 10 === 0;
    const r0 = major ? 64 : mid ? 68 : 71, r1 = 75;
    ticks += `<line x1="${(cx + Math.cos(a) * r0).toFixed(1)}" y1="${(cy + Math.sin(a) * r0).toFixed(1)}" x2="${(cx + Math.cos(a) * r1).toFixed(1)}" y2="${(cy + Math.sin(a) * r1).toFixed(1)}" class="${major ? 'mj' : mid ? 'md' : ''} ${v >= 100 ? 'red' : ''}"/>`;
    if (major && v > 0 && v < SPEEDO_MAX) labels += `<text x="${(cx + Math.cos(a) * 53).toFixed(1)}" y="${(cy + Math.sin(a) * 53).toFixed(1)}">${v}</text>`;
  }
  const arc = 'M40.6 159.4 A84 84 0 1 1 159.4 159.4';
  return `<svg viewBox="0 0 200 200" aria-hidden="true">
    <circle cx="100" cy="100" r="96" class="bg"/>
    <path d="${arc}" class="track" pathLength="100"/>
    <path d="${arc}" class="fill" pathLength="100" stroke-dasharray="0 100"/>
    <g class="ticks">${ticks}</g><g class="nums">${labels}</g>
    <g class="needle"><path d="M100 11 L104.2 47 L100 50 L95.8 47 Z"/></g>
  </svg>`;
}

export function createUI(ctx) {
  const root = document.getElementById('ui-root');
  root.innerHTML = '';
  root.classList.add('wf-ui');
  const params = ctx.params;
  const capture = params.has('capture');
  if (capture) root.classList.add('capture');
  preloadFonts().then(() => {
    ui.fontsReady = true;
    bigmap?.redraw();
  });

  const ui = {
    name: 'ui',
    root,
    modalOpen: false,
    money: 250,
    waypoint: null,
    objectiveTarget: null,
    objectiveText: '',
    markers: new Map(),
    route: null,
    touchMode: false,
    state: 'loading', // loading | title | play
  };
  ui.settings = createSettings(ctx);
  ui.settings.applyAll();
  ui.nav = createNav();
  const loading = createLoading(ui, ctx);
  const router = createRouter(ctx);
  let mapData = null;
  ui.getMapData = () => {
    if (!mapData && ctx.world) mapData = buildMapData(ctx);
    return mapData;
  };

  // ------------------------------------------------------------------ HUD DOM
  const hud = frag(`<div class="wf-hud" hidden>
    <div class="wf-tl">
      <div class="wf-obj"><span class="wf-eyebrow"><i class="dia"></i><span class="ttl">Objective</span></span><p class="txt"></p><span class="dist"></span></div>
      <div class="wf-tipcard"><header><span class="ic">${ICONS.info}</span><b></b><button type="button" class="x" aria-label="Dismiss tip">${ICONS.close}</button></header><p></p></div>
    </div>
    <div class="wf-tr">
      <div class="wf-tr-plate">
        <div class="wf-clock"><span class="wx"></span><b class="t">4:00</b><small class="ap">PM</small><span class="sep"></span><span class="temp">61°</span></div>
        <div class="wf-date"></div>
        <div class="wf-money"><i>$</i><b>250</b></div>
      </div>
      <div class="wf-delta"></div>
      <div class="wf-medal"><span class="ic">${ICONS.trophy}</span><span class="tx"><small>Medallions</small><span class="ct"><b class="n">0</b><i class="of">/ 0</i></span></span></div>
      <div class="wf-toasts"></div>
    </div>
    <div class="wf-race"><span class="lbl">Race time</span><b class="t">0:00.0</b><span class="cp"><span class="pips"></span><span class="cn"></span></span><span class="goal"></span></div>
    <div class="wf-banner"><span class="pre"><i></i><span class="pt">Now entering</span><i></i></span><h2></h2><p></p></div>
    <div class="wf-bl"></div>
    <div class="wf-prompt"><span class="k"></span><span class="t"></span></div>
    <div class="wf-sub"><span class="ph">${ICONS.phone}</span><b class="who"></b><span class="line"></span></div>
    <div class="wf-speedo"><div class="dial">${speedoSVG()}</div><div class="read"><b class="v">0</b><small class="u">MPH</small><span class="gear">D</span></div><div class="wf-limit"><small>Speed<br>limit</small><b>25</b></div><div class="wf-carname"></div></div>
    <div class="wf-wmark"><span class="ring"></span><span class="stem"></span><span class="dia"></span><span class="nm"></span><span class="d"></span><span class="arrow"></span></div>
    <div class="wf-lockhint">${ICONS.target}<span>Click to steer the camera</span></div>
  </div>`);
  root.append(hud);
  const $ = (s) => hud.querySelector(s);
  const el = {
    obj: $('.wf-obj'), objTxt: $('.wf-obj .txt'), objDist: $('.wf-obj .dist'), objTtl: $('.wf-obj .ttl'),
    tip: $('.wf-tipcard'), tipTitle: $('.wf-tipcard b'), tipBody: $('.wf-tipcard p'),
    wx: $('.wf-clock .wx'), time: $('.wf-clock .t'), ap: $('.wf-clock .ap'), temp: $('.wf-clock .temp'), date: $('.wf-date'),
    money: $('.wf-money b'), delta: $('.wf-delta'), toasts: $('.wf-toasts'),
    banner: $('.wf-banner'), bannerPre: $('.wf-banner .pt'), bannerH: $('.wf-banner h2'), bannerP: $('.wf-banner p'),
    prompt: $('.wf-prompt'), promptK: $('.wf-prompt .k'), promptT: $('.wf-prompt .t'),
    sub: $('.wf-sub'), subWho: $('.wf-sub .who'), subLine: $('.wf-sub .line'), subPh: $('.wf-sub .ph'),
    speedo: $('.wf-speedo'), speedFill: $('.wf-speedo .fill'), needle: $('.wf-speedo .needle'), speedV: $('.wf-speedo .v'), speedU: $('.wf-speedo .u'), gear: $('.wf-speedo .gear'), limit: $('.wf-limit'), limitV: $('.wf-limit b'), carName: $('.wf-carname'),
    wmark: $('.wf-wmark'), wmarkD: $('.wf-wmark .d'), wmarkNm: $('.wf-wmark .nm'), race: $('.wf-race'), raceLbl: $('.wf-race .lbl'), raceT: $('.wf-race .t'), racePips: $('.wf-race .pips'), raceCn: $('.wf-race .cn'), raceGoal: $('.wf-race .goal'), medal: $('.wf-medal'), medalN: $('.wf-medal .n'), medalOf: $('.wf-medal .of'), wmarkRing: $('.wf-wmark .ring'), wmarkStem: $('.wf-wmark .stem'), wmarkArrow: $('.wf-wmark .arrow'),
    lockhint: $('.wf-lockhint'),
  };
  const minimap = createMinimap(ui, ctx, $('.wf-bl'));
  const bigmap = createBigMap(ui, ctx);
  const pause = createPause(ui, ctx);
  const title = createTitle(ui, ctx);
  const touch = createTouch(ui, ctx);
  ui.touchMode = params.get('touch') === '1' || (!capture && isTouchDevice());
  root.classList.toggle('touch', ui.touchMode);

  // ------------------------------------------------------------------ state
  const st = {
    t: 0, slow: 0, areaTimer: 0, areaId: null, districtId: null, area: '', street: '', districtPath: null,
    pendingArea: null, pendingT: 0, bannerSeen: new Map(), bannerT: 0,
    dlg: [], dlgT: 0, dlgCur: null, tipQ: [], tipT: 0, tipCur: null, tutorial: [],
    moneyShown: null, moneyTarget: null, deltaT: 0,
    routeT: 0, routeFor: '', day: 0, lastHours: null, pad: [], frozeSim: false, prevEnabled: true, expectUnlock: false,
    speedShown: 0, speedTxtT: 0, toastQ: [], wmScreen: { x: 0, y: 0 },
  };
  const tmpV = new Vector3(), tmpV2 = new Vector3();
  let screenW = innerWidth, screenH = innerHeight;
  addEventListener('resize', () => {
    screenW = innerWidth;
    screenH = innerHeight;
    minimap.resize();
    if (bigmap.open) bigmap.resize();
  });
  const seenTips = (() => {
    try {
      return new Set(JSON.parse(localStorage.getItem('wfb-tips-v1') || '[]'));
    } catch {
      return new Set();
    }
  })();

  // ------------------------------------------------------------------ helpers
  function playerPose() {
    const v = ctx.vehicles?.current;
    const obj = v?.object || v?.mesh || v?.group;
    const pos = v ? (typeof v.x === 'number' ? v : v.position || obj?.position) : ctx.player?.position;
    // car.yaw shares the player's convention (0 = facing north / -z)
    const heading = v ? v.heading ?? v.yaw ?? obj?.rotation?.y ?? 0 : ctx.player?.heading ?? 0;
    return { x: pos?.x ?? 0, z: pos?.z ?? 0, heading, vehicle: v || null };
  }
  function cameraYaw() {
    const cam = ctx.engine.camera;
    cam.getWorldDirection(tmpV);
    return Math.atan2(-tmpV.x, -tmpV.z);
  }
  ui.progress = createProgress(ctx);
  ui.playerState = () => {
    const p = playerPose();
    return { ...p, area: st.area, areaId: st.areaId, districtId: st.districtId, street: st.street, districtPath: st.districtPath };
  };
  ui.getMoney = () => ctx.missions?.money ?? ui.money;
  ui.weatherState = () => {
    const w = ctx.weather;
    const kind = (w && (w.current || w.type || w.state || w.kind)) || 'clear';
    const night = (ctx.sky?.nightFactor ?? 0) > 0.5;
    const label = { clear: night ? 'Clear night' : 'Clear', cloudy: 'Cloudy', rain: 'Rain', snow: 'Snow', fog: 'Fog' }[kind] || 'Clear';
    const h = ctx.sky?.hours ?? 12;
    let f = w?.temperatureF;
    if (f == null) f = 55 + 7 * Math.cos(((h - 15) / 24) * Math.PI * 2) - (kind === 'rain' ? 5 : kind === 'snow' ? 24 : kind === 'fog' ? 2 : kind === 'cloudy' ? 2 : 0);
    const temp = ui.settings.get('units') === 'metric' ? `${Math.round((f - 32) / 1.8)}°C` : `${Math.round(f)}°F`;
    return { kind, night, label, temp, f };
  };

  // fallback when ctx.props.speedLimitAt is missing: Boston's 25 mph default, 45 on highways
  const LIMITS = { lane: 25, street: 25, avenue: 25, boulevard: 25, highway: 45, bridge: 25 };
  function locate(x, z) {
    let area = null, areaId = null, district = null;
    for (const p of PARKS) {
      if (p.kind !== 'plaza' && pointInPoly(x, z, p.poly)) {
        area = p.name;
        areaId = p.id;
        break;
      }
    }
    for (const d of DISTRICTS) {
      if (pointInPoly(x, z, d.poly)) {
        district = d;
        break;
      }
    }
    if (!district) {
      let bd = 140;
      for (const d of DISTRICTS) {
        const dd = distToPolyEdge(x, z, d.poly);
        if (dd < bd) {
          bd = dd;
          district = d;
        }
      }
    }
    if (!area && district) {
      area = district.name;
      areaId = district.id;
    }
    let street = '', sd = 45, type = '';
    for (const r of ROADS) {
      const d = distToPolyline(x, z, r.pts);
      if (d < sd) {
        sd = d;
        street = r.name;
        type = r.type;
      }
    }
    street = street.replace(/ (Cambridge|Charlestown|Seaport|South)$/, '');
    return { area: area || 'Boston', areaId, district, street, type };
  }

  function resetLocation() {
    el.banner.classList.remove('on');
    st.pendingArea = null;
    updateLocation(true);
  }
  ctx.events.on('view:applied', () => ui.state === 'play' && resetLocation());
  function updateLocation(force) {
    const free = ctx.cameraOverride && !ctx.cameraOverride._title;
    const p = free ? { x: ctx.engine.camera.position.x, z: ctx.engine.camera.position.z } : playerPose();
    // a jump of more than ~80 m between 5 Hz checks is a teleport, not travel
    if (!force && st.lastLocX != null && Math.hypot(p.x - st.lastLocX, p.z - st.lastLocZ) > 80) {
      st.lastLocX = p.x;
      st.lastLocZ = p.z;
      resetLocation();
      return;
    }
    st.lastLocX = p.x;
    st.lastLocZ = p.z;
    const loc = locate(p.x, p.z);
    st.street = loc.street;
    // posted limit: street props own the signs, so read ctx.props.speedLimitAt at the player (or their car),
    // never at a free camera; the road class only stands in when the props system is missing
    const pp = free ? playerPose() : p;
    const posted = ctx.props?.speedLimitAt?.(pp.x, pp.z);
    st.limitMph = typeof posted === 'number' && posted > 0 ? posted : LIMITS[(free ? locate(pp.x, pp.z) : loc).type] || 25;
    if (loc.district?.id !== st.districtId) {
      st.districtId = loc.district?.id || null;
      ui.progress.visitDistrict(st.districtId);
      const md = ui.getMapData();
      st.districtPath = md?.districts.find((d) => d.id === st.districtId)?.path || null;
      if (loc.district && ui.state === 'play') {
        st.selfEmit = true;
        ctx.events.emit('district:enter', loc.district);
        st.selfEmit = false;
      }
    }
    if (loc.areaId !== st.areaId) {
      if (force) {
        st.areaId = loc.areaId;
        st.area = loc.area;
      } else if (st.pendingArea !== loc.areaId) {
        st.pendingArea = loc.areaId;
        st.pendingT = 0;
      } else if (st.pendingT > 0.6) {
        st.areaId = loc.areaId;
        st.area = loc.area;
        showAreaBanner();
      }
    } else st.pendingArea = null;
    minimap.setLocation(st.street ? st.street.toUpperCase() : st.area.toUpperCase(), st.street ? st.area : '');
  }

  function showAreaBanner(forceShow) {
    if (!st.areaId || ui.state !== 'play' || !allowBanner) return;
    const run = ctx.missions?.activeInfo;
    if (run && (run.timeLeft != null || /race|chase|timed/i.test(run.type || ''))) return; // never over a timer or race HUD
    const last = st.bannerSeen.get(st.areaId) || -1e9;
    if (!forceShow && st.t - last < 25) return;
    st.bannerSeen.set(st.areaId, st.t);
    if (Math.abs(ctx.vehicles?.current?.speedMph ?? 0) > 15) {
      ui.toast(st.area, { icon: 'pin', seconds: 2.6 }); // driving: a small corner note, not a title card
      return;
    }
    const info = AREA_INFO[st.areaId] || {};
    ui.banner(st.area, info.tag || '', 'Now entering', info.est);
  }

  // ------------------------------------------------------------------ public API
  ui.setLoading = (p, label) => loading.set(p, label);
  ui.hideLoading = () => loading.hide();
  ui.setHudVisible = (v) => {
    hud.hidden = !v;
    if (v) minimap.resize();
  };

  ui.toast = (text, opts = {}) => {
    const t = frag(`<div class="wf-toast ${opts.kind || ''}"><span class="ic">${ICONS[opts.icon] || ICONS.info}</span><span class="tx">${esc(text)}</span></div>`);
    el.toasts.prepend(t);
    while (el.toasts.children.length > 3) el.toasts.lastElementChild.remove();
    requestAnimationFrame(() => t.classList.add('in'));
    if (capture) t.classList.add('in');
    // timed on the game clock (fixed-step dt), so paused / capture frames behave
    st.toastQ.push({ el: t, left: opts.seconds || 3.2 });
  };
  function tickToasts(dt) {
    for (let i = st.toastQ.length - 1; i >= 0; i--) {
      const q = st.toastQ[i];
      q.left -= dt;
      if (q.left <= 0 && !q.out) {
        q.out = true;
        q.el.classList.remove('in');
        q.el.classList.add('out');
      }
      if (q.left <= -0.4 || !q.el.isConnected) {
        q.el.remove();
        st.toastQ.splice(i, 1);
      }
    }
  }

  // In capture mode (screenshots for critics) transient help/story text is suppressed unless a
  // UI demo explicitly asks for it: ?uidemo=… shows dialogue, ?uidemo=tips also shows tips.
  const demoParam = params.get('uidemo') || '';
  const allowDialogue = !capture || !!demoParam;
  const allowTips = !capture || demoParam.includes('tips');
  const allowBanner = !capture || params.has('banner');
  ui.dialogue = (speaker, text, seconds, opts = {}) => {
    if (!text || !allowDialogue) return;
    const dur = seconds || clamp(1.8 + text.length * 0.055, 2.8, 9);
    st.dlg.push({ speaker: speaker || '', text, dur, phone: !!opts.phone });
    if (!st.dlgCur) nextLine();
  };
  ui.clearDialogue = () => {
    st.dlg.length = 0;
    st.dlgCur = null;
    st.dlgT = 0;
    toggleClass(el.sub, 'on', false);
  };
  function nextLine() {
    const l = st.dlg.shift();
    st.dlgCur = l || null;
    st.dlgT = 0;
    if (!l) {
      toggleClass(el.sub, 'on', false);
      return;
    }
    setText(el.subWho, l.speaker ? `${l.speaker}` : '');
    toggleClass(el.subWho, 'none', !l.speaker);
    toggleClass(el.sub, 'phone', l.phone);
    setText(el.subLine, l.text);
    toggleClass(el.sub, 'on', ui.settings.get('subtitles'));
  }

  ui.objective = (text, opts = {}) => {
    ui.objectiveText = text || '';
    if (opts.target !== undefined) ui.setObjectiveTarget(opts.target);
    if (!text) {
      ui.setObjectiveTarget(null);
      el.obj.classList.remove('on');
      return;
    }
    setText(el.objTtl, opts.title || 'Objective');
    setText(el.objTxt, text);
    el.obj.classList.remove('on');
    void el.obj.offsetWidth;
    el.obj.classList.add('on');
  };
  ui.setObjectiveTarget = (p) => {
    ui.objectiveTarget = p ? { x: p.x, z: p.z, label: p.label || '', person: !!p.person } : null;
    st.routeFor = '';
    bigmap.redraw();
  };
  ui.setWaypoint = (p) => {
    ui.waypoint = p ? { x: p.x, z: p.z } : null;
    st.routeFor = '';
    updateRoute(true);
    ctx.events.emit('waypoint:set', ui.waypoint);
  };
  Object.defineProperty(ui, 'waypointPos', { get: () => ui.waypoint });

  // prompt(key, text, {at:{x,y?,z}}): with `at` the prompt is pinned above that world point (an
  // NPC, a door) and only shown while it is on screen; without it, it sits in a fixed slot well
  // clear of the subtitles.
  ui.prompt = (k, text, opts = {}) => {
    if (!k && !text) {
      toggleClass(el.prompt, 'on', false);
      st.promptKey = null;
      st.promptAt = null;
      return;
    }
    st.promptKey = k;
    st.promptText = text;
    st.promptAt = opts.at ? { x: opts.at.x, y: opts.at.y, z: opts.at.z } : null;

    renderPrompt();
    toggleClass(el.prompt, 'on', true);
  };
  function renderPrompt() {
    const dev = ui.touchMode ? 'touch' : ctx.input?.lastDevice;
    const k = st.promptKey || 'F';
    let glyph;
    if (dev === 'gamepad') glyph = key(PAD_GLYPH[k] || k, `pad ${(PAD_GLYPH[k] || k).toLowerCase()}`);
    else if (dev === 'touch') glyph = `<span class="wf-touchglyph">${/car|drive|vehicle|taxi|ride/i.test(st.promptText || '') ? ICONS.car : ICONS.info}</span>`;
    else glyph = key(k, k.length > 1 ? 'wide' : '');
    const sig = dev + k;
    if (el.promptK._sig !== sig) {
      el.promptK._sig = sig;
      el.promptK.innerHTML = glyph;
    }
    setText(el.promptT, st.promptText || '');
  }

  ui.tip = (id, titleText, html, opts = {}) => {
    if (!allowTips) return;
    if (id && seenTips.has(id) && !opts.force) return;
    st.tipQ.push({ id, title: titleText, html, dur: opts.seconds || 9 });
    if (!st.tipCur) nextTip();
  };
  function nextTip() {
    const t = st.tipQ.shift();
    st.tipCur = t || null;
    st.tipT = 0;
    if (!t) {
      toggleClass(el.tip, 'on', false);
      return;
    }
    setText(el.tipTitle, t.title);
    el.tipBody.innerHTML = t.html;
    el.tip.classList.remove('on');
    void el.tip.offsetWidth;
    el.tip.classList.add('on');
    if (t.id && !capture) {
      seenTips.add(t.id);
      try {
        localStorage.setItem('wfb-tips-v1', JSON.stringify([...seenTips]));
      } catch {
        /* ignore */
      }
    }
  }
  $('.wf-tipcard .x').addEventListener('click', () => nextTip());

  ui.banner = (h, p, pre = 'Now entering', est) => {
    if (!allowBanner) return;
    setText(el.bannerPre, pre);
    setText(el.bannerH, h);
    setText(el.bannerP, est ? `${p}${p ? '  ·  ' : ''}${est}` : p);
    el.banner.classList.remove('on', 'gold');
    void el.banner.offsetWidth;
    el.banner.classList.add('on');
    st.bannerT = 0;
  };
  ui.missionComplete = (h, reward) => {
    ui.banner(h || 'Mission complete', reward ? `+$${fmtMoney(reward)}` : '', 'Mission complete');
    el.banner.classList.add('gold');
  };

  ui.addMapMarker = (id, m) => {
    ui.markers.set(id, { type: m.type || 'marker', name: m.name || '', x: m.x, z: m.z, color: m.color, pri: 3 });
    bigmap.redraw();
  };
  ui.removeMapMarker = (id) => {
    ui.markers.delete(id);
    bigmap.redraw();
  };

  // ------------------------------------------------------------------ modal plumbing
  ui.setModal = (on, kind) => {
    ui.modalOpen = on;
    ui.modalKind = on ? kind : null;
    if (ctx.input) {
      if (on) {
        if (!st.modalInput) {
          st.prevEnabled = ctx.input.enabled;
          st.modalInput = true;
        }
        ctx.input.enabled = false;
        if (document.pointerLockElement) {
          st.expectUnlock = true;
          ctx.input.exitPointerLock();
        }
      } else if (st.modalInput) {
        ctx.input.enabled = st.prevEnabled !== false;
        st.modalInput = false;
        ctx.input.endFrame?.();
      }
    }
    touch.reset();
    touch.show(!on && ui.touchMode && ui.state === 'play');
    toggleClass(hud, 'under-modal', on && kind !== 'title');
  };
  function freeze(on) {
    const eng = ctx.engine;
    if (on) {
      if (!eng.paused) {
        eng.paused = true;
        st.frozeSim = true;
      }
      ctx.events.emit('game:pause');
    } else {
      if (st.frozeSim) {
        eng.paused = false;
        eng._last = performance.now();
        st.frozeSim = false;
      }
      ctx.events.emit('game:resume');
    }
  }
  ui.refreshFrozenFrame = () => {
    if (st.frozeSim) {
      try {
        ctx.engine.advance(0);
      } catch (e) {
        console.error(e);
      }
    }
  };

  ui.openPause = (panel) => {
    if (ui.state !== 'play') return;
    if (bigmap.open) bigmap.hide();
    if (!pause.open) {
      ui.setModal(true, 'pause');
      freeze(true);
      pause.show(panel);
    }
  };
  ui.closePause = (relock) => {
    if (!pause.open) return;
    pause.hide();
    ui.setModal(false);
    freeze(false);
    if (relock === true && !ui.touchMode) ctx.input?.requestPointerLock?.();
  };
  ui.openMap = (fromPause) => {
    if (ui.state !== 'play') return;
    st.mapFromPause = !!fromPause && pause.open;
    if (pause.open) {
      pause.el.classList.add('behind');
    } else {
      ui.setModal(true, 'map');
      freeze(true);
    }
    updateRoute(true);
    bigmap.show();
  };
  ui.closeMap = () => {
    if (!bigmap.open) return;
    bigmap.hide();
    if (st.mapFromPause && pause.open) {
      pause.el.classList.remove('behind');
      pause.refresh();
      ui.nav.focusFirst();
    } else {
      ui.setModal(false);
      freeze(false);
    }
    st.mapFromPause = false;
  };
  ui.returnToTitle = () => {
    if (bigmap.open) bigmap.hide();
    if (pause.open) pause.hide();
    freeze(false);
    ui.prompt(null);
    ui.state = 'title';
    title.show();
  };

  ui.beginPlay = (mode, missionId) => {
    ui.state = 'play';
    ui.setModal(false);
    ui.setHudVisible(true);
    updateLocation(true);
    ctx.events.emit('game:start', { mode, missionId, capture });
    if (mode === 'mission' && missionId) ctx.missions?.start?.(missionId);
    const demo = params.get('uidemo');
    if (demo) runDemo(demo);
    else if (!capture) {
      st.t = 0;
      setTimeout(() => showAreaBanner(true), 1200);
      if (mode !== 'autostart' || !params.has('autostart')) queueTutorial();
    }
  };

  function queueTutorial() {
    const touchy = ui.touchMode;
    ui.tip(
      'move',
      'Getting around',
      touchy
        ? 'Drag the <b>left side</b> of the screen to walk and the <b>right side</b> to look. Tap the bolt to sprint.'
        : `Walk with ${key('W')}${key('A')}${key('S')}${key('D')} and steer the camera with the mouse. Hold ${key('Shift', 'wide')} to sprint, ${key('Space', 'xwide')} to jump.`,
      { seconds: 11 },
    );
    st.tutorial = [
      [16, 'map', 'Your city map', touchy ? 'Tap the map button to open the city map, then tap anywhere to drop a waypoint.' : `Press ${key('M')} for the city map. Click anywhere to drop a waypoint — the blue route will guide you.`],
      [34, 'car', 'Need a ride?', touchy ? 'Walk up to a car and tap the car button to get in.' : `Walk up to a car and press ${key('F')} to get in. ${key('H')} sounds the horn.`],
      [56, 'pause', 'Make it yours', touchy ? 'Tap pause for graphics, audio and control settings.' : `${key('Esc', 'wide')} pauses the game. Graphics, audio and controls live in Settings.`],
    ];
  }

  function runDemo(mode) {
    // everything shown here is read from the mission definitions, so the demo can never contradict the game
    const list = ctx.missions?.list || [];
    const m = list.find((x) => x.autoStart) || list[0];
    const step = m?.steps?.find((x) => typeof x.objective === 'string') || m?.steps?.[0];
    const at = step?.at && typeof step.at === 'object' ? step.at.pos || step.at : null;
    const chapter = Math.max(1, list.filter((x) => (x.tag || 'Story') === 'Story').indexOf(m) + 1);
    ui.objective(typeof step?.objective === 'string' ? step.objective : 'Meet Dot at the bandstand on the Common', {
      target: { ...(at && typeof at.x === 'number' ? { x: at.x, z: at.z } : { x: 160, z: -30 }), label: typeof step?.label === 'string' ? step.label : 'Dot', person: step?.icon === 'person' || !step },
      title: `Chapter ${chapter} · ${m?.title || 'Welcome Home'}`,
    });
    const line = Array.isArray(step?.say?.[0]) ? step.say[0] : null;
    const who = line ? String(line[0]) : 'Dot (on the phone)';
    const phone = /on the phone/i.test(who);
    // the caller is still a block away, so the line comes in over the phone (no NPC prompt on screen)
    const say = () => mode !== 'drive' && ui.dialogue(who.replace(/\s*\(on the phone\)/i, ''), line ? line[1] : 'I’m at the bandstand on the Common, hon.', 30, { phone });
    say();
    ctx.events.on('view:applied', () => !st.dlgCur && say()); // views clear dialogue; keep the demo line
    if (mode !== 'drive') {
      if (mode.includes('tips')) ui.tip(
        'demo-move',
        'Getting around',
        ui.touchMode
          ? 'Drag the <b>left side</b> of the screen to walk and the <b>right side</b> to look around.'
          : `Walk with ${key('W')}${key('A')}${key('S')}${key('D')} and steer the camera with the mouse. Hold ${key('Shift', 'wide')} to sprint, ${key('Space', 'xwide')} to jump.`,
        { seconds: 60, force: true },
      );
    }
    if (mode === 'drive') {
      st.demoSpeed = { speedMph: 34, gear: 3, rpm: 0.58 };
      ui.setWaypoint({ x: -640, z: 200 });
    }
    st.bannerSeen.clear();
    if (params.get('banner') === '1') showAreaBanner(true);
  }

  // ------------------------------------------------------------------ input wiring
  addEventListener('keydown', (e) => {
    if (e.target?.tagName === 'INPUT' && e.target.type !== 'range') return;
    if (bigmap.open) {
      if (bigmap.onKey(e, true)) e.preventDefault();
      return;
    }
    if (ui.nav.active && ui.nav.onKey(e)) return;
    if (ui.state === 'play' && !ui.modalOpen && !e.repeat) {
      if (e.code === 'Escape' || e.code === 'KeyP') {
        e.preventDefault();
        ui.openPause();
      } else if (e.code === 'KeyM') ui.openMap();
    }
  });
  addEventListener('keyup', (e) => bigmap.open && bigmap.onKey(e, false));
  document.addEventListener('pointerlockchange', () => {
    const locked = !!document.pointerLockElement;
    if (locked) return;
    if (st.expectUnlock) {
      st.expectUnlock = false;
      return;
    }
    // Esc while pointer-locked never reaches keydown: treat losing the lock as "pause"
    if (ui.state === 'play' && !ui.modalOpen && !capture) ui.openPause();
  });
  ctx.engine.canvas.addEventListener('click', () => {
    if (ui.state === 'play' && !ui.modalOpen && !ui.touchMode) ctx.input.requestPointerLock();
  });
  ctx.events.on('district:enter', (d) => {
    if (st.selfEmit || !d) return;
    st.areaId = d.id;
    st.area = d.name;
    showAreaBanner(true);
  });
  ctx.events.on('money:changed', (total, delta) => {
    ui.money = total;
    if (delta) {
      setText(el.delta, `${delta > 0 ? '+' : '−'}$${fmtMoney(Math.abs(delta))}`);
      toggleClass(el.delta, 'neg', delta < 0);
      el.delta.classList.remove('on');
      void el.delta.offsetWidth;
      el.delta.classList.add('on');
    }
  });
  ctx.events.on('mission:start', (m) => {
    if (!m) return;
    if (m.objective || m.title) ui.objective(m.objective || m.title, { title: m.title ? `Mission · ${m.title}` : 'Objective', target: m.target });
  });
  ctx.events.on('mission:update', (m) => {
    if (m?.objective) ui.objective(m.objective, { title: m.title ? `Mission · ${m.title}` : undefined, target: m.target });
  });
  ctx.events.on('mission:complete', (m) => {
    ui.progress.missionDone(m?.id);
    ui.objective(null);
    ui.missionComplete(m?.title, m?.reward);
  });
  ctx.events.on('collectible:found', (it) => (ui.progress.found(), ui.toast(`Found: ${it?.name || 'a collectible'}`, { icon: 'trophy', kind: 'gold' })));
  ctx.events.on('player:damage', () => {
    hud.classList.remove('hurt');
    void hud.offsetWidth;
    hud.classList.add('hurt');
  });

  ctx.events.on('game:ready', () => {
    ui.settings.applyAll(); // audio exists now
    mapData = null;
    ui.getMapData();
    minimap.resize();
    const forceMenu = params.get('menu') === '1';
    const panel = params.get('ui');
    if (forceMenu || !params.has('autostart')) {
      ui.state = 'title';
      title.show(['settings', 'controls', 'credits', 'missions'].includes(panel) ? panel : null);
      return;
    }
    ui.beginPlay('autostart');
    if (panel === 'map') ui.openMap();
    else if (panel === 'pause') ui.openPause();
    else if (panel === 'settings' || panel === 'controls') ui.openPause(panel);
  });

  // ------------------------------------------------------------------ per-frame
  function updateRoute(force) {
    const dest = ui.waypoint || ui.objectiveTarget;
    if (!dest) {
      ui.route = null;
      st.routeFor = '';
      return;
    }
    const p = playerPose();
    const key2 = `${dest.x.toFixed(0)},${dest.z.toFixed(0)}`;
    const start = st.routeStart;
    const moved = !start || Math.hypot(start.x - p.x, start.z - p.z) > 35;
    if (!force && key2 === st.routeFor && !moved) return;
    st.routeFor = key2;
    st.routeStart = { x: p.x, z: p.z };
    ui.route = router.route(p.x, p.z, dest.x, dest.z);
  }

  function updateClock() {
    const h = ctx.sky?.hours ?? 12;
    if (st.lastHours != null && h < st.lastHours - 12) st.day++;
    st.lastHours = h;
    const c = fmtClock(h);
    setText(el.time, c.time);
    setText(el.ap, c.ampm);
    const wx = ui.weatherState();
    setText(el.temp, wx.temp.replace(/[FC]$/, ''));
    const sig = wx.kind + (wx.night ? 'n' : 'd');
    if (el.wx._sig !== sig) {
      el.wx._sig = sig;
      el.wx.innerHTML = weatherIcon(wx.kind, wx.night);
    }
    const date = new Date(2026, 9, 17 + st.day);
    setText(el.date, `${DAYS[date.getDay()]} · OCT ${date.getDate()} · ${wx.label.toUpperCase()}`);
  }

  function updateMoney(dt) {
    const target = ui.getMoney();
    if (st.moneyShown == null) st.moneyShown = target;
    if (st.moneyShown !== target) {
      const d = target - st.moneyShown;
      st.moneyShown += Math.sign(d) * Math.max(1, Math.abs(d) * Math.min(1, dt * 6));
      if (Math.abs(target - st.moneyShown) < 1) st.moneyShown = target;
    }
    setText(el.money, fmtMoney(st.moneyShown));
  }

  function updateSpeedo(pose, dt) {
    const v = pose.vehicle;
    const data = v || st.demoSpeed;
    toggleClass(el.speedo, 'on', !!data);
    if (!data) return;
    let mph = data.speedMph ?? (data.speed != null ? data.speed * 2.23694 : 0);
    mph = Math.abs(mph);
    st.speedShown += (mph - st.speedShown) * Math.min(1, (dt || 0.016) * 10);
    const metric = ui.settings.get('units') === 'metric';
    const shown = metric ? st.speedShown * 1.609 : st.speedShown;
    const frac = clamp(st.speedShown / SPEEDO_MAX, 0, 1);
    setStyle(el.speedFill, 'strokeDasharray', `${(frac * 100).toFixed(1)} 100`);
    setStyle(el.needle, 'transform', `rotate(${(-135 + frac * 270).toFixed(1)}deg)`);
    setText(el.speedV, String(Math.round(shown)));
    setText(el.speedU, metric ? 'KM/H' : 'MPH');
    const gear = data.gear === -1 || data.reverse ? 'R' : data.gear === 0 ? 'N' : data.gear != null ? String(data.gear) : 'D';
    setText(el.gear, gear);
    setText(el.carName, data.spec?.label || data.label || '');
    // posted limit from the street class under the car (Boston: 25 unless signed otherwise)
    const lim = metric ? Math.round((st.limitMph || 25) * 1.609 / 5) * 5 : st.limitMph || 25;
    setText(el.limitV, String(lim));
    toggleClass(el.limit, 'over', st.speedShown > (st.limitMph || 25) + 7);
  }

  function updateWorldMarker(pose) {
    const dest = ui.objectiveTarget || ui.waypoint;
    if (!dest || ui.modalOpen) {
      toggleClass(el.wmark, 'on', false);
      return;
    }
    const near = Math.hypot(dest.x - pose.x, dest.z - pose.z);
    // who is it? an NPC objective (gameplay's step icon / talk target) floats above their head with a name tag
    const run = ctx.missions?.active, stp = run?.step;
    const tt = ctx.missions?.talkTarget;
    const person = !!(dest.person || stp?.icon === 'person' || stp?.type === 'talk' || (tt && Math.hypot(tt.x - dest.x, tt.z - dest.z) < 4));
    const wpl = ctx.missions?.waypoint;
    const name = dest.label || (tt && tt.name) || (stp && typeof stp.label === 'string' ? stp.label : '') || (wpl && Math.hypot(wpl.x - dest.x, wpl.z - dest.z) < 2 && typeof wpl.label === 'string' ? wpl.label : '');
    if (near < (person ? 7 : 18)) {
      // within interaction range the prompt and the world itself take over
      toggleClass(el.wmark, 'on', false);
      return;
    }
    const cam = ctx.engine.camera;
    cam.updateMatrixWorld();
    const gy = ctx.world?.groundHeight?.(dest.x, dest.z) ?? 0;
    // the beacon floats above head and car height, tied to the ground by a stem and a ring
    const lift = person ? 2.55 : near < 260 ? 3.4 : 2.2;
    tmpV.set(dest.x, gy, dest.z).project(cam);
    const gxs = (tmpV.x * 0.5 + 0.5) * screenW, gys = (-tmpV.y * 0.5 + 0.5) * screenH;
    tmpV.set(dest.x, gy + lift, dest.z);
    tmpV2.copy(tmpV).applyMatrix4(cam.matrixWorldInverse);
    const behind = tmpV2.z > 0;
    tmpV.project(cam);
    let x = (tmpV.x * 0.5 + 0.5) * screenW, y = (-tmpV.y * 0.5 + 0.5) * screenH;
    if (behind) {
      x = screenW - x;
      y = screenH - y;
    }
    const m = 46;
    const off = behind || x < m || x > screenW - m || y < m || y > screenH - m;
    let ang = 0;
    if (off) {
      const cx = screenW / 2, cy = screenH / 2;
      let dx = x - cx, dy = y - cy;
      if (behind && Math.abs(dy) < 1) dy = 1;
      const sx = (cx - m) / Math.max(1e-3, Math.abs(dx)), sy = (cy - m) / Math.max(1e-3, Math.abs(dy));
      const k = Math.min(sx, sy);
      x = cx + dx * k;
      y = cy + dy * k;
      ang = Math.atan2(dy, dx);
    }
    st.wmPos = wmWorld.set(dest.x, gy + lift, dest.z);
    st.wmScreen.x = x;
    st.wmScreen.y = y;
    // ground anchor: only when the spot itself is on screen, near enough to read and not hidden
    const anchor = !off && !st.wmOcc && near < 240 && gys > y + 8 && gys < screenH;
    toggleClass(el.wmark, 'anch', anchor);
    if (anchor) {
      const ppm = screenH / (2 * near * Math.tan(((cam.fov || 55) * Math.PI) / 360)); // pixels per meter there
      const rw = clamp(ppm * (person ? 1.6 : 3.4), 14, 90), rh = rw * clamp(0.18 + (cam.position.y - gy) / (near + 1) * 2.2, 0.2, 0.6);
      setStyle(el.wmarkStem, 'height', `${Math.max(0, gys - y - 4).toFixed(0)}px`);
      setStyle(el.wmarkRing, 'transform', `translate(${(gxs - x - rw / 2).toFixed(0)}px, ${(gys - y - rh / 2).toFixed(0)}px)`);
      setStyle(el.wmarkRing, 'width', `${rw.toFixed(0)}px`);
      setStyle(el.wmarkRing, 'height', `${rh.toFixed(0)}px`);
    }
    toggleClass(el.wmark, 'on', true);
    toggleClass(el.wmark, 'edge', off);
    toggleClass(el.wmark, 'occ', !off && !!st.wmOcc);
    toggleClass(el.wmark, 'wp', !ui.objectiveTarget);
    toggleClass(el.wmark, 'npc', person);
    setText(el.wmarkNm, person && !off ? name : '');
    setStyle(el.wmark, 'transform', `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`);
    if (off) setStyle(el.wmarkArrow, 'transform', `rotate(${ang.toFixed(3)}rad)`);
    // the objective panel owns the distance; the marker repeats it only when pointing off-screen
    const d = Math.hypot(dest.x - pose.x, dest.z - pose.z);
    setText(el.wmarkD, off ? fmtDistance(d, ui.settings.get('units')) : '');
  }
  // 5 Hz: is the marker's world point hidden behind a building or a vehicle?
  const wmWorld = new Vector3(), occO = new Vector3(), occD = new Vector3();
  function markerOccluded() {
    const phys = ctx.physics, p = st.wmPos;
    if (!phys?.world || !phys.RAPIER || !p || !el.wmark.classList.contains('on')) return false;
    occO.setFromMatrixPosition(ctx.engine.camera.matrixWorld);
    occD.copy(p).sub(occO);
    const len = occD.length();
    if (len < 8) return false;
    occD.divideScalar(len);
    const ray = new phys.RAPIER.Ray({ x: occO.x + occD.x * 3, y: occO.y + occD.y * 3, z: occO.z + occD.z * 3 }, { x: occD.x, y: occD.y, z: occD.z });
    try {
      return !!phys.world.castRay(ray, len - 6, true, undefined, OCC_RAYS);
    } catch {
      return false;
    }
  }
  // race / timed missions: one strong panel (time + checkpoints); clock, cash, district and limit step back
  const fmtRace = (s) => {
    s = Math.max(0, s);
    const m = Math.floor(s / 60), r = s - m * 60;
    return `${m}:${r < 10 ? '0' : ''}${r.toFixed(1)}`;
  };
  function updateRace() {
    const run = ctx.missions?.active, step = run?.step;
    const cps = step?.type === 'checkpoints' && Array.isArray(run?.data?.pts) ? run.data.pts : null;
    const timed = !!run && (!!run.timer || run.raceClock != null || !!cps);
    if (timed !== !!st.racing) {
      st.racing = timed;
      toggleClass(hud, 'racing', timed);
      toggleClass(root, 'racing', timed);
      toggleClass(el.race, 'on', timed);
    }
    if (!timed) return;
    const left = run.timer ? run.timer.left : null;
    setText(el.raceLbl, run.timer ? (run.timer.label && run.timer.label !== 'TIME' ? run.timer.label : 'Time left') : 'Race time');
    setText(el.raceT, fmtRace(left != null ? left : run.raceClock ?? run.t ?? 0));
    toggleClass(el.race, 'warn', left != null && left < 10);
    setText(el.raceGoal, (run.timer && run.timer.goal) || run.raceGoal || '');
    const n = cps ? cps.length : 0, i = cps ? Math.min(n, run.data.i || 0) : 0;
    if (n !== st.raceN) {
      st.raceN = n;
      el.racePips.innerHTML = n && n <= 24 ? Array.from({ length: n }, () => '<i></i>').join('') : '';
    }
    if (i !== st.raceI) {
      st.raceI = i;
      el.racePips.querySelectorAll('i').forEach((p, k) => toggleClass(p, 'on', k < i));
    }
    setText(el.raceCn, n ? `Checkpoint ${Math.min(n, i + 1)} / ${n}` : '');
    toggleClass(el.race, 'nocp', !n);
  }
  function showMedals(seconds) {
    const col = ctx.missions?.collectibles;
    const total = ctx.missions?.counts?.medallions ?? col?.total ?? 0;
    if (!total) return;
    setText(el.medalN, String(col?.found ?? 0));
    setText(el.medalOf, `/ ${total}`);
    st.medalT = Math.max(st.medalT || 0, seconds);
  }
  ctx.events.on('collectible:found', () => {
    showMedals(4.5);
    toggleClass(el.medal, 'pop', false);
    void el.medal.offsetWidth;
    toggleClass(el.medal, 'pop', true);
  });
  // gameplay views can keep the HUD in captures: add `hud: true` to the view in core/views.js (or pass ?uihud=1)
  const forceHud = params.get('uihud') === '1';
  ctx.events.on('view:applied', (v) => (st.viewHud = forceHud || !!v?.hud));

  // 5 Hz: does the beacon sit on top of a nearby car on screen? (fade it instead of painting on the car)
  const carV = new Vector3(), carV2 = new Vector3();
  function markerOverCar() {
    const cars = ctx.traffic?.cars;
    if (!cars?.length || !el.wmark.classList.contains('on') || el.wmark.classList.contains('edge')) return false;
    const cam = ctx.engine.camera;
    const f = screenH / (2 * Math.tan(((cam.fov || 55) * Math.PI) / 360));
    for (const c of cars) {
      const d = Math.hypot(c.x - cam.position.x, c.z - cam.position.z);
      if (d > 80 || d < 2) continue;
      carV.set(c.x, (ctx.world?.groundHeight?.(c.x, c.z) ?? 0) + 0.9, c.z);
      carV2.copy(carV).applyMatrix4(cam.matrixWorldInverse);
      if (carV2.z > -1) continue;
      carV.project(cam);
      const sx = (carV.x * 0.5 + 0.5) * screenW, sy = (-carV.y * 0.5 + 0.5) * screenH;
      const ppm = f / -carV2.z;
      if (Math.abs(st.wmScreen.x - sx) < 2.8 * ppm && Math.abs(st.wmScreen.y - sy) < 1.6 * ppm) return true;
    }
    return false;
  }
  function placePrompt(a) {
    const cam = ctx.engine.camera;
    const gy = a.y ?? (ctx.world?.groundHeight?.(a.x, a.z) ?? 0) + 2.15;
    tmpV.set(a.x, gy, a.z);
    tmpV2.copy(tmpV).applyMatrix4(cam.matrixWorldInverse);
    tmpV.project(cam);
    const x = (tmpV.x * 0.5 + 0.5) * screenW, y = (-tmpV.y * 0.5 + 0.5) * screenH;
    const vis = tmpV2.z < 0 && x > 40 && x < screenW - 40 && y > 40 && y < screenH * 0.8;
    toggleClass(el.prompt, 'hid', !vis);
    if (vis) setStyle(el.prompt, 'transform', `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`);
  }

  function pollPadGameplay() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      if (!pad) continue;
      const prev = st.pad[pad.index] || [];
      const edge = (i) => pad.buttons[i]?.pressed && !prev[i];
      if (edge(9)) ui.openPause();
      else if (edge(8)) ui.openMap();
      st.pad[pad.index] = pad.buttons.map((b) => b.pressed);
    }
  }

  ui.update = (dt) => {
    pumpStills();
    if (st.toastQ.length) tickToasts(dt || 0);
    if (title.active) title.update(dt);
    if (ui.state === 'play' && ui.touchMode) touch.update(!!ctx.vehicles?.current);
  };

  ui.lateUpdate = (dt) => {
    if (ui.state !== 'play' || hud.hidden) {
      if (bigmap.open) bigmap.tick();
      return;
    }
    const free = !!(ctx.cameraOverride && !ctx.cameraOverride._title && !st.viewHud);
    if (free !== !!st.free) {
      st.free = free;
      hud.classList.toggle('freecam', free);
    }
    st.t += dt;
    st.slow += dt;
    updateRace();
    if (st.medalT > 0) st.medalT -= dt;
    toggleClass(el.medal, 'on', st.medalT > 0);
    st.pendingT += dt;
    const pose = playerPose();
    const yaw = cameraYaw();

    // timers: dialogue, tips, banner, tutorial
    if (st.dlgCur && (st.dlgT += dt) > st.dlgCur.dur) nextLine();
    if (st.tipCur && (st.tipT += dt) > st.tipCur.dur) nextTip();
    if (el.banner.classList.contains('on') && (st.bannerT += dt) > 3.4) el.banner.classList.remove('on');
    if (st.tutorial.length && st.t > st.tutorial[0][0] && !st.tipCur) {
      const [, id, tt, html] = st.tutorial.shift();
      ui.tip(id, tt, html, { seconds: 9 });
    }

    // 5 Hz: text, location, route
    if (st.slow > 0.2 || dt === 0) {
      st.slow = 0;
      updateClock();
      updateLocation(false);
      ui.progress.update(0.2, pose.x, pose.z);
      updateRoute(false);
      const dest = ui.objectiveTarget || ui.waypoint;
      const units = ui.settings.get('units');
      if (dest) {
        const d = fmtDistance(Math.hypot(dest.x - pose.x, dest.z - pose.z), units);
        minimap.setDistance(d, ui.objectiveTarget ? 'objective' : 'waypoint');
        setText(el.objDist, ui.objectiveTarget ? d : '');
      } else {
        minimap.setDistance(null);
        setText(el.objDist, '');
      }
      const pl = ctx.player;
      let hp = 1, sta = 1;
      if (pl) {
        const h = pl.health;
        hp = typeof h === 'number' ? h / (pl.maxHealth || 100) : h && h.max ? h.current / h.max : 1;
        const s = pl.stamina;
        sta = typeof s === 'number' ? (s > 1 ? s / (pl.maxStamina || 100) : s) : 1;
      }
      minimap.setBars(hp, sta, !!pose.vehicle);
      if (st.promptKey) renderPrompt();
      st.wmOcc = markerOccluded() || markerOverCar();
      // medallion counter: while one is close, or for a few seconds after a pickup
      const col = ctx.missions?.collectibles;
      const nm = col?.nearest?.();
      if (nm && nm.distance < 32) showMedals(0.6);
      const locked = !!document.pointerLockElement;
      toggleClass(el.lockhint, 'on', !locked && !ui.touchMode && !capture && !ctx.vehicles?.current && st.t > 0.5);
      toggleClass(el.sub, 'size-s', ui.settings.get('subtitleSize') === 'small');
      toggleClass(el.sub, 'size-l', ui.settings.get('subtitleSize') === 'large');
    }
    updateMoney(dt);
    updateSpeedo(pose, dt);
    updateWorldMarker(pose);
    if (st.promptKey) {
      const talk = /^talk\b/i.test(st.promptText || '');
      const tt = talk ? ctx.missions?.talkTarget : null;
      // talk target y is the NPC's feet: float the prompt just above the head
      const at = st.promptAt || (tt && typeof tt.x === 'number' ? { x: tt.x, z: tt.z, y: (typeof tt.y === 'number' ? tt.y : ctx.world?.groundHeight?.(tt.x, tt.z) ?? 0) + 2.1 } : null);
      toggleClass(el.prompt, 'pinned', !!at);
      if (at) placePrompt(at);
      else {
        toggleClass(el.prompt, 'hid', talk); // a talk prompt with no one to talk to stays hidden
        setStyle(el.prompt, 'transform', '');
      }
    }
    const mph = Math.abs(pose.vehicle?.speedMph ?? st.demoSpeed?.speedMph ?? 0);
    minimap.draw(
      {
        x: pose.x, z: pose.z, yaw, heading: pose.heading, dt,
        rotate: ui.settings.get('minimapRotate'),
        range: pose.vehicle || st.demoSpeed ? clamp(160 + mph * 2.6, 160, 340) : 150,
        route: ui.route,
        waypoint: ui.waypoint,
        objective: ui.objectiveTarget,
        markers: ui.markers.size ? [...ui.markers.values()] : null,
      },
      ui.getMapData(),
    );
    if (!capture) pollPadGameplay();
  };

  ui.dispose = () => {
    root.innerHTML = '';
  };
  return ui;
}
