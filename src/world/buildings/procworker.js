// [perf] Background generator for the facade texture arrays (textures.js makeArraysAsync).
// Receives { kind: 'proc' | 'photo', size, base } and answers with { A, B, S, nLayers } (the two
// arrays transferred), or { error }.
import { procArrayData, photoArrayData } from './textures.js';

self.onmessage = async (e) => {
  const { kind, size, base } = e.data;
  try {
    const r = kind === 'photo' ? await photoArrayData(size, base) : procArrayData(size);
    self.postMessage(r, [r.A.buffer, r.B.buffer]);
  } catch (err) {
    self.postMessage({ error: String((err && err.stack) || err) });
  }
};
