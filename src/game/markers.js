// World markers: a thin ring decal on the ground that is lit like the paving around it (sun,
// shadows, night) with only a faint breathing glow, a thin light column that only fades in from a
// distance (to find the spot across town), and an optional range-limited DOM badge that clamps to
// the screen edge with a direction arrow.
import * as THREE from 'three';
import { ICONS } from './icons.js';
import { fmtDistance } from './geo.js';

const RING_VS = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const WALL_FS = /* glsl */ `
uniform vec3 uColor; uniform float uTime; uniform float uAlpha;
varying vec2 vUv;
void main() {
  float h = vUv.y;
  float a = pow(1.0 - h, 2.2) * 0.75;
  float bands = 0.75 + 0.25 * sin((h * 6.0 - uTime * 1.6) * 6.2831);
  gl_FragColor = vec4(uColor * 1.4, a * bands * uAlpha);
}`;
const BEAM_FS = /* glsl */ `
uniform vec3 uColor; uniform float uTime; uniform float uAlpha;
varying vec2 vUv;
void main() {
  float h = vUv.y;
  float x = abs(vUv.x * 2.0 - 1.0);
  float core = pow(1.0 - x, 12.0);
  float halo = pow(1.0 - x, 3.0) * 0.22;
  float a = smoothstep(0.0, 0.05, h) * pow(1.0 - h, 2.4) * (core * 0.6 + halo);
  gl_FragColor = vec4(mix(uColor, vec3(1.0), core * 0.3), a * uAlpha);
}`;

// alpha mask for the ground decal: one thin soft ring, a fainter inner hairline and a whisper of fill
let ringTex = null;
function ringTexture() {
  if (ringTex) return ringTex;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, 256, 256);
  const grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grd.addColorStop(0, 'rgba(255,255,255,0.10)');
  grd.addColorStop(0.55, 'rgba(255,255,255,0.08)');
  grd.addColorStop(0.72, 'rgba(255,255,255,0.22)');
  grd.addColorStop(0.8, 'rgba(255,255,255,0.75)');
  grd.addColorStop(0.9, 'rgba(255,255,255,0.95)');
  grd.addColorStop(0.95, 'rgba(255,255,255,0.6)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 256, 256);
  ringTex = new THREE.CanvasTexture(c);
  ringTex.anisotropy = 4;
  return ringTex;
}

function makeRingMat(color) {
  const tint = new THREE.Color(color).lerp(new THREE.Color(0xfff4e6), 0.15);
  return new THREE.MeshStandardMaterial({
    color: tint, emissive: tint, emissiveIntensity: 0.15, roughness: 0.85, metalness: 0,
    alphaMap: ringTexture(), transparent: true, opacity: 0.85, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2,
  });
}

function makeMat(fs, color) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uTime: { value: 0 }, uAlpha: { value: 1 } },
    vertexShader: RING_VS,
    fragmentShader: fs,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
}

const _v = new THREE.Vector3();
const _f = new THREE.Vector3();

export function createMarkers(ctx, hud) {
  const scene = ctx.engine.scene;
  const camera = ctx.engine.camera;
  const ringGeo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const wallGeo = new THREE.CylinderGeometry(1, 1, 1, 48, 1, true).translate(0, 0.5, 0);
  const beamGeo = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  // [perf] hidden prototypes of the marker materials: the load-time warm-up compiles their programs
  // (the first objective ring compiled a shader mid-game, ~20 ms)
  {
    const warm = new THREE.Group();
    warm.name = 'marker-warmup';
    const ring = new THREE.Mesh(ringGeo, makeRingMat('#ffffff'));
    ring.receiveShadow = true;
    warm.add(ring, new THREE.Mesh(wallGeo, makeMat(WALL_FS, '#ffffff')), new THREE.Mesh(beamGeo, makeMat(BEAM_FS, '#ffffff')));
    for (const o of warm.children) {
      o.visible = false;
      o.castShadow = false;
    }
    scene.add(warm);
  }
  const list = new Set();
  let time = 0;

  function groundY(x, z) {
    try {
      const y = ctx.world?.groundHeight?.(x, z);
      return Number.isFinite(y) ? y : 0;
    } catch {
      return 0;
    }
  }

  let mapSeq = 0;
  function add(opts) {
    const m = {
      x: opts.x, z: opts.z, y: opts.y, kind: opts.kind || 'objective', icon: opts.icon || 'star', color: opts.color || '#ffb547',
      label: opts.label || '', radius: opts.radius ?? 3, small: !!opts.small, showDistance: opts.showDistance !== false,
      iconHeight: opts.iconHeight ?? 3.2, minimap: opts.minimap !== false, visible: true, maxDistance: opts.maxDistance ?? Infinity,
      group: null, el: null, mats: [], _lbl: '', _dist: 0,
      facing: !!opts.facing, // interaction icons: only while the camera looks toward the spot
      nametag: !!opts.nametag,
      fadeRange: opts.fadeRange || 0, // meters over which a name tag fades out toward maxDistance // a floating name ("Dot") above a character instead of an icon badge
    };
    if (opts.ring !== false || opts.beam) {
      const g = new THREE.Group();
      g.name = `marker-${m.kind}`;
      if (opts.ring !== false) {
        const rm = makeRingMat(m.color);
        const ring = new THREE.Mesh(ringGeo, rm);
        ring.scale.setScalar(m.radius);
        ring.position.y = 0.05;
        ring.renderOrder = 5;
        g.add(ring);
        m.ring = ring;
        m.ringMat = rm;
        m.mats.push(rm);
        if (opts.wall) {
          const wm = makeMat(WALL_FS, m.color);
          const wall = new THREE.Mesh(wallGeo, wm);
          wall.scale.set(m.radius * 0.9, opts.wallHeight ?? 1.6, m.radius * 0.9);
          wall.renderOrder = 6;
          g.add(wall);
          m.mats.push(wm);
        }
      }
      if (opts.beam) {
        const bm = makeMat(BEAM_FS, m.color);
        const beam = new THREE.Mesh(beamGeo, bm);
        beam.scale.set(2, opts.beamHeight ?? 90, 1);
        beam.renderOrder = 7;
        beam.frustumCulled = false;
        g.add(beam);
        m.beam = beam;
        m.beamMat = bm;
        m.mats.push(bm);
      }
      g.traverse((o) => {
        o.castShadow = false;
        o.receiveShadow = o === m.ring; // the decal takes building and tree shadows like the paving
      });
      scene.add(g);
      m.group = g;
    }
    // optional entry on the UI layer's minimap / city map
    if (opts.mapMarker && typeof ctx.ui?.addMapMarker === 'function') {
      m.mapId = `gp-${++mapSeq}`;
      ctx.ui.addMapMarker(m.mapId, { x: m.x, z: m.z, type: opts.mapMarker, name: m.label, color: m.color });
    }
    if (opts.nametag) {
      const el = document.createElement('div');
      el.className = 'mk nt';
      el.style.setProperty('--c', m.color);
      el.innerHTML = `<div class="ntl"></div><div class="ntd"></div>`;
      m.lblEl = el.querySelector('.ntl');
      m.lblEl.textContent = m.label;
      m.arrowEl = el.querySelector('.ntd');
      el.style.opacity = '0';
      hud.markerLayer.appendChild(el);
      m.el = el;
    } else if (opts.icon !== null && opts.badge !== false) {
      const el = document.createElement('div');
      el.className = `mk${m.small ? ' small' : ''}`;
      el.style.setProperty('--c', m.color);
      el.innerHTML = `<div class="badge">${ICONS[m.icon] || ICONS.star}</div><div class="tip"></div><div class="arrow"></div><div class="lbl"></div>`;
      m.lblEl = el.querySelector('.lbl');
      m.arrowEl = el.querySelector('.arrow');
      hud.markerLayer.appendChild(el);
      m.el = el;
    }
    m.set = (p) => {
      if (p.x != null) m.x = p.x;
      if (p.z != null) m.z = p.z;
      if (p.y !== undefined) m.y = p.y;
      if (p.label != null) m.label = p.label;
    };
    m.remove = () => remove(m);
    m.setVisible = (v) => {
      m.visible = v;
    };
    list.add(m);
    return m;
  }

  function remove(m) {
    if (!list.has(m)) return;
    list.delete(m);
    if (m.group) {
      scene.remove(m.group);
      for (const mt of m.mats) mt.dispose();
    }
    m.el?.remove();
    if (m.mapId) ctx.ui?.removeMapMarker?.(m.mapId);
  }

  function clear(kind) {
    for (const m of [...list]) if (!kind || m.kind === kind) remove(m);
  }

  let enabled = true;
  return {
    add,
    remove,
    clear,
    /** Hide every marker (3D + badges), e.g. in capture views that are not about gameplay. */
    setEnabled(v) {
      enabled = !!v;
    },
    get enabled() {
      return enabled;
    },
    get list() {
      return [...list];
    },
    update(dt) {
      time += dt;
      for (const m of list) {
        if (!m.group) continue;
        const y = m.y ?? groundY(m.x, m.z);
        m.group.position.set(m.x, y, m.z);
        m.group.visible = m.visible && enabled;
        if (m.beam) {
          // thin camera-facing light column: invisible up close, fades in past ~40 m
          const cx = camera.position.x - m.x, cz = camera.position.z - m.z;
          const d = Math.hypot(cx, cz);
          m.beam.rotation.y = Math.atan2(cx, cz);
          m.beam.scale.x = Math.min(3.4, Math.max(0.5, d * 0.006));
          m.beamMat.uniforms.uAlpha.value = Math.min(1, Math.max(0, (d - 40) / 60));
          m.beam.visible = d > 40;
        }
        if (m.ringMat) {
          // slow, shallow breathing; brighter only by a hair so it never reads as a neon hoop
          const b = 0.5 + 0.5 * Math.sin(time * 1.8 + m.x * 0.1);
          m.ringMat.emissiveIntensity = 0.25 + 0.3 * b;
          m.ringMat.opacity = 0.7 + 0.25 * b;
          m.ring.scale.setScalar(m.radius * (0.97 + 0.03 * b));
        }
        for (const mt of m.mats) if (mt.uniforms) mt.uniforms.uTime.value = time;
      }
    },
    /** Project DOM badges after the camera has moved (lateUpdate). */
    lateUpdate() {
      const W = innerWidth, H = innerHeight;
      const ref = ctx.player?.position || camera.position;
      const hidden = hud.menuOpen || hud.fadeValue > 0.2 || !enabled;
      camera.getWorldDirection(_f);
      const margin = 46;
      for (const m of list) {
        if (!m.el) continue;
        const d = Math.hypot(m.x - ref.x, m.z - ref.z);
        let away = false;
        if (m.facing) {
          const tx = m.x - camera.position.x, tz = m.z - camera.position.z;
          away = (tx * _f.x + tz * _f.z) / ((Math.hypot(tx, tz) || 1) * (Math.hypot(_f.x, _f.z) || 1)) < 0.64; // > ~50 deg off
        }
        if (!m.visible || hidden || d > m.maxDistance || away) {
          if (m.el.style.opacity !== '0') m.el.style.opacity = '0';
          continue;
        }
        const baseY = m.y ?? groundY(m.x, m.z);
        _v.set(m.x, baseY + m.iconHeight, m.z);
        if (m.nametag) {
          // name tag: on screen only (no edge clamping), fading out toward its max distance
          const tx = _v.x - camera.position.x, ty = _v.y - camera.position.y, tz = _v.z - camera.position.z;
          _v.project(camera);
          const sx = (_v.x * 0.5 + 0.5) * W, sy = (-_v.y * 0.5 + 0.5) * H;
          const front = tx * _f.x + ty * _f.y + tz * _f.z > 0;
          const fade = Math.min(1, Math.max(0, (m.maxDistance - d) / (m.fadeRange || 12)));
          const op = front && sx > 0 && sx < W && sy > 0 && sy < H ? fade.toFixed(2) : '0';
          if (m.el.style.opacity !== op) m.el.style.opacity = op;
          m.el.style.transform = `translate3d(${(sx - 60).toFixed(1)}px, ${(sy - 30).toFixed(1)}px, 0)`;
          m._dist = d;
          continue;
        }
        const toX = _v.x - camera.position.x, toY = _v.y - camera.position.y, toZ = _v.z - camera.position.z;
        const behind = toX * _f.x + toY * _f.y + toZ * _f.z < 0;
        _v.project(camera);
        let sx = (_v.x * 0.5 + 0.5) * W, sy = (-_v.y * 0.5 + 0.5) * H;
        if (behind) {
          sx = W - sx;
          sy = H - sy;
        }
        const off = behind || sx < margin || sx > W - margin || sy < margin || sy > H - margin * 2.4;
        if (off) {
          const cx = W / 2, cy = H / 2;
          let dx = sx - cx, dy = sy - cy;
          if (behind && Math.abs(dy) < 1) dy = 1;
          const sc = Math.min((W / 2 - margin) / Math.abs(dx || 1e-6), (H / 2 - margin * 1.6) / Math.abs(dy || 1e-6));
          sx = cx + dx * sc;
          sy = cy + dy * sc;
          const ang = Math.atan2(dy, dx) + Math.PI / 2;
          m.arrowEl.style.transform = `rotate(${ang}rad) translateY(-34px)`;
        }
        m.el.classList.toggle('edge', off);
        // fade the badge out when standing inside the marker
        const near = d < m.radius * 0.9 ? 0.25 : 1;
        const op = String(near);
        if (m.el.style.opacity !== op) m.el.style.opacity = op;
        const half = m.small ? 13 : 19;
        m.el.style.transform = `translate3d(${(sx - 60).toFixed(1)}px, ${(sy - half * 2 - 10).toFixed(1)}px, 0)`;
        m.el.style.width = '120px';
        const lbl = m.showDistance ? (m.label ? `<b>${m.label}</b>${fmtDistance(d)}` : fmtDistance(d)) : m.label ? `<b>${m.label}</b>` : '';
        if (lbl !== m._lbl) {
          m.lblEl.innerHTML = lbl;
          m.lblEl.style.display = lbl ? '' : 'none';
          m._lbl = lbl;
        }
        m._dist = d;
      }
    },
    dispose() {
      clear();
      ringGeo.dispose();
      wallGeo.dispose();
      beamGeo.dispose();
    },
  };
}
