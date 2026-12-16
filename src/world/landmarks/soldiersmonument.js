// Soldiers and Sailors Monument on Flagstaff Hill: stepped granite terrace, pedestal with bronze
// relief panels and four seated figures at the corners, tall Doric column crowned by a standing
// allegorical figure (≈38 m). Local facade +z.

export default function build(b) {
  const L = b.lib;
  const granite = L.variant('graniteWarm', 'sm_granite', { flood: { color: 0xfff0dc, intensity: 1.2, y0: 0, y1: 40, top: 0.6 } });
  const bronze = L.variant('bronze', 'sm_bronze', { flood: { color: 0xfff0dc, intensity: 1.0, y0: 0, y1: 40, top: 0.6 } });
  // terrace steps
  b.ring(15.5, 15.5, [[0, 0], [0, 0.4], [-0.8, 0.4], [-0.8, 0.8], [-1.6, 0.8], [-1.6, 1.2]], granite, { out: true });
  b.solid(15.5, 1.2, 15.5);
  // pedestal: base, die with reliefs, cornice
  b.ring(8.6, 8.6, [[0, 0], [0, 1.0], [-0.5, 1.0], [-0.5, 1.6], [-1.1, 1.8]], granite, { y: 1.2, out: true });
  b.box(6.2, 4.6, 6.2, granite, { y0: 3.0 });
  b.ring(6.2, 6.2, [[0, 0], [0.3, 0.3], [0.5, 0.6], [0.1, 0.8]], granite, { y: 7.6, out: true });
  b.solid(6.4, 30, 6.4, { y0: 1.2 });
  b.inTier('mid', () => {
    for (let k = 0; k < 4; k++) {
      b.at({ ry: (k * Math.PI) / 2 }, () => {
        b.box(4.2, 2.4, 0.12, bronze, { y0: 4.1, z: 3.12 });
        b.box(4.5, 0.15, 0.2, granite, { y0: 6.5, z: 3.12 });
      });
    }
    // corner figures on projecting blocks
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      b.at({ x: sx * 3.9, y: 3.0, z: sz * 3.9 }, () => {
        b.box(2.0, 1.6, 2.0, granite, { y0: 0 });
        b.box(1.0, 0.9, 1.1, bronze, { y0: 1.6 });
        b.cyl(0.33, 1.1, bronze, { y0: 2.4, r2: 0.25, seg: 8 });
        b.sphere(0.24, bronze, { y: 3.75 });
      });
    }
  });
  // column with base and capital, statue on top
  b.lathe([[1.6, 0], [1.6, 0.6], [1.4, 0.8], [1.25, 1.2]], granite, { y: 8.4, seg: 24 });
  b.cyl(1.25, 19.6, granite, { y0: 9.6, r2: 1.05, seg: 24 });
  b.box(2.9, 0.7, 2.9, granite, { y0: 29.6 });
  b.lathe([[1.05, 0], [1.5, 0.5], [1.3, 0.6]], granite, { y: 29.2, seg: 24 });
  b.cyl(0.9, 1.4, granite, { y0: 30.3, seg: 16 });
  b.at({ y: 31.7 }, () => {
    b.cyl(0.62, 2.6, bronze, { y0: 0, r2: 0.36, seg: 10 });
    b.cyl(0.35, 1.0, bronze, { y0: 2.6, r2: 0.3, seg: 10 });
    b.sphere(0.3, bronze, { y: 3.9 });
    b.cyl(0.05, 3.6, bronze, { x: 0.55, y0: 0.6, seg: 5 });
    b.box(0.9, 0.6, 0.05, bronze, { x: 1.0, y: 3.9, tier: 'mid' });
  });
  return { lod: { near: 100, mid: 700, cull: 2500 } };
}
