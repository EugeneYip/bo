// Procedural human library: the archetype catalog (bodies + heads) and its asynchronous
// generation. Meshes are sculpted in Web Workers so the work overlaps with world building;
// generation starts as soon as this module is imported.
import { buildBody } from './bodygen.js';
import { buildHead } from './headgen.js';
import { mergeRaw, rawGeometry } from './humangeo.js';
import { OPT } from './humangeo.js';
import { makeRig } from './skeleton.js';

export const PLAYER_SPEC = { type: 'm', build: 0.15, top: 'sweater', bottom: 'jeans', shoes: 'sneakers', opts: [] };
export const PLAYER_HEAD = { sex: 'm', hair: 'quiff' };

const O = OPT;
// tags drive casting: who wears what (see peds.js)
export const BODY_ARCHETYPES = [
  { id: 'm_jacket', type: 'm', build: 0.2, top: 'jacket', bottom: 'jeans', shoes: 'sneakers', opts: [O.SCARF, O.BACKPACK, O.PHONE, O.CUP], tags: ['student', 'casual'] },
  { id: 'm_hoodie', type: 'm', build: 0.05, top: 'hoodie', bottom: 'jeans', shoes: 'sneakers', opts: [O.BACKPACK, O.BAG, O.PHONE, O.CUP], tags: ['student', 'casual'] },
  { id: 'm_overcoat', type: 'm', build: 0.3, top: 'overcoat', bottom: 'slacks', shoes: 'dress', opts: [O.SCARF, O.BRIEFCASE, O.PHONE, O.CUP], tags: ['business', 'elder'] },
  { id: 'm_puffer', type: 'm', build: 0.5, top: 'puffer', bottom: 'chinos', shoes: 'boots', opts: [O.SCARF, O.SHOPBAG, O.PHONE, O.CUP], tags: ['casual', 'elder'] },
  { id: 'm_sweater', type: 'm', build: 0.55, top: 'sweater', bottom: 'chinos', shoes: 'sneakers', opts: [O.CAMERA, O.BAG, O.BACKPACK, O.CUP], tags: ['tourist', 'elder'] },
  { id: 'm_blazer', type: 'm', build: 0.1, top: 'blazer', bottom: 'jeans', shoes: 'dress', opts: [O.SCARF, O.BAG, O.PHONE, O.CUP], tags: ['business', 'casual'] },
  { id: 'm_athletic', type: 'm', build: 0.0, top: 'athletic', bottom: 'joggers', shoes: 'runners', opts: [O.PHONE], tags: ['jogger'] },
  { id: 'f_overcoat', type: 'f', build: 0.0, top: 'overcoat', bottom: 'skirt', shoes: 'tallboots', opts: [O.SCARF, O.BAG, O.PHONE, O.CUP, O.SHOPBAG], tags: ['business', 'casual', 'elder'] },
  { id: 'f_jacket', type: 'f', build: 0.1, top: 'jacket', bottom: 'jeans', shoes: 'sneakers', opts: [O.SCARF, O.BACKPACK, O.BAG, O.PHONE, O.CUP], tags: ['student', 'casual'] },
  { id: 'f_puffer', type: 'f', build: 0.25, top: 'puffer', bottom: 'leggings', shoes: 'boots', opts: [O.SCARF, O.BAG, O.SHOPBAG, O.PHONE, O.CUP], tags: ['casual', 'student', 'elder'] },
  { id: 'f_sweater', type: 'f', build: 0.25, top: 'sweater', bottom: 'jeans', shoes: 'sneakers', opts: [O.SCARF, O.CAMERA, O.BAG, O.PHONE, O.CUP], tags: ['tourist', 'casual'] },
  { id: 'f_blazer', type: 'f', build: 0.0, top: 'blazer', bottom: 'slacks', shoes: 'dress', opts: [O.SCARF, O.BAG, O.PHONE, O.CUP], tags: ['business'] },
  { id: 'f_athletic', type: 'f', build: 0.0, top: 'athletic', bottom: 'leggings', shoes: 'runners', opts: [O.PHONE], tags: ['jogger'] },
  { id: 'k_puffer', type: 'k', build: 0.0, top: 'puffer', bottom: 'jeans', shoes: 'sneakers', opts: [O.BACKPACK, O.SCARF], tags: ['kid'] },
  { id: 'k_hoodie', type: 'k', build: 0.0, top: 'hoodie', bottom: 'joggers', shoes: 'sneakers', opts: [O.BACKPACK], tags: ['kid'] },
];

export const HEAD_ARCHETYPES = [
  { sex: 'm', hair: 'short' },
  { sex: 'm', hair: 'buzz' },
  { sex: 'm', hair: 'curly' },
  { sex: 'm', hair: 'quiff' },
  { sex: 'm', hair: 'balding' },
  { sex: 'm', hair: 'bald' },
  { sex: 'm', hair: 'cap' },
  { sex: 'm', hair: 'beanie' },
  { sex: 'f', hair: 'long' },
  { sex: 'f', hair: 'ponytail' },
  { sex: 'f', hair: 'bun' },
  { sex: 'f', hair: 'bob' },
  { sex: 'f', hair: 'curly' },
  { sex: 'f', hair: 'beanie' },
];

// far LOD shares a handful of heads: index into HEAD_ARCHETYPES -> representative
export const FAR_HEADS = [0, 6, 8, 10];
const FAR_OF = HEAD_ARCHETYPES.map((h) => (h.sex === 'm' ? (h.hair === 'cap' || h.hair === 'beanie' ? 1 : 0) : ['bun', 'bob', 'beanie'].includes(h.hair) ? 3 : 2));

let _lib = null;
let _player = null;

function makePool() {
  const n = typeof Worker !== 'undefined' ? Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 1)) : 0;
  const workers = [];
  const queue = [];
  const pending = new Map();
  let nextId = 1;
  let failed = n === 0;
  for (let i = 0; i < n; i++) {
    try {
      const w = new Worker(new URL('./genworker.js', import.meta.url), { type: 'module' });
      w.busy = false;
      w.onmessage = (e) => {
        const job = pending.get(e.data.id);
        pending.delete(e.data.id);
        w.busy = false;
        if (e.data.error) job.reject(new Error(e.data.error));
        else job.resolve(e.data.raw);
        pump();
      };
      w.onerror = (e) => {
        e.preventDefault?.();
        failed = true;
        // fall back: run this worker's job and everything queued on the main thread
        for (const [id, job] of pending) {
          if (job.worker === w) {
            pending.delete(id);
            runLocal(job);
          }
        }
        w.terminate();
        workers.splice(workers.indexOf(w), 1);
        pump();
      };
      workers.push(w);
    } catch {
      failed = true;
    }
  }
  function runLocal(job) {
    try {
      const r = job.kind === 'body' ? buildBody(job.spec, job.lod) : buildHead(job.spec, job.lod);
      const raw = mergeRaw(r.parts);
      if (r.cards) raw.cards = r.cards;
      job.resolve(raw);
    } catch (err) {
      job.reject(err);
    }
  }
  function pump() {
    if (!workers.length) {
      while (queue.length) runLocal(queue.shift());
      return;
    }
    for (const w of workers) {
      if (w.busy || !queue.length) continue;
      const job = queue.shift();
      job.worker = w;
      w.busy = true;
      const id = nextId++;
      pending.set(id, job);
      w.postMessage({ id, kind: job.kind, spec: job.spec, lod: job.lod });
    }
  }
  return {
    run(kind, spec, lod) {
      return new Promise((resolve, reject) => {
        queue.push({ kind, spec: { ...spec, tags: undefined }, lod, resolve, reject });
        queueMicrotask(pump);
      });
    },
    dispose() {
      for (const w of workers) w.terminate();
      workers.length = 0;
    },
  };
}

function startLibrary() {
  const pool = makePool();
  const geo = (p) => p.then(rawGeometry);
  // biggest jobs first so the worker pool packs well
  const heroBody = geo(pool.run('body', PLAYER_SPEC, 'hero'));
  const heroHead = geo(pool.run('head', PLAYER_HEAD, 'hero'));
  // crowd-mid resolution copy of the player: casts the player's shadow (the hero mesh only receives)
  const shBody = geo(pool.run('body', PLAYER_SPEC, 1));
  const shHead = geo(pool.run('head', PLAYER_HEAD, 1));
  _player = Promise.all([heroBody, heroHead, shBody, shHead]).then(([body, head, shadowBody, shadowHead]) => ({
    body, head, shadowBody, shadowHead, rig: makeRig(PLAYER_SPEC.type),
  }));
  const bodies0 = BODY_ARCHETYPES.map((s) => geo(pool.run('body', s, 0)));
  const heads0 = HEAD_ARCHETYPES.map((s) => geo(pool.run('head', s, 0)));
  const bodies1 = BODY_ARCHETYPES.map((s) => geo(pool.run('body', s, 1)));
  const heads1 = HEAD_ARCHETYPES.map((s) => geo(pool.run('head', s, 1)));
  const bodies2 = BODY_ARCHETYPES.map((s) => geo(pool.run('body', s, 2)));
  const heads2 = FAR_HEADS.map((i) => geo(pool.run('head', HEAD_ARCHETYPES[i], 2)));
  _lib = Promise.all([bodies0, bodies1, bodies2, heads0, heads1, heads2].map((a) => Promise.all(a))).then(([b0, b1, b2, h0, h1, h2]) => {
    pool.dispose();
    return {
      bodies: BODY_ARCHETYPES.map((spec, i) => ({ spec, rig: makeRig(spec.type), lod: [b0[i], b1[i], b2[i]] })),
      heads: HEAD_ARCHETYPES.map((spec, i) => ({ spec, lod: [h0[i], h1[i]], far: FAR_OF[i] })),
      farHeads: h2,
    };
  });
}

/** Promise of { bodies: [{ spec, rig, lod: [geo0, geo1] }], heads: [{ spec, lod: [geo0, geo1] }] }. */
export function humanLibrary() {
  if (!_lib) startLibrary();
  return _lib;
}

/** Promise of { body, head, rig } hero-resolution geometries for the player, plus { shadowBody, shadowHead } at crowd LOD1. */
export function playerGeometry() {
  if (!_player) startLibrary();
  return _player;
}

// Start sculpting immediately on import (overlaps with physics init and world build).
if (typeof window !== 'undefined') humanLibrary();
