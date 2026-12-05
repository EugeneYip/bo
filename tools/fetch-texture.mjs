#!/usr/bin/env node
// Download CC0 PBR textures / HDRIs from Poly Haven (https://polyhaven.com, CC0) into public/assets.
//   node tools/fetch-texture.mjs red_brick_03 asphalt_02 [--res 1k] [--size 1024] [--maps diff,nor_gl,arm]
//   node tools/fetch-texture.mjs --hdri kloofendal_48d_partly_cloudy_puresky --res 2k
//   node tools/fetch-texture.mjs --search brick        (lists matching texture ids)
// Textures are converted to WebP (quality 82) and optionally resized (--size px) with ImageMagick.
// Output: public/assets/tex/<id>/<id>_<map>.webp   |  public/assets/hdri/<id>_<res>.hdr
// Keep the texture budget small: prefer 1k for tiling materials; 2k only for hero surfaces.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (k, d) => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 ? argv[i + 1] : d;
};
const flags = new Set(['--res', '--size', '--maps', '--search', '--hdri', '--quality']);
const ids = argv.filter((a, i) => !a.startsWith('--') && !flags.has(argv[i - 1]));
const res = opt('res', '1k');
const UA = { headers: { 'User-Agent': 'asset-fetch/1.0' } };

async function json(url) {
  const r = await fetch(url, UA);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}
async function download(url, file) {
  const r = await fetch(url, UA);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
}

if (argv.includes('--search')) {
  const q = opt('search', '').toLowerCase();
  const all = await json('https://api.polyhaven.com/assets?t=textures');
  for (const [id, a] of Object.entries(all)) {
    const hay = `${id} ${(a.tags || []).join(' ')} ${(a.categories || []).join(' ')}`.toLowerCase();
    if (hay.includes(q)) console.log(id.padEnd(36), (a.categories || []).join(','));
  }
  process.exit(0);
}

if (argv.includes('--hdri')) {
  const id = opt('hdri');
  const files = await json(`https://api.polyhaven.com/files/${id}`);
  const url = files.hdri[res].hdr.url;
  const dir = path.join(root, 'public/assets/hdri');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}_${res}.hdr`);
  await download(url, file);
  console.log('✓', path.relative(root, file), (fs.statSync(file).size / 1e6).toFixed(2), 'MB');
  process.exit(0);
}

const wanted = opt('maps', 'diff,nor_gl,arm').split(',');
const KEY = { diff: 'Diffuse', nor_gl: 'nor_gl', arm: 'arm', rough: 'Rough', ao: 'AO', disp: 'Displacement', metal: 'Metal' };
for (const id of ids) {
  const files = await json(`https://api.polyhaven.com/files/${id}`);
  const dir = path.join(root, 'public/assets/tex', id);
  fs.mkdirSync(dir, { recursive: true });
  for (const m of wanted) {
    const entry = files[KEY[m]] || files[m];
    const src = entry?.[res]?.jpg?.url || entry?.[res]?.png?.url;
    if (!src) {
      console.log(`  - ${id}: no ${m} at ${res}`);
      continue;
    }
    const tmp = path.join(dir, `tmp_${m}${path.extname(src)}`);
    await download(src, tmp);
    const outFile = path.join(dir, `${id}_${m}.webp`);
    const convArgs = [tmp];
    if (opt('size')) convArgs.push('-resize', `${opt('size')}x${opt('size')}`);
    convArgs.push('-quality', opt('quality', '82'), outFile);
    execFileSync('convert', convArgs);
    fs.unlinkSync(tmp);
    console.log('✓', path.relative(root, outFile), (fs.statSync(outFile).size / 1024).toFixed(0), 'KB');
  }
}
