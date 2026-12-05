// World markers: a glowing ground ring + light column in 3D, and a floating DOM badge with a
// distance readout that is always visible (through buildings) and clamps to the screen edge with
// a direction arrow when the target is off screen.
import * as THREE from 'three';
import { ICONS } from './icons.js';
import { fmtDistance } from './geo.js';

const RING_VS = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const RING_FS = /* glsl */ `
uniform vec3 uColor; uniform float uTime; uniform float uAlpha;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);
  float rim = smoothstep(0.80, 0.90, r) * (1.0 - smoothstep(0.95, 1.0, r));
  float inner = smoothstep(0.55, 0.6, r) * (1.0 - smoothstep(0.62, 0.68, r)) * (0.55 + 0.45 * step(0.0, sin(a * 10.0 + uTime * 2.0)));
  float fill = (1.0 - r) * 0.18;
  float pulse = fract(uTime * 0.55);
  float wave = smoothstep(0.06, 0.0, abs(r - pulse)) * (1.0 - pulse) * 0.9;
  float alpha = (rim + inner * 0.8 + fill + wave) * uAlpha;
  gl_FragColor = vec4(uColor * (1.2 + rim), alpha);
}`;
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
  float core = pow(1.0 - x, 6.0);
  float halo = pow(1.0 - x, 2.0) * 0.35;
  float a = smoothstep(0.0, 0.015, h) * pow(1.0 - h, 1.8) * (core * 0.55 + halo);
  a *= 0.85 + 0.15 * sin(h * 50.0 - uTime * 3.0);
  gl_FragColor = vec4(mix(uColor, vec3(1.0), core * 0.35) * 1.5, a * uAlpha);
}`;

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
    };
    if (opts.ring !== false || opts.beam) {
      const g = new THREE.Group();
      g.name = `marker-${m.kind}`;
      if (opts.ring !== false) {
        const rm = makeMat(RING_FS, m.color);
        const ring = new THREE.Mesh(ringGeo, rm);
        ring.scale.setScalar(m.radius);
        ring.position.y = 0.09;
        ring.renderOrder = 5;
        const wm = makeMat(WALL_FS, m.color);
        const wall = new THREE.Mesh(wallGeo, wm);
        wall.scale.set(m.radius * 0.9, opts.wallHeight ?? 1.6, m.radius * 0.9);
        wall.renderOrder = 6;
        g.add(ring, wall);
        m.mats.push(rm, wm);
      }
      if (opts.beam) {
        const bm = makeMat(BEAM_FS, m.color);
        const beam = new THREE.Mesh(beamGeo, bm);
        beam.scale.set(2, opts.beamHeight ?? 90, 1);
        beam.renderOrder = 7;
        beam.frustumCulled = false;
        g.add(beam);
        m.beam = beam;
        m.mats.push(bm);
      }
      g.traverse((o) => {
        o.castShadow = false;
        o.receiveShadow = false;
      });
      scene.add(g);
      m.group = g;
    }
    // optional entry on the UI layer's minimap / city map
    if (opts.mapMarker && typeof ctx.ui?.addMapMarker === 'function') {
      m.mapId = `gp-${++mapSeq}`;
      ctx.ui.addMapMarker(m.mapId, { x: m.x, z: m.z, type: opts.mapMarker, name: m.label, color: m.color });
    }
    if (opts.icon !== null && opts.badge !== false) {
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
          // camera-facing light column that widens with distance so it reads from across town
          const cx = camera.position.x - m.x, cz = camera.position.z - m.z;
          m.beam.rotation.y = Math.atan2(cx, cz);
          m.beam.scale.x = Math.min(9, Math.max(1.6, Math.hypot(cx, cz) * 0.014));
        }
        for (const mt of m.mats) mt.uniforms.uTime.value = time;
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
        if (!m.visible || hidden || d > m.maxDistance) {
          if (m.el.style.opacity !== '0') m.el.style.opacity = '0';
          continue;
        }
        const baseY = m.y ?? groundY(m.x, m.z);
        _v.set(m.x, baseY + m.iconHeight, m.z);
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
