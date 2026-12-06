// Gameplay overlay: mission card, subtitles, interaction prompt, timer, banners, reward feed,
// tutorial hints, fade and menus (shops / T map). Lives in its own layer inside #ui-root.
// The UI agent's ctx.ui.dialogue / objective / prompt are used instead when they exist
// (see missions.js `present*`), everything else here is gameplay-specific.
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import { ICONS } from './icons.js';

const CSS = `
#wfg { position: fixed; inset: 0; pointer-events: none; z-index: 4; font-family: Inter, system-ui, sans-serif; color: #fff;
  --amber: #ffb547; --gold: #f2c14e; --red: #e8473f; --ink: rgba(10,12,18,.62); --line: rgba(255,255,255,.14); }
#wfg * { box-sizing: border-box; }
#wfg .cond { font-family: 'Barlow Condensed', Inter, system-ui, sans-serif; }
#wfg .mission { position: absolute; top: 22px; left: 22px; width: min(400px, 46vw); padding: 13px 16px 13px 18px; border-radius: 12px;
  background: linear-gradient(100deg, rgba(12,14,22,.86), rgba(12,14,22,.68)); backdrop-filter: blur(12px) saturate(1.2); -webkit-backdrop-filter: blur(12px);
  border: 1px solid var(--line); box-shadow: 0 10px 30px rgba(0,0,0,.28); opacity: 0; transform: translateX(-14px); transition: opacity .45s, transform .45s; }
#wfg .mission.on { opacity: 1; transform: none; }
#wfg .mission::before { content: ''; position: absolute; left: 0; top: 12px; bottom: 12px; width: 3px; border-radius: 3px; background: var(--accent, var(--amber)); box-shadow: 0 0 12px var(--accent, var(--amber)); }
#wfg .mission .head { display: flex; align-items: center; gap: 8px; font: 700 12.5px/1 'Barlow Condensed', Inter, sans-serif; letter-spacing: .16em; text-transform: uppercase; color: var(--accent, var(--amber)); }
#wfg .mission .head .title { color: rgba(255,255,255,.92); letter-spacing: .1em; }
#wfg .mission .head .sep { width: 4px; height: 4px; border-radius: 50%; background: rgba(255,255,255,.4); }
#wfg .mission .obj { display: flex; align-items: flex-start; gap: 10px; margin-top: 9px; font: 600 17px/1.32 Inter, sans-serif; text-shadow: 0 1px 2px rgba(0,0,0,.4); }
#wfg .mission .obj .dia { flex: none; width: 10px; height: 10px; margin-top: 6px; transform: rotate(45deg); background: var(--accent, var(--amber)); box-shadow: 0 0 10px var(--accent, var(--amber)); border-radius: 2px; }
#wfg .mission .obj .txt { flex: 1; }
#wfg .mission .obj .dist { flex: none; font: 700 17px/1.32 'Barlow Condensed', sans-serif; color: rgba(255,255,255,.75); letter-spacing: .04em; margin-left: 6px; }
#wfg .mission .sub { margin: 6px 0 0 20px; font: 500 13px/1.35 Inter, sans-serif; color: rgba(255,255,255,.68); }
#wfg .mission .sub:empty { display: none; }
#wfg .mission .pips { display: flex; gap: 5px; margin: 10px 0 0 20px; }
#wfg .mission .pips i { width: 18px; height: 3px; border-radius: 2px; background: rgba(255,255,255,.2); }
#wfg .mission .pips i.done { background: var(--accent, var(--amber)); }
#wfg .mission .pips i.cur { background: rgba(255,255,255,.85); }
#wfg .mission .meter { margin: 10px 0 0 20px; height: 5px; border-radius: 3px; background: rgba(255,255,255,.14); overflow: hidden; display: none; }
#wfg .mission .meter i { display: block; height: 100%; width: 0; background: linear-gradient(90deg, #7be08a, #f2c14e 60%, #e8473f); transition: width .25s; }
#wfg .mission .meterlbl { margin: 5px 0 0 20px; font: 600 11px/1 'Barlow Condensed', sans-serif; letter-spacing: .14em; color: rgba(255,255,255,.6); display: none; }

#wfg .subs { position: absolute; left: 50%; bottom: clamp(64px, 10vh, 96px); transform: translateX(-50%); width: min(640px, 50vw); text-align: center; opacity: 0; transition: opacity .3s; }
#wfg .subs.on { opacity: 1; }
#wfg .subs .box { display: inline-block; padding: 10px 18px 11px; border-radius: 12px; background: rgba(8,10,16,.5); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); }
#wfg .subs .who { display: inline-flex; align-items: center; gap: 7px; margin-right: 8px; font: 700 15px/1 'Barlow Condensed', sans-serif; letter-spacing: .12em; text-transform: uppercase; color: var(--spk, var(--amber)); vertical-align: 1px; }
#wfg .subs .av { width: 22px; height: 22px; border-radius: 50%; display: inline-grid; place-items: center; font: 700 13px/1 'Barlow Condensed', sans-serif; letter-spacing: 0; color: #111; background: var(--spk, var(--amber)); box-shadow: 0 0 0 2px rgba(255,255,255,.18); }
#wfg .subs .line { font: 500 clamp(16px, 1.55vw, 20px)/1.45 Inter, sans-serif; color: #fff; text-shadow: 0 1px 3px rgba(0,0,0,.65); }

#wfg .prompt { position: absolute; left: 50%; bottom: clamp(118px, 18vh, 168px); transform: translate(-50%, 8px); display: flex; align-items: center; gap: 10px; padding: 7px 14px 7px 8px; border-radius: 999px;
  background: rgba(10,12,18,.66); border: 1px solid var(--line); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); font: 600 15px/1 Inter, sans-serif; opacity: 0; transition: opacity .2s, transform .2s; white-space: nowrap; }
#wfg .prompt.on { opacity: 1; transform: translate(-50%, 0); }
#wfg kbd { display: inline-grid; place-items: center; min-width: 28px; height: 28px; padding: 0 7px; border-radius: 7px; background: linear-gradient(#fdfdfd, #d9dce3); color: #15171d; font: 700 14px/1 Inter, sans-serif; box-shadow: 0 2px 0 #8b8f99, 0 3px 8px rgba(0,0,0,.35); }

#wfg .timer { position: absolute; top: 12px; left: 50%; transform: translateX(-50%); text-align: center; opacity: 0; transition: opacity .3s; }
#wfg .timer.on { opacity: 1; }
#wfg .cond { position: absolute; top: 24px; left: 50%; transform: translateX(-50%); width: 240px; text-align: center; display: none; }
#wfg .cond.on { display: block; }
#wfg .timer.on ~ .cond { top: 96px; }
#wfg .cond .lbl { font: 700 12px/1 'Barlow Condensed', sans-serif; letter-spacing: .26em; color: #fff; text-shadow: 0 1px 6px rgba(0,0,0,.7); margin-bottom: 6px; }
#wfg .cond .bar { height: 7px; border-radius: 4px; background: rgba(10,14,24,.6); box-shadow: 0 0 0 1px rgba(255,255,255,.18); overflow: hidden; }
#wfg .cond .bar i { display: block; height: 100%; width: 100%; background: linear-gradient(90deg, #ff6b5b, #ffd27a 45%, #8ee07a); background-size: 240px 100%; transition: width .3s; }
#wfg .timer .lbl { font: 700 13px/1 'Barlow Condensed', sans-serif; letter-spacing: .28em; color: #fff; text-shadow: 0 1px 6px rgba(0,0,0,.6); }
#wfg .timer .goal { text-shadow: 0 1px 2px rgba(0,0,0,.95), 0 0 10px rgba(0,0,0,.7); }
#wfg .timer .val { font: 700 42px/1 'Barlow Condensed', sans-serif; letter-spacing: .02em; text-shadow: 0 2px 12px rgba(0,0,0,.45); font-variant-numeric: tabular-nums; }
#wfg .timer.warn .val { color: var(--red); animation: wfgPulse 1s infinite; }
#wfg .timer .goal { margin-top: 2px; font: 600 13px/1 'Barlow Condensed', sans-serif; letter-spacing: .1em; color: var(--gold); }
@keyframes wfgPulse { 50% { opacity: .55; } }

#wfg .banner { position: absolute; left: 0; right: 0; top: 30%; text-align: center; opacity: 0; transform: scale(1.06); transition: opacity .5s, transform .6s cubic-bezier(.2,.9,.2,1); }
#wfg .banner.on { opacity: 1; transform: none; }
#wfg .banner .band { display: inline-block; padding: 16px 70px 18px; background: linear-gradient(90deg, transparent, rgba(8,10,16,.72) 18%, rgba(8,10,16,.72) 82%, transparent); }
#wfg .banner .kicker { font: 700 14px/1 'Barlow Condensed', sans-serif; letter-spacing: .32em; color: var(--gold); }
#wfg .banner .big { font: 700 clamp(40px, 6vw, 72px)/1 'Barlow Condensed', sans-serif; letter-spacing: .04em; text-transform: uppercase; margin-top: 8px; text-shadow: 0 3px 20px rgba(0,0,0,.4); }
#wfg .banner.fail .kicker { color: #ff8a80; }
#wfg .banner.fail .big { color: var(--red); }
#wfg .banner .small { margin-top: 10px; font: 500 16px/1.3 Inter, sans-serif; color: rgba(255,255,255,.85); }
#wfg .banner .reward { margin-top: 10px; font: 700 30px/1 'Barlow Condensed', sans-serif; color: #8ef0a0; letter-spacing: .04em; }
#wfg .banner .rule { width: 220px; height: 2px; margin: 12px auto 0; background: linear-gradient(90deg, transparent, var(--gold), transparent); }
#wfg .banner.fail .rule { background: linear-gradient(90deg, transparent, var(--red), transparent); }

#wfg .feed { position: absolute; right: 22px; top: 112px; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
#wfg .feed .it { display: flex; align-items: center; gap: 10px; padding: 8px 14px 8px 10px; border-radius: 10px; background: rgba(10,12,18,.62); border: 1px solid var(--line);
  backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); animation: wfgIn .35s cubic-bezier(.2,.9,.2,1); transition: opacity .5s, transform .5s; max-width: 340px; }
#wfg .feed .it.out { opacity: 0; transform: translateX(20px); }
#wfg .feed .ic { flex: none; width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; background: var(--c, var(--amber)); color: #121318; }
#wfg .feed .ic svg { width: 18px; height: 18px; }
#wfg .feed .tx { font: 600 14px/1.25 Inter, sans-serif; }
#wfg .feed .tx small { display: block; font: 500 12px/1.25 Inter, sans-serif; color: rgba(255,255,255,.65); }
#wfg .feed .amt { font: 700 20px/1 'Barlow Condensed', sans-serif; color: #8ef0a0; margin-left: 6px; }
#wfg .feed .amt.neg { color: #ff9b8f; }
@keyframes wfgIn { from { opacity: 0; transform: translateX(24px); } }

#wfg .hint { position: absolute; left: 22px; top: 150px; width: min(330px, 44vw); padding: 12px 14px; border-radius: 12px; background: rgba(10,12,18,.66); border: 1px solid var(--line);
  backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); opacity: 0; transform: translateY(-6px); transition: opacity .35s, transform .35s; }
#wfg .hint.on { opacity: 1; transform: none; }
#wfg .hint .h { font: 700 12.5px/1 'Barlow Condensed', sans-serif; letter-spacing: .16em; text-transform: uppercase; color: #7fd1ff; display: flex; gap: 7px; align-items: center; }
#wfg .hint .b { margin-top: 8px; font: 500 14px/1.65 Inter, sans-serif; color: rgba(255,255,255,.9); }
#wfg .hint kbd { min-width: 24px; height: 23px; font-size: 12px; margin: 0 1px; }

#wfg .fade { position: absolute; inset: 0; background: #05060a; opacity: 0; }
#wfg .fade .cap { position: absolute; left: 0; right: 0; top: 46%; text-align: center; font: 700 22px/1 'Barlow Condensed', sans-serif; letter-spacing: .2em; text-transform: uppercase; color: rgba(255,255,255,.85); }

#wfg .markers { position: absolute; inset: 0; overflow: hidden; }
#wfg .mk { position: absolute; left: 0; top: 0; will-change: transform; display: flex; flex-direction: column; align-items: center; transition: opacity .25s; }
#wfg .mk .badge { width: 38px; height: 38px; border-radius: 50%; display: grid; place-items: center; background: radial-gradient(circle at 35% 30%, color-mix(in srgb, var(--c) 80%, white), var(--c));
  color: #14151a; box-shadow: 0 0 0 3px rgba(255,255,255,.9), 0 0 18px var(--c), 0 4px 12px rgba(0,0,0,.45); }
#wfg .mk .badge svg { width: 22px; height: 22px; }
#wfg .mk .tip { width: 0; height: 0; border-left: 6px solid transparent; border-right: 6px solid transparent; border-top: 8px solid rgba(255,255,255,.9); margin-top: 2px; }
#wfg .mk.nt { width: 120px; pointer-events: none; transition: opacity .3s; }
#wfg .mk.nt .ntl { padding: 3px 10px 2px; border-radius: 4px; background: rgba(12,14,20,.62); border-bottom: 2px solid var(--c); font: 700 15px/1.1 'Barlow Condensed', sans-serif; letter-spacing: .1em; text-transform: uppercase; color: #fff; white-space: nowrap; }
#wfg .mk.nt .ntd { width: 7px; height: 7px; margin-top: 4px; background: var(--c); transform: rotate(45deg); box-shadow: 0 0 6px var(--c); }
#wfg .mk .lbl { margin-top: 4px; padding: 3px 8px; border-radius: 6px; background: rgba(10,12,18,.7); font: 700 13px/1 'Barlow Condensed', sans-serif; letter-spacing: .06em; white-space: nowrap; text-shadow: none; }
#wfg .mk .lbl b { color: var(--c); font-weight: 700; margin-right: 5px; text-transform: uppercase; letter-spacing: .1em; }
#wfg .mk.small .badge { width: 26px; height: 26px; box-shadow: 0 0 0 2px rgba(255,255,255,.85), 0 0 10px var(--c), 0 3px 8px rgba(0,0,0,.4); }
#wfg .mk.small .badge svg { width: 15px; height: 15px; }
#wfg .mk.small .tip { display: none; }
#wfg .mk.edge .tip { display: none; }
#wfg .mk .arrow { position: absolute; left: 50%; top: 19px; width: 0; height: 0; margin-left: -7px; border-left: 7px solid transparent; border-right: 7px solid transparent; border-bottom: 11px solid var(--c); transform-origin: 7px 0; display: none; filter: drop-shadow(0 0 4px rgba(0,0,0,.6)); }
#wfg .mk.edge .arrow { display: block; }

#wfg .modal { position: absolute; inset: 0; display: none; place-items: center; pointer-events: auto; background: radial-gradient(ellipse at center, rgba(5,6,10,.35), rgba(5,6,10,.7)); }
#wfg .modal.on { display: grid; }
#wfg .modal .panel { width: min(520px, 92vw); max-height: 82vh; overflow: auto; border-radius: 16px; background: linear-gradient(160deg, rgba(22,24,34,.96), rgba(12,13,20,.96)); border: 1px solid var(--line); box-shadow: 0 30px 80px rgba(0,0,0,.5); }
#wfg .modal .top { padding: 18px 22px 14px; border-bottom: 1px solid var(--line); display: flex; align-items: center; gap: 14px; }
#wfg .modal .top .ic { width: 44px; height: 44px; border-radius: 12px; display: grid; place-items: center; background: var(--c, var(--amber)); color: #121318; flex: none; }
#wfg .modal .top .ic svg { width: 26px; height: 26px; }
#wfg .modal .top h2 { margin: 0; font: 700 28px/1 'Barlow Condensed', sans-serif; letter-spacing: .03em; }
#wfg .modal .top p { margin: 4px 0 0; font: 500 13px/1.3 Inter, sans-serif; color: rgba(255,255,255,.62); }
#wfg .modal ul { list-style: none; margin: 0; padding: 8px; }
#wfg .modal li { display: flex; align-items: center; gap: 12px; padding: 11px 14px; border-radius: 10px; cursor: pointer; }
#wfg .modal li.sel { background: rgba(255,255,255,.09); box-shadow: inset 3px 0 0 var(--c, var(--amber)); }
#wfg .modal li.dis { opacity: .4; cursor: default; }
#wfg .modal li .nm { flex: 1; font: 600 16px/1.2 Inter, sans-serif; }
#wfg .modal li .nm small { display: block; margin-top: 3px; font: 500 12.5px/1.3 Inter, sans-serif; color: rgba(255,255,255,.58); }
#wfg .modal li .pr { font: 700 20px/1 'Barlow Condensed', sans-serif; color: var(--gold); }
#wfg .modal li .dots { display: flex; gap: 3px; width: 26px; flex: none; }
#wfg .modal li .dots i { width: 10px; height: 10px; border-radius: 50%; }
#wfg .modal .foot { padding: 12px 22px 16px; border-top: 1px solid var(--line); display: flex; gap: 18px; font: 500 12.5px/1 Inter, sans-serif; color: rgba(255,255,255,.65); align-items: center; }
#wfg .modal .foot kbd { min-width: 22px; height: 22px; font-size: 11px; margin-right: 5px; }
#wfg .modal .foot .wallet { margin-left: auto; font: 700 18px/1 'Barlow Condensed', sans-serif; color: #8ef0a0; }

#wfg.capture *, #wfg.capture { transition: none !important; animation: none !important; }
@media (max-width: 720px) {
  #wfg .subs { width: 72vw; bottom: 24vh; }
  #wfg .subs .line { font-size: 14px; }
  #wfg .mission { top: 10px; left: 10px; padding: 10px 12px 10px 14px; width: min(320px, 62vw); }
  #wfg .mission .obj { font-size: 14px; }
  #wfg .feed { top: 84px; right: 10px; }
  #wfg .hint { top: 118px; left: 10px; }
  #wfg .timer .val { font-size: 36px; }
}
`;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/** Inline key markup: "Press [F] to order" -> kbd chips. */
export const keys = (s) => esc(s).replace(/\[([^\]]{1,10})\]/g, '<kbd>$1</kbd>');

export function createHud(ctx) {
  const host = document.getElementById('ui-root') || document.body;
  const root = document.createElement('div');
  root.id = 'wfg';
  if (ctx.params?.has?.('capture')) root.classList.add('capture');
  root.innerHTML = `<style>${CSS}</style>
    <div class="markers"></div>
    <div class="mission"><div class="head"><span class="tag"></span><span class="sep"></span><span class="title"></span></div>
      <div class="obj"><i class="dia"></i><span class="txt"></span><span class="dist"></span></div><div class="sub"></div>
      <div class="meter"><i></i></div><div class="meterlbl"></div><div class="pips"></div></div>
    <div class="hint"><div class="h"></div><div class="b"></div></div>
    <div class="timer"><div class="lbl cond">TIME</div><div class="val">0:00.0</div><div class="goal"></div></div>
    <div class="cond"><div class="lbl"></div><div class="bar"><i></i></div></div>
    <div class="feed"></div>
    <div class="prompt"><kbd>F</kbd><span></span></div>
    <div class="subs"><div class="box"><span class="who"><i class="av"></i><span class="nm"></span></span><span class="line"></span></div></div>
    <div class="banner"><div class="band"><div class="kicker"></div><div class="big"></div><div class="small"></div><div class="reward"></div><div class="rule"></div></div></div>
    <div class="modal"><div class="panel"><div class="top"><div class="ic"></div><div><h2></h2><p></p></div></div><ul></ul>
      <div class="foot"><span><kbd>↑</kbd><kbd>↓</kbd>Choose</span><span><kbd>F</kbd>Select</span><span><kbd>Esc</kbd>Close</span><span class="wallet"></span></div></div></div>
    <div class="fade"><div class="cap"></div></div>`;
  host.appendChild(root);
  const $ = (s) => root.querySelector(s);
  const el = {
    mission: $('.mission'), tag: $('.mission .tag'), title: $('.mission .title'), obj: $('.mission .txt'), dist: $('.mission .dist'), sub: $('.mission .sub'),
    pips: $('.mission .pips'), meter: $('.mission .meter'), meterBar: $('.mission .meter i'), meterLbl: $('.mission .meterlbl'),
    hint: $('.hint'), hintH: $('.hint .h'), hintB: $('.hint .b'),
    timer: $('.timer'), timerLbl: $('.timer .lbl'), timerVal: $('.timer .val'), timerGoal: $('.timer .goal'),
    feed: $('.feed'), prompt: $('.prompt'), promptKey: $('.prompt kbd'), promptTxt: $('.prompt span'),
    subs: $('.subs'), who: $('.subs .who'), av: $('.subs .av'), nm: $('.subs .nm'), line: $('.subs .line'),
    banner: $('.banner'), kicker: $('.banner .kicker'), big: $('.banner .big'), small: $('.banner .small'), reward: $('.banner .reward'),
    modal: $('.modal'), mIc: $('.modal .ic'), mTitle: $('.modal h2'), mSub: $('.modal p'), mList: $('.modal ul'), mWallet: $('.modal .wallet'),
    fade: $('.fade'), fadeCap: $('.fade .cap'), markers: $('.markers'),
    cond: $('.cond'), condLbl: $('.cond .lbl'), condBar: $('.cond .bar i'),
  };
  // When the UI layer (ctx.ui) provides a presenter we hand content to it instead of drawing a
  // second overlay: objective card, subtitles, prompt, toasts, tips and banners. This module keeps
  // what the UI does not have: race timer, cargo meter, countdown, menus, fades and world markers.
  const U = (fn) => (typeof ctx.ui?.[fn] === 'function' ? ctx.ui : null);
  const plain = (s) => String(s || '').replace(/\[([^\]]{1,10})\]/g, '$1');
  const TOAST_ICON = { money: 'cash', medallion: 'trophy', trophy: 'trophy', coffee: 'coffee', food: 'coffee', pin: 'pin', flag: 'flag', landmark: 'flag', car: 'car', taxi: 'car', star: 'target', tstation: 'map', duck: 'horn', bell: 'info', info: 'info' };
  const uiKeys = (s) => esc(s).replace(/\[([^\]]{1,10})\]/g, '<kbd class="wf-key">$1</kbd>');
  const TIP_IDS = { 'Getting around': 'move', Driving: 'car' };
  let uiObjKey = '', uiPrompt = '';

  let subT = 0, promptOn = false, bannerT = 0, hintT = 0;
  let fade = { v: 0, to: 0, speed: 0, done: null };
  let menu = null;
  let lastObjKey = '';

  const hud = {
    root,
    markerLayer: el.markers,
    // ---- mission card --------------------------------------------------------
    mission(info) {
      const ui = U('objective');
      if (ui) {
        el.mission.classList.remove('on');
        hud.condition(info?.meter, info?.meterLabel);
        const text = info ? plain(info.objective) + (info.sub ? ` — ${plain(info.sub)}` : '') : '';
        const title = info ? `${info.tag || 'Story'} · ${info.title || ''}` : '';
        const key = `${title}|${text}`;
        if (key === uiObjKey) return;
        uiObjKey = key;
        ui.objective(text || null, text ? { title } : {});
        if (!text) {
          // ui.objective(null) hides via a cached toggleClass that can miss a card shown by a direct
          // classList.add (objective → clear → objective → clear); make sure the card really hides.
          const card = document.querySelector('.wf-obj');
          if (card) {
            card.classList.remove('on');
            card._wfc_on = false;
          }
        }
        return;
      }
      if (!info) {
        el.mission.classList.remove('on');
        lastObjKey = '';
        return;
      }
      el.mission.style.setProperty('--accent', info.color || '#ffb547');
      el.tag.textContent = info.tag || 'Story';
      el.title.textContent = info.title || '';
      const key = `${info.objective}|${info.sub || ''}`;
      if (key !== lastObjKey) {
        el.obj.innerHTML = keys(info.objective || '');
        el.sub.innerHTML = keys(info.sub || '');
        lastObjKey = key;
      }
      el.dist.textContent = info.distance || '';
      const n = info.steps || 0;
      if (el.pips.childElementCount !== n) el.pips.innerHTML = '<i></i>'.repeat(n);
      for (let i = 0; i < n; i++) el.pips.children[i].className = i < info.step ? 'done' : i === info.step ? 'cur' : '';
      const showMeter = info.meter != null;
      el.meter.style.display = el.meterLbl.style.display = showMeter ? 'block' : 'none';
      if (showMeter) {
        el.meterBar.style.width = `${Math.round(Math.min(1, info.meter) * 100)}%`;
        el.meterLbl.textContent = info.meterLabel || '';
      }
      el.mission.classList.add('on');
    },
    /** Cargo / passenger condition bar (0..1) shown under the timer; null hides it. */
    condition(v, label = '') {
      if (v == null) return el.cond.classList.remove('on');
      el.cond.classList.add('on');
      el.condLbl.textContent = label || 'CONDITION';
      el.condBar.style.width = `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`;
    },
    distance(text) {
      if (el.dist.textContent !== text) el.dist.textContent = text;
    },
    // ---- subtitles -----------------------------------------------------------
    subtitle(speaker, text, seconds = 4, color = '#ffb547') {
      // hand lines to the UI only if it can also clear them (fail/retry, skips, views)
      if (U('dialogue') && U('clearDialogue')) return ctx.ui.dialogue(speaker, text, seconds);
      el.subs.style.setProperty('--spk', color);
      el.who.style.display = speaker ? '' : 'none';
      el.av.textContent = (speaker || '?').trim()[0].toUpperCase();
      el.nm.textContent = speaker || '';
      el.line.textContent = text;
      el.subs.classList.add('on');
      subT = seconds;
    },
    clearSubtitle() {
      ctx.ui?.clearDialogue?.();
      subT = 0;
      el.subs.classList.remove('on');
    },
    // ---- prompt --------------------------------------------------------------
    prompt(key, text, at) {
      if (U('prompt')) {
        const sig = key || text ? `${key}|${text}|${at ? `${at.x.toFixed(1)},${at.z.toFixed(1)}` : ''}` : '';
        if (sig !== uiPrompt) {
          uiPrompt = sig;
          ctx.ui.prompt(key || null, text || null, at ? { at } : {});
        }
        return;
      }
      if (!key && !text) {
        if (promptOn) el.prompt.classList.remove('on');
        promptOn = false;
        return;
      }
      if (el.promptKey.textContent !== key) el.promptKey.textContent = key;
      if (el.promptTxt.textContent !== text) el.promptTxt.textContent = text;
      if (!promptOn) el.prompt.classList.add('on');
      promptOn = true;
    },
    // ---- timer ---------------------------------------------------------------
    timer(state) {
      if (!state) return el.timer.classList.remove('on');
      el.timer.classList.add('on');
      el.timerLbl.textContent = state.label || 'TIME';
      el.timerVal.textContent = state.text;
      el.timer.classList.toggle('warn', !!state.warn);
      el.timerGoal.textContent = state.goal || '';
    },
    // ---- banner --------------------------------------------------------------
    banner({ kind = 'complete', kicker = '', title = '', small = '', reward = '', seconds = 4.5 }) {
      if (kind !== 'count' && U('banner')) {
        if (kind === 'complete' && U('missionComplete')) ctx.ui.missionComplete(title, Number(String(reward).replace(/[^0-9.]/g, '')) || 0);
        else ctx.ui.banner(title, plain(small), kind === 'fail' ? 'Mission failed' : kicker.charAt(0) + kicker.slice(1).toLowerCase());
        if (kind === 'complete' && small) hud.feed({ text: plain(small), icon: 'trophy', color: '#ffd27a' });
        return;
      }
      el.banner.className = `banner ${kind}`;
      el.kicker.textContent = kicker;
      el.big.textContent = title;
      el.small.innerHTML = keys(small);
      el.reward.textContent = reward;
      el.reward.style.display = reward ? '' : 'none';
      void el.banner.offsetWidth;
      el.banner.classList.add('on');
      bannerT = seconds;
    },
    clearBanner() {
      bannerT = 0;
      el.banner.classList.remove('on');
    },
    // ---- reward feed ---------------------------------------------------------
    feed({ text, sub = '', amount = 0, icon = 'star', color = '#ffb547', seconds = 4.5 }) {
      if (U('toast')) return ctx.ui.toast(sub ? `${text} · ${sub}` : text, { icon: TOAST_ICON[icon] || 'info', kind: /trophy|medallion|landmark/.test(icon) ? 'gold' : '', seconds: Math.min(seconds, 6) });
      const it = document.createElement('div');
      it.className = 'it';
      it.style.setProperty('--c', color);
      it.innerHTML = `<span class="ic">${ICONS[icon] || ICONS.star}</span><span class="tx">${esc(text)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>${
        amount ? `<span class="amt ${amount < 0 ? 'neg' : ''}">${amount > 0 ? '+' : '−'}$${Math.abs(Math.round(amount)).toLocaleString('en-US')}</span>` : ''
      }`;
      it._t = seconds;
      el.feed.appendChild(it);
      while (el.feed.childElementCount > 4) el.feed.firstElementChild.remove();
    },
    // ---- tutorial hint -------------------------------------------------------
    hint(title, body, seconds = 9, force = false) {
      if (U('tip')) {
        // share ids with the UI's own tutorial so each tip shows once per player
        const id = TIP_IDS[title] || `gp-${String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
        if (title) ctx.ui.tip(id, title, uiKeys(body), { seconds, force });
        return;
      }
      if (!title) {
        hintT = 0;
        el.hint.classList.remove('on');
        return;
      }
      el.hintH.innerHTML = `${ICONS.info}<span>${esc(title)}</span>`;
      el.hintH.querySelector('svg').setAttribute('width', '15');
      el.hintB.innerHTML = keys(body);
      el.hint.classList.add('on');
      hintT = seconds;
    },
    // ---- fade ----------------------------------------------------------------
    fadeTo(v, seconds = 0.5, caption = '', done = null) {
      fade = { v: fade.v, to: v, speed: seconds > 0 ? 1 / seconds : 1e9, done };
      el.fadeCap.textContent = caption;
      if (seconds <= 0) hud.update(0);
    },
    get fadeValue() {
      return fade.v;
    },
    // ---- menus ---------------------------------------------------------------
    openMenu(opts) {
      menu = { ...opts, sel: Math.max(0, opts.items.findIndex((i) => !i.disabled)) };
      el.modal.style.setProperty('--c', opts.color || '#ffb547');
      el.mIc.innerHTML = ICONS[opts.icon] || ICONS.star;
      el.mTitle.textContent = opts.title;
      el.mSub.textContent = opts.subtitle || '';
      el.mWallet.textContent = opts.wallet || '';
      el.mList.innerHTML = opts.items
        .map((it, i) => `<li data-i="${i}" class="${it.disabled ? 'dis' : ''}">${it.dots ? `<span class="dots">${it.dots.map((c) => `<i style="background:${c}"></i>`).join('')}</span>` : ''}<span class="nm">${esc(it.label)}${
          it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span><span class="pr">${esc(it.price || '')}</span></li>`)
        .join('');
      el.modal.classList.add('on');
      hud.menuOpen = true;
      menu.prevInput = ctx.input ? ctx.input.enabled : true;
      if (ctx.input) ctx.input.enabled = false;
      if (ctx.ui) {
        menu.prevModal = ctx.ui.modalOpen;
        ctx.ui.modalOpen = true;
      }
      ctx.input?.exitPointerLock?.();
      renderSel();
    },
    closeMenu(silent = false) {
      if (!menu) return;
      const m = menu;
      menu = null;
      el.modal.classList.remove('on');
      hud.menuOpen = false;
      if (ctx.input) ctx.input.enabled = m.prevInput !== false;
      if (ctx.ui) ctx.ui.modalOpen = !!m.prevModal;
      if (!silent) m.onClose?.();
    },
    menuOpen: false,
    // ---- per-frame -----------------------------------------------------------
    update(dt) {
      if (subT > 0 && (subT -= dt) <= 0) el.subs.classList.remove('on');
      if (bannerT > 0 && (bannerT -= dt) <= 0) el.banner.classList.remove('on');
      if (hintT > 0 && (hintT -= dt) <= 0) el.hint.classList.remove('on');
      for (const it of el.feed.children) {
        if (it._t > 0 && (it._t -= dt) <= 0) {
          it.classList.add('out');
          it._t = -1;
          setTimeout(() => it.remove(), 520);
        }
      }
      if (fade.v !== fade.to) {
        const step = fade.speed * (dt || 0);
        fade.v = fade.to > fade.v ? Math.min(fade.to, fade.v + step) : Math.max(fade.to, fade.v - step);
        if (fade.speed >= 1e9) fade.v = fade.to;
        el.fade.style.opacity = fade.v;
        el.fade.style.pointerEvents = fade.v > 0.5 ? 'auto' : 'none';
        if (fade.v === fade.to && fade.done) {
          const d = fade.done;
          fade.done = null;
          d();
        }
      }
    },
    dispose() {
      hud.closeMenu(true);
      root.remove();
      removeEventListener('keydown', onKey, true);
    },
  };

  function renderSel() {
    if (!menu) return;
    [...el.mList.children].forEach((li, i) => li.classList.toggle('sel', i === menu.sel));
    el.mList.children[menu.sel]?.scrollIntoView?.({ block: 'nearest' });
  }
  function choose(i) {
    if (!menu) return;
    const it = menu.items[i];
    if (!it || it.disabled) {
      ctx.audio?.play?.('deny');
      return;
    }
    ctx.audio?.play?.('click');
    const m = menu;
    if (m.keepOpen) m.onSelect?.(i, it);
    else {
      hud.closeMenu(true);
      m.onSelect?.(i, it);
    }
  }
  function move(d) {
    if (!menu) return;
    const n = menu.items.length;
    for (let k = 1; k <= n; k++) {
      const j = (menu.sel + d * k + n * 4) % n;
      if (!menu.items[j].disabled) {
        menu.sel = j;
        break;
      }
    }
    ctx.audio?.play?.('hover');
    renderSel();
  }
  function onKey(e) {
    if (!menu) return;
    const c = e.code;
    if (c === 'ArrowUp' || c === 'KeyW') move(-1);
    else if (c === 'ArrowDown' || c === 'KeyS') move(1);
    else if (c === 'Enter' || c === 'KeyF' || c === 'Space') choose(menu.sel);
    else if (c === 'Escape' || c === 'Backspace' || c === 'KeyQ') {
      ctx.audio?.play?.('back');
      hud.closeMenu();
    } else if (/^Digit[1-9]$/.test(c)) choose(+c.slice(5) - 1);
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  addEventListener('keydown', onKey, true);
  el.mList.addEventListener('pointerdown', (e) => {
    const li = e.target.closest('li');
    if (li) choose(+li.dataset.i);
  });
  el.mList.addEventListener('pointermove', (e) => {
    const li = e.target.closest('li');
    if (li && menu && +li.dataset.i !== menu.sel && !menu.items[+li.dataset.i].disabled) {
      menu.sel = +li.dataset.i;
      renderSel();
    }
  });
  el.modal.addEventListener('pointerdown', (e) => {
    if (e.target === el.modal) hud.closeMenu();
  });
  return hud;
}
