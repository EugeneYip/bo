// perf s10: what makes a full GC's Blink (embedder) phases cost? A small page per case, nothing else on it,
// N live objects of one kind, then forced full GCs timed by V8's --trace-gc-nvp; prints the medians of the
// pause, mark.embedder_prologue, mark.embedder_tracing and mark.
//
//   node tools/perf_gcbench.mjs [--flavor regular|last-resort] [--cases kind:n,kind:n,...]
//
// kinds: none, uniformLocations (gl.getUniformLocation), buffers (gl.createBuffer), vaos
// (gl.createVertexArray), canvas2d (512x512 2D canvases, drawn once), dom (div elements).
// --flavor last-resort runs V8's memory-reducing full GC (gc({flavor: 'last-resort'})), the kind the
// memory reducer's watchdog starts; regular is an ordinary one. Takes a headless-browser slot.
// s10 result (regular): 48k uniform locations or 40k buffers add <= 0.8 ms of embedder tracing and no
// prologue (0.01 ms): the game's GL objects are not what its reduce-memory GC's 6-13 ms prologue is made of.
import { createRequire } from 'node:module';
import { acquireBrowserSlot } from './slots.mjs';

const require = createRequire(import.meta.url);
// the browser's stdout (V8's GC trace) reaches us through playwright's pw:browser debug log on our stderr
process.env.DEBUG = 'pw:browser';
let sink = null;
const write0 = process.stderr.write.bind(process.stderr);
process.stderr.write = (chunk, ...rest) => {
  const s = String(chunk);
  if (sink) for (const l of s.split('\n')) sink.push(l);
  return s.includes('pw:browser') ? true : write0(chunk, ...rest);
};
const { chromium } = require('playwright');
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : '1']);
    return acc;
  }, []),
);
const FLAVOR = args.flavor === 'last-resort' ? 'last-resort' : 'regular';
const CASES = (args.cases || 'none:0,uniformLocations:12000,uniformLocations:48000,buffers:40000,vaos:8000,canvas2d:200,dom:20000')
  .split(',')
  .map((c) => c.split(':'))
  .map(([k, n]) => [k, +n || 0]);
const med = (a) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : NaN);

const release = await acquireBrowserSlot({ label: `gcbench ${FLAVOR}` });
try {
  for (const [kind, n] of CASES) {
    const lines = (sink = []);
    const browser = await chromium.launch({
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-sandbox', '--js-flags=--expose-gc --trace-gc-nvp'],
    });
    const page = await browser.newPage();
    await page.goto('about:blank');
    const made = await page.evaluate(
      ({ kind, n }) => {
        const keep = (window.__keep = []);
        const c = document.createElement('canvas');
        const gl = c.getContext('webgl2');
        if (kind === 'uniformLocations') {
          const sh = (t, s) => {
            const o = gl.createShader(t);
            gl.shaderSource(o, s);
            gl.compileShader(o);
            return o;
          };
          const p = gl.createProgram();
          gl.attachShader(p, sh(gl.VERTEX_SHADER, '#version 300 es\nuniform vec4 u[64];\nvoid main(){ vec4 s=vec4(0.); for(int i=0;i<64;i++) s+=u[i]; gl_Position=s; }'));
          gl.attachShader(p, sh(gl.FRAGMENT_SHADER, '#version 300 es\nprecision mediump float;\nout vec4 o;\nvoid main(){ o=vec4(1.); }'));
          gl.linkProgram(p);
          for (let i = 0; i < n; i++) keep.push(gl.getUniformLocation(p, `u[${i % 64}]`));
        } else if (kind === 'buffers') for (let i = 0; i < n; i++) keep.push(gl.createBuffer());
        else if (kind === 'vaos') for (let i = 0; i < n; i++) keep.push(gl.createVertexArray());
        else if (kind === 'canvas2d')
          for (let i = 0; i < n; i++) {
            const cv = document.createElement('canvas');
            cv.width = cv.height = 512;
            const x = cv.getContext('2d');
            x.fillStyle = `hsl(${i},50%,50%)`;
            x.fillRect(0, 0, 512, 512);
            keep.push(x);
          }
        else if (kind === 'dom') for (let i = 0; i < n; i++) keep.push(document.body.appendChild(document.createElement('div')));
        return keep.filter(Boolean).length;
      },
      { kind, n },
    );
    const t0 = lines.length;
    for (let i = 0; i < 6; i++) {
      await page.evaluate((flavor) => (flavor === 'regular' ? gc() : gc({ type: 'major', execution: 'sync', flavor })), FLAVOR);
      await page.waitForTimeout(150);
    }
    await page.waitForTimeout(300);
    await browser.close();
    const recs = [];
    for (const l of lines.slice(t0)) {
      const m = /GC: (\{.*\})\s*$/.exec(l); // --trace-gc-nvp: "<n> ms: GC: {json}"
      if (!m) continue;
      let d;
      try {
        d = JSON.parse(m[1]);
      } catch {
        continue;
      }
      if (d.gc !== 'mc' && d.gc !== 'ms') continue;
      recs.push({ pause: d.pause, pro: d['mark.embedder_prologue'] ?? 0, tr: d['mark.embedder_tracing'] ?? 0, mark: d.mark ?? 0, reduce: !!d.reduce_memory });
    }
    const last = recs.slice(-6);
    const f = (k) => med(last.map((r) => r[k])).toFixed(2);
    console.log(`${FLAVOR} ${kind.padEnd(17)} n=${String(made).padStart(6)}  full GCs ${last.length} (reduce ${last.filter((r) => r.reduce).length})  median pause ${f('pause')} ms  embedder_prologue ${f('pro')}  embedder_tracing ${f('tr')}  mark ${f('mark')}`);
  }
} finally {
  release();
}
