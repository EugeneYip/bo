#!/usr/bin/env node
// Blind side-by-side composer for visual critics.
//   node tools/compare.mjs <ours.png> <reference.png> <out.png>
// Randomly assigns the two images to the left ("A") and right ("B") halves, scales both to the
// same height, and writes the hidden answer to <out>.key.json (do NOT show the key to the critic).
// Requires ImageMagick (`convert`).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const [ours, ref, out] = process.argv.slice(2);
if (!ours || !ref || !out) {
  console.error('usage: compare.mjs <ours.png> <reference.png> <out.png>');
  process.exit(1);
}
const oursLeft = Math.random() < 0.5;
const [left, right] = oursLeft ? [ours, ref] : [ref, ours];
const label = (img, txt, tmp) =>
  execFileSync('convert', [img, '-resize', 'x720', '-gravity', 'NorthWest', '-fill', '#000a', '-draw', 'rectangle 0,0 70,56', '-fill', 'white', '-pointsize', '44', '-annotate', '+18+4', txt, tmp]);
const tA = `${out}.A.png`, tB = `${out}.B.png`;
label(left, 'A', tA);
label(right, 'B', tB);
execFileSync('convert', [tA, tB, '-background', 'black', '-splice', '0x0', '+append', out]);
fs.unlinkSync(tA);
fs.unlinkSync(tB);
fs.writeFileSync(`${out}.key.json`, JSON.stringify({ ours: oursLeft ? 'A' : 'B', reference: oursLeft ? 'B' : 'A' }));
console.log(`wrote ${out} (key in ${out}.key.json)`);
