import * as THREE from 'three';

// Equestrian statue at the Public Garden gate: bronze horse and rider on a tall granite pedestal.
// Local facade +z = the way the horse faces.

export default function build(b) {
  const L = b.lib;
  const granite = L.variant('granite', 'ws_granite', { flood: { color: 0xfff0dc, intensity: 1.0, y0: 0, y1: 12, top: 0.4 } });
  const bronze = L.variant('bronze', 'ws_bronze', { color: 0x4f5a48, flood: { color: 0xfff0dc, intensity: 1.2, y0: 5, y1: 13, top: 0.7 } });
  // pedestal
  b.ring(8.2, 11, [[0, 0], [0, 0.35], [-0.6, 0.35], [-0.6, 0.7]], granite, { out: true });
  b.ring(5.2, 8.6, [[0, 0], [0, 0.8], [-0.3, 0.9], [-0.5, 1.2]], granite, { y: 0.7, out: true });
  b.box(4.2, 3.6, 7.6, granite, { y0: 1.9 });
  b.ring(4.2, 7.6, [[0, 0], [0.25, 0.25], [0.4, 0.5], [0.1, 0.7]], granite, { y: 5.5, out: true });
  b.solid(5.2, 6.2, 8.6);
  b.inTier('mid', () => {
    for (const s of [-1, 1]) b.box(0.08, 1.4, 4.2, bronze, { x: s * 2.12, y: 3.8 });
  });
  // horse (scale ≈ 1.6x life size)
  b.at({ y: 6.2, s: 1.6 }, () => {
    b.add(new THREE.CapsuleGeometry(0.55, 1.5, 4, 10).rotateX(Math.PI / 2), bronze, { y: 1.55 });
    b.add(new THREE.CapsuleGeometry(0.26, 0.8, 4, 8), bronze, { y: 2.25, z: 1.05, rx: 0.65 });
    b.add(new THREE.CapsuleGeometry(0.17, 0.5, 4, 8), bronze, { y: 2.65, z: 1.55, rx: 1.9 });
    b.box(0.08, 0.5, 0.7, bronze, { y: 2.4, z: 1.0, rx: 0.65 });
    // legs: front pair lifted in a walk, rear planted
    const leg = (x, z, rx) => b.add(new THREE.CapsuleGeometry(0.1, 1.15, 3, 6), bronze, { x, y: 0.72, z, rx });
    leg(-0.28, 0.75, 0.0);
    leg(0.28, 0.95, -0.55);
    leg(-0.28, -0.8, 0.12);
    leg(0.28, -0.75, -0.1);
    b.cyl(0.07, 1.0, bronze, { y: 1.3, z: -1.35, rx: 0.5, r2: 0.12, seg: 6 });
    // rider
    b.add(new THREE.CapsuleGeometry(0.24, 0.5, 4, 8), bronze, { y: 2.55, z: 0.1, rx: -0.08 });
    for (const s of [-1, 1]) b.add(new THREE.CapsuleGeometry(0.1, 0.55, 3, 6), bronze, { x: s * 0.42, y: 1.95, z: 0.25, rx: 0.4 });
    b.sphere(0.15, bronze, { y: 3.12, z: 0.12 });
    b.cyl(0.24, 0.07, bronze, { y: 3.27, z: 0.12, seg: 10 });
    b.cyl(0.13, 0.16, bronze, { y0: 3.3, z: 0.12, seg: 8 });
    b.add(new THREE.CapsuleGeometry(0.06, 0.45, 3, 6), bronze, { x: 0.33, y: 2.8, z: 0.2, rz: -0.5 });
    b.box(0.85, 0.35, 0.05, bronze, { x: 0, y: 2.25, z: -0.15, ry: 0, tier: 'mid' });
  });
  return { lod: { near: 90, mid: 500, cull: 1500 } };
}
