// Background generator for procedural human meshes. Receives { id, kind: 'body'|'head', spec, lod }
// and answers with merged, transferable typed arrays (see humangeo.mergeRaw).
import { buildBody } from './bodygen.js';
import { buildHead } from './headgen.js';
import { mergeRaw, rawBuffers } from './humangeo.js';

self.onmessage = (e) => {
  const { id, kind, spec, lod } = e.data;
  try {
    const r = kind === 'body' ? buildBody(spec, lod) : buildHead(spec, lod);
    const raw = mergeRaw(r.parts);
    if (r.cards) raw.cards = r.cards; // the hero's hair cards ride along
    self.postMessage({ id, raw }, rawBuffers(raw));
  } catch (err) {
    self.postMessage({ id, error: String((err && err.stack) || err) });
  }
};
