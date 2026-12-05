// Scripted duck-boat ride (the story finale): a procedural amphibious tour boat drives off the
// dock, splashes into the Charles and cruises upriver while Dot narrates. The player rides along
// with a free-look follow camera; [H] quacks.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { inWater } from './geo.js';

function nameTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 96;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 512, 96);
  g.font = '700 54px "Barlow Condensed", Impact, sans-serif';
  g.textBaseline = 'middle';
  g.fillStyle = '#fff4dc';
  g.strokeStyle = '#5a1712';
  g.lineWidth = 6;
  g.strokeText('DORCHESTER DOT', 96, 50);
  g.fillText('DORCHESTER DOT', 96, 50);
  // little duck emblem
  g.fillStyle = '#ffcc33';
  g.beginPath();
  g.ellipse(46, 58, 30, 20, 0, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.arc(64, 30, 14, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#ff7a1a';
  g.beginPath();
  g.moveTo(76, 28);
  g.lineTo(92, 32);
  g.lineTo(76, 37);
  g.fill();
  g.fillStyle = '#1b1b1b';
  g.beginPath();
  g.arc(67, 26, 3, 0, Math.PI * 2);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function buildDuckBoat() {
  const g = new THREE.Group();
  g.name = 'duck-boat';
  const paint = new THREE.MeshPhysicalMaterial({ color: 0xc23a2c, roughness: 0.38, metalness: 0.15, clearcoat: 0.7, clearcoatRoughness: 0.25 });
  const cream = new THREE.MeshStandardMaterial({ color: 0xf1e6cc, roughness: 0.5 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.85 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x9aa1a8, roughness: 0.35, metalness: 0.9 });
  const seat = new THREE.MeshStandardMaterial({ color: 0x1f4f8f, roughness: 0.6 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0xbfd8e6, roughness: 0.05, metalness: 0, transmission: 0, transparent: true, opacity: 0.35 });
  const canopy = new THREE.MeshStandardMaterial({ color: 0xf7f4ee, roughness: 0.7, side: THREE.DoubleSide });
  const lamp = new THREE.MeshStandardMaterial({ color: 0xfff6dd, emissive: 0xfff0c8, emissiveIntensity: 2 });

  // hull: side profile extruded across the beam
  const L = 5.3;
  const prof = new THREE.Shape();
  prof.moveTo(-L, 0.6);
  prof.lineTo(-L - 0.1, 1.95);
  prof.lineTo(L - 0.5, 1.95);
  prof.quadraticCurveTo(L + 0.45, 1.85, L + 0.55, 1.35);
  prof.lineTo(L - 1.1, 0.55);
  prof.lineTo(-L + 0.3, 0.5);
  prof.closePath();
  const hullGeo = new THREE.ExtrudeGeometry(prof, { depth: 2.5, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.08, bevelSegments: 2, curveSegments: 10 });
  hullGeo.translate(0, 0, -1.25).rotateY(Math.PI / 2);
  const hull = new THREE.Mesh(hullGeo, paint);
  g.add(hull);
  // cream rub rail + deck
  const rail = new THREE.Mesh(new THREE.BoxGeometry(2.75, 0.16, 10.2), cream);
  rail.position.set(0, 1.62, -0.15);
  g.add(rail);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.1, 9.6), new THREE.MeshStandardMaterial({ color: 0x6b5a48, roughness: 0.8 }));
  deck.position.set(0, 1.98, 0);
  g.add(deck);
  // name decals
  const tex = nameTexture();
  const decalMat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -2 });
  for (const sx of [-1, 1]) {
    const d = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 0.86), decalMat);
    d.position.set(sx * 1.345, 1.12, 0.4);
    d.rotation.y = (sx * Math.PI) / 2;
    if (sx < 0) d.scale.x = 1;
    g.add(d);
  }
  // wheels (three axles)
  const tire = new THREE.CylinderGeometry(0.58, 0.58, 0.42, 24).rotateZ(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(0.3, 0.3, 0.44, 16).rotateZ(Math.PI / 2);
  for (const z of [-3.3, 1.0, 2.6]) {
    for (const sx of [-1, 1]) {
      const w = new THREE.Mesh(tire, dark);
      w.position.set(sx * 1.22, 0.58, z);
      const h = new THREE.Mesh(hub, steel);
      h.position.copy(w.position);
      g.add(w, h);
    }
  }
  // seats
  for (let i = 0; i < 6; i++) {
    for (const sx of [-1, 1]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.45, 0.5), seat);
      b.position.set(sx * 0.62, 2.25, -1.6 + i * 1.12);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.6, 0.1), seat);
      back.position.set(sx * 0.62, 2.62, -1.38 + i * 1.12);
      g.add(b, back);
    }
  }
  // canopy, posts, windshield
  const roof = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.1, 8.6), canopy);
  roof.position.set(0, 4.05, 0.4);
  g.add(roof);
  const valance = new THREE.Mesh(new THREE.BoxGeometry(2.74, 0.28, 8.64), new THREE.MeshStandardMaterial({ color: 0x2a5ba8, roughness: 0.6 }));
  valance.position.set(0, 3.88, 0.4);
  g.add(valance);
  const post = new THREE.CylinderGeometry(0.04, 0.04, 2.0, 8);
  for (const z of [-3.6, -1.0, 1.6, 4.4]) {
    for (const sx of [-1, 1]) {
      const p = new THREE.Mesh(post, steel);
      p.position.set(sx * 1.28, 3.0, z);
      g.add(p);
    }
  }
  const ws = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.95), glass);
  ws.position.set(0, 2.55, -3.75);
  ws.rotation.x = -0.25;
  g.add(ws);
  const wsFrame = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.08, 0.08), steel);
  wsFrame.position.set(0, 3.02, -3.86);
  g.add(wsFrame);
  // lights, horn, life ring
  for (const sx of [-1, 1]) {
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 8), lamp);
    l.position.set(sx * 0.85, 1.62, -5.62);
    g.add(l);
  }
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.08, 8, 20), new THREE.MeshStandardMaterial({ color: 0xff6a1a, roughness: 0.6 }));
  ring.position.set(1.36, 2.35, 3.6);
  ring.rotation.y = Math.PI / 2;
  g.add(ring);
  // merge static parts per material (one draw call per material)
  g.updateMatrixWorld(true);
  const byMat = new Map();
  for (const o of [...g.children]) {
    if (!o.isMesh) continue;
    if (!byMat.has(o.material)) byMat.set(o.material, []);
    byMat.get(o.material).push(o);
  }
  for (const [mat, meshes] of byMat) {
    if (meshes.length < 2) continue;
    const geos = meshes.map((m) => m.geometry.clone().applyMatrix4(m.matrix));
    const indexed = geos.every((q) => q.index);
    const merged = mergeGeometries(indexed ? geos : geos.map((q) => (q.index ? q.toNonIndexed() : q)));
    if (!merged) continue;
    for (const m of meshes) g.remove(m);
    g.add(new THREE.Mesh(merged, mat));
  }
  g.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  g.userData.dispose = () => {
    g.traverse((o) => {
      if (o.isMesh) o.geometry.dispose();
    });
    for (const m of [paint, cream, dark, steel, seat, glass, canopy, lamp, decalMat]) m.dispose();
    tex.dispose();
  };
  return g;
}

export function createRide(game) {
  const { ctx } = game;
  let boat = null;
  let st = null;
  const wakeN = 48;
  let wake = null, spray = null;
  const tmp = new THREE.Object3D();
  const col = new THREE.Color();

  let probedWater = null;
  const waterY = () => ctx.world?.waterLevel ?? ctx.water?.level ?? probedWater ?? -1.2;
  /** Find the rendered river surface once (falls back to the documented -1.2 m). */
  function probeWater(path) {
    if (probedWater != null || ctx.world?.waterLevel != null || ctx.water?.level != null) return;
    const p = path.find((q) => inWater(q.x, q.z));
    if (!p) return;
    const rc = new THREE.Raycaster(new THREE.Vector3(p.x, 60, p.z), new THREE.Vector3(0, -1, 0), 0, 70);
    const hits = rc.intersectObjects(ctx.engine.scene.children.filter((o) => o !== boat && o !== wake && o !== spray && o.visible), true);
    const h = hits.find((x) => x.point.y > -3 && x.point.y < 1.5);
    probedWater = h ? h.point.y : -1.2;
  }
  const groundY = (x, z) => {
    const y = ctx.world?.groundHeight?.(x, z);
    return Number.isFinite(y) ? y : 0;
  };

  function ensure() {
    if (boat) return;
    boat = buildDuckBoat();
    ctx.engine.scene.add(boat);
    const wg = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    const fc = document.createElement('canvas');
    fc.width = fc.height = 64;
    const fg = fc.getContext('2d');
    const grd = fg.createRadialGradient(32, 32, 4, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,0)');
    grd.addColorStop(0.55, 'rgba(255,255,255,0.55)');
    grd.addColorStop(0.75, 'rgba(255,255,255,0.25)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    fg.fillStyle = grd;
    fg.fillRect(0, 0, 64, 64);
    const foam = new THREE.CanvasTexture(fc);
    wake = new THREE.InstancedMesh(wg, new THREE.MeshBasicMaterial({ map: foam, color: 0xffffff, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending }), wakeN);
    wake.frustumCulled = false;
    wake.userData.items = Array.from({ length: wakeN }, () => ({ x: 0, z: 0, y: -100, age: 99, s: 1 }));
    wake.userData.next = 0;
    ctx.engine.scene.add(wake);
    const sp = new Float32Array(160 * 3);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    spray = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xe8f4ff, size: 0.28, transparent: true, opacity: 0.9, depthWrite: false }));
    spray.frustumCulled = false;
    spray.visible = false;
    spray.userData.v = new Float32Array(160 * 3);
    spray.userData.t = 99;
    ctx.engine.scene.add(spray);
  }

  function sample(path, cum, s) {
    let i = 1;
    while (i < cum.length - 1 && cum[i] < s) i++;
    const a = path[i - 1], b = path[i];
    const f = Math.min(1, Math.max(0, (s - cum[i - 1]) / (cum[i] - cum[i - 1] || 1)));
    return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f };
  }

  function burst(x, y, z) {
    const pos = spray.geometry.attributes.position.array, v = spray.userData.v;
    for (let i = 0; i < 160; i++) {
      const a = (i / 160) * Math.PI * 2 * 7.3;
      const r = 0.6 + ((i * 37) % 11) / 11;
      pos[i * 3] = x + Math.cos(a) * 1.4;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = z + Math.sin(a) * 2.2;
      v[i * 3] = Math.cos(a) * 2.5 * r;
      v[i * 3 + 1] = 3.5 + ((i * 53) % 17) / 4;
      v[i * 3 + 2] = Math.sin(a) * 2.5 * r;
    }
    spray.userData.t = 0;
    spray.visible = true;
  }

  const proxy = {
    heading: 0,
    position: new THREE.Vector3(),
    cameraProfile: { distance: 12.5, height: 4.6, lookHeight: 2.4, fov: 60, lag: 7, autoAlign: true, alignRate: 0.9 },
    getCameraTarget(out) {
      return out.copy(proxy.position);
    },
  };

  const ride = {
    get active() {
      return st ? 'ride' : null;
    },
    get boat() {
      return boat;
    },
    start(path, opts = {}) {
      ensure();
      const cum = [0];
      for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z));
      probeWater(path);
      st = { path, cum, total: cum[cum.length - 1], s: 0, v: 0, speed: opts.speed || 9, onDone: opts.onDone, wet: false, y: 0, heading: 0, wakeT: 0, quacks: 0 };
      if (game.inVehicle()) ctx.vehicles?.exitPlayerVehicle?.(true);
      ctx.player?.setActive?.(false);
      const p0 = path[0], p1 = path[1];
      st.heading = Math.atan2(-(p1.x - p0.x), -(p1.z - p0.z));
      st.y = groundY(p0.x, p0.z);
      boat.visible = true;
      wake.visible = true;
      ride.place();
      if (ctx.cameraRig) {
        ctx.cameraRig.follow(proxy);
        ctx.cameraRig.yaw = st.heading + 0.5;
        ctx.cameraRig.pitch = 0.2;
        ctx.cameraRig.snap();
      }
      game.audio?.play?.('engineStart', { position: proxy.position });
    },
    /** Jump to a fraction of the route (capture views / tests). */
    seek(f) {
      if (!st) return;
      st.s = st.total * f;
      st.v = st.speed;
      const p = sample(st.path, st.cum, st.s), q = sample(st.path, st.cum, Math.min(st.total, st.s + 4));
      st.heading = Math.atan2(-(q.x - p.x), -(q.z - p.z));
      st.wet = !!inWater(p.x, p.z);
      st.y = st.wet ? waterY() - 0.55 : groundY(p.x, p.z);
      ride.place();
      ctx.cameraRig?.snap?.();
    },
    place() {
      const p = sample(st.path, st.cum, st.s);
      const t = ctx.engine.time;
      const bob = st.wet ? Math.sin(t * 1.7) * 0.07 : 0;
      boat.position.set(p.x, st.y + bob, p.z);
      boat.rotation.set(st.wet ? Math.sin(t * 1.3) * 0.015 : 0, st.heading, st.wet ? Math.sin(t * 1.1) * 0.02 : 0, 'YXZ');
      proxy.position.copy(boat.position);
      proxy.heading = st.heading;
    },
    honk() {
      if (!boat) return;
      game.audio?.play?.('quack', { position: proxy.position });
      const s = game.store.data.stats;
      s.quacks = (s.quacks || 0) + 1;
    },
    stop(finished = false) {
      if (!st) return;
      const end = st.path[st.path.length - 1];
      const prev = st.path[st.path.length - 2];
      const cb = st.onDone;
      st = null;
      boat.visible = false;
      wake.visible = false;
      spray.visible = false;
      game.audio?.engineInput?.('ride', null);
      ctx.player?.setActive?.(true);
      if (ctx.cameraRig && ctx.player) ctx.cameraRig.follow(ctx.player);
      // step off beside the boat
      game.teleport(end.x + 2.5, end.z, Math.atan2(-(end.x - prev.x), -(end.z - prev.z)));
      if (finished) cb?.();
    },
    update(dt) {
      if (!st) return;
      const remaining = st.total - st.s;
      const target = remaining < 18 ? Math.max(1.2, remaining * 0.5) : st.wet ? st.speed : 6;
      st.v += (target - st.v) * Math.min(1, dt * 0.8);
      st.s = Math.min(st.total, st.s + st.v * dt);
      const p = sample(st.path, st.cum, st.s), q = sample(st.path, st.cum, Math.min(st.total, st.s + 6));
      if (Math.hypot(q.x - p.x, q.z - p.z) > 0.5) {
        const h = Math.atan2(-(q.x - p.x), -(q.z - p.z));
        let d = h - st.heading;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        st.heading += d * Math.min(1, dt * 1.6);
      }
      const wet = !!inWater(p.x, p.z);
      if (wet && !st.wet) {
        burst(p.x, waterY() + 0.2, p.z);
        game.audio?.play?.('splash', { position: proxy.position, volume: 1 });
        if (ctx.cameraRig) ctx.cameraRig.shake = 0.35;
      }
      st.wet = wet;
      const ty = wet ? waterY() - 0.55 : groundY(p.x, p.z);
      st.y += (ty - st.y) * Math.min(1, dt * (wet ? 1.8 : 4));
      ride.place();
      game.audio?.engineInput?.('ride', { model: 'duckboat', rpm: 900 + st.v * 140, throttle: Math.min(1, 0.35 + Math.abs(target - st.v) * 0.3), speed: st.v, position: proxy.position });
      // wake foam
      const items = wake.userData.items;
      if (wet && (st.wakeT -= dt) <= 0) {
        st.wakeT = 0.12;
        const it = items[wake.userData.next++ % wakeN];
        it.x = p.x + Math.sin(st.heading) * 4.6;
        it.z = p.z + Math.cos(st.heading) * 4.6;
        it.y = waterY() + 0.03;
        it.age = 0;
        it.s = 1.2;
      }
      for (let i = 0; i < wakeN; i++) {
        const it = items[i];
        it.age += dt;
        const life = Math.max(0, 1 - it.age / 4);
        tmp.position.set(it.x, life > 0 ? it.y : -100, it.z);
        tmp.scale.setScalar(it.s + it.age * 1.1);
        tmp.updateMatrix();
        wake.setMatrixAt(i, tmp.matrix);
        wake.setColorAt(i, col.setScalar(life * 0.8));
      }
      wake.instanceMatrix.needsUpdate = true;
      if (wake.instanceColor) wake.instanceColor.needsUpdate = true;
      if (spray.visible) {
        const sd = spray.userData;
        sd.t += dt;
        const pos = spray.geometry.attributes.position.array, v = sd.v;
        for (let i = 0; i < 160; i++) {
          v[i * 3 + 1] -= 9.8 * dt;
          pos[i * 3] += v[i * 3] * dt;
          pos[i * 3 + 1] += v[i * 3 + 1] * dt;
          pos[i * 3 + 2] += v[i * 3 + 2] * dt;
        }
        spray.geometry.attributes.position.needsUpdate = true;
        spray.material.opacity = Math.max(0, 0.9 - sd.t * 0.6);
        if (sd.t > 1.6) spray.visible = false;
      }
      if (st.s >= st.total - 0.05 && st.v < 1.5) ride.stop(true);
    },
  };
  return ride;
}
