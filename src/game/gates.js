// Race checkpoint gates: a pair of lit pylons carrying a banner ("CHECKPOINT 3/9" or a checkered
// FINISH), a faint translucent gate curtain that flashes when the car passes, and an optional row
// of subtle chevrons painted on the road toward the gate. Only a couple of gates exist at once.
//   const gates = createGates(ctx);
//   const g = gates.add({ x, z, dir: { x, z }, halfWidth, color, label, finish });  g.pass(); g.remove();
//   const c = gates.chevrons({ from: { x, z }, to: { x, z }, color });             c.remove();
//   gates.update(dt)  (per frame)
import * as THREE from 'three';

const PYLON_H = 6.0; // tall enough that the banner clears box trucks and buses passing under it
const CURTAIN_FS = /* glsl */ `
uniform vec3 uColor; uniform float uFlash; uniform float uTime; uniform float uFade;
varying vec2 vUv;
void main() {
  float edge = smoothstep(0.0, 0.06, vUv.x) * smoothstep(1.0, 0.94, vUv.x);
  float v = pow(1.0 - vUv.y, 1.6);
  float shimmer = 0.85 + 0.15 * sin(vUv.y * 40.0 - uTime * 4.0);
  float a = (0.045 * shimmer + uFlash * 0.55) * v * edge * uFade;
  gl_FragColor = vec4(mix(uColor, vec3(1.0), uFlash * 0.5), a);
}`;
const CURTAIN_VS = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function createGates(ctx) {
  const scene = ctx.engine.scene;
  const pylonGeo = new THREE.CylinderGeometry(0.2, 0.3, PYLON_H, 16, 1).translate(0, PYLON_H / 2, 0);
  const capGeo = new THREE.SphereGeometry(0.24, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, PYLON_H, 0);
  const unitPlane = new THREE.PlaneGeometry(1, 1);
  // emissive light bands up the pylon (white map, tinted per gate by the emissive color)
  const bandTex = canvasTex(16, 128, (g, w, h) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#fff';
    g.fillRect(0, 2, w, 14);
    for (let i = 0; i < 5; i++) g.fillRect(0, 26 + i * 9, w, 3);
    g.fillRect(0, h - 22, w, 2);
  });
  bandTex.colorSpace = THREE.NoColorSpace;
  const chevTex = canvasTex(64, 64, (g) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, 64, 64);
    g.strokeStyle = '#fff';
    g.lineWidth = 9;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(12, 44);
    g.lineTo(32, 22);
    g.lineTo(52, 44);
    g.stroke();
  });
  chevTex.colorSpace = THREE.NoColorSpace;
  // painted start/finish style line across the road at each gate: two rows of checks (alpha mask)
  const lineTex = canvasTex(256, 16, (g, w, h) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#fff';
    for (let x = 0; x < w; x += 8) {
      g.fillRect(x, (x / 8) & 1 ? 0 : 8, 8, 8);
    }
  });
  lineTex.colorSpace = THREE.NoColorSpace;
  const lineGeo = new THREE.PlaneGeometry(1, 1.6).rotateX(-Math.PI / 2);
  const chevGeo = new THREE.PlaneGeometry(2.6, 2.6).rotateX(-Math.PI / 2);
  const live = new Set();
  let time = 0;
  const groundY = (x, z) => {
    const y = ctx.world?.groundHeight?.(x, z);
    return Number.isFinite(y) ? y : 0;
  };

  function bannerTexture(label, color, finish) {
    return canvasTex(512, 96, (g, w, h) => {
      g.fillStyle = '#141619';
      g.fillRect(0, 0, w, h);
      const sq = 12;
      const checker = (x0, x1) => {
        for (let y = 0; y < h; y += sq) for (let x = x0; x < x1; x += sq) {
          g.fillStyle = ((x / sq + y / sq) & 1) ? '#f2efe8' : '#141619';
          g.fillRect(x, y, sq, sq);
        }
      };
      if (finish) checker(0, w);
      else {
        checker(0, 48);
        checker(w - 48, w);
      }
      g.fillStyle = color;
      g.fillRect(0, 0, w, 6);
      g.fillRect(0, h - 6, w, 6);
      if (finish) {
        g.fillStyle = 'rgba(20,22,25,0.86)';
        g.fillRect(110, 14, w - 220, h - 28);
      }
      g.fillStyle = '#f6f2ea';
      g.font = '700 50px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(label, w / 2, h / 2 + 2);
    });
  }

  function add({ x, z, dir, halfWidth = 8, color = '#5fd4ff', label = 'CHECKPOINT', finish = false }) {
    const col = new THREE.Color(color);
    const len = Math.hypot(dir?.x || 0, dir?.z || 0) || 1;
    const dx = (dir?.x ?? 0) / len, dz = (dir?.z ?? 1) / len;
    const g = new THREE.Group();
    g.name = 'race-gate';
    g.position.set(x, groundY(x, z), z);
    g.rotation.y = Math.atan2(-dx, -dz); // banner front faces the approaching car
    const pylonMat = new THREE.MeshStandardMaterial({ color: 0x1c1e21, roughness: 0.55, metalness: 0.2, emissive: col, emissiveMap: bandTex, emissiveIntensity: 1.3 });
    const capMat = new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 1.6, roughness: 0.4 });
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(pylonGeo, pylonMat);
      p.position.x = s * halfWidth;
      p.castShadow = true;
      const c = new THREE.Mesh(capGeo, capMat);
      c.position.x = s * halfWidth;
      g.add(p, c);
    }
    const bTex = bannerTexture(label, color, finish);
    // the banner glows (lit sign), its lower edge about 4.5 m up
    const bannerMat = new THREE.MeshStandardMaterial({ map: bTex, emissive: 0xffffff, emissiveMap: bTex, emissiveIntensity: 0.95, roughness: 0.8, side: THREE.DoubleSide });
    const banner = new THREE.Mesh(unitPlane, bannerMat);
    const bh = Math.min(1.35, halfWidth * 0.16);
    banner.scale.set(halfWidth * 2, bh, 1);
    banner.position.y = PYLON_H - 0.55 - bh / 2;
    banner.castShadow = true;
    const lineMat = new THREE.MeshStandardMaterial({
      color: finish ? 0xf2efe8 : col.clone().lerp(new THREE.Color(0xffffff), 0.55), emissive: finish ? 0xffffff : col, emissiveIntensity: finish ? 0.12 : 0.3,
      alphaMap: lineTex, transparent: true, opacity: 0.85, depthWrite: false, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    const line = new THREE.Mesh(lineGeo, lineMat);
    line.scale.set(halfWidth * 2, 1, 1);
    line.position.y = 0.07; // clear of the road ribbon and its own polygon offset
    line.receiveShadow = true;
    line.renderOrder = 3;
    g.add(line);
    const curtainMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: col }, uFlash: { value: 0 }, uTime: { value: 0 }, uFade: { value: 1 } },
      vertexShader: CURTAIN_VS, fragmentShader: CURTAIN_FS,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    });
    const curtain = new THREE.Mesh(unitPlane, curtainMat);
    curtain.scale.set(halfWidth * 2, banner.position.y - bh / 2, 1);
    curtain.position.y = (banner.position.y - bh / 2) / 2;
    curtain.renderOrder = 6;
    g.add(banner, curtain);
    scene.add(g);
    const gate = {
      group: g, flash: 0, dying: -1,
      pass() {
        if (gate.dying >= 0) return;
        gate.flash = 1;
        gate.dying = 0.8;
      },
      remove() {
        if (!live.has(gate)) return;
        live.delete(gate);
        scene.remove(g);
        for (const m of [pylonMat, capMat, bannerMat, curtainMat, lineMat]) m.dispose();
        bTex.dispose();
      },
      tick(dt) {
        curtainMat.uniforms.uTime.value = time;
        if (gate.flash > 0) gate.flash = Math.max(0, gate.flash - dt * 1.8);
        curtainMat.uniforms.uFlash.value = gate.flash;
        if (gate.dying >= 0) {
          gate.dying -= dt;
          const f = Math.max(0, gate.dying / 0.8);
          curtainMat.uniforms.uFade.value = f;
          g.scale.y = 0.6 + 0.4 * f;
          if (gate.dying <= 0) gate.remove();
        }
      },
    };
    live.add(gate);
    return gate;
  }

  // a few painted chevrons on the road between two points, pointing at `to`
  function chevrons({ from, to, color = '#5fd4ff', spacing = 11, max = 7 }) {
    const dx = to.x - from.x, dz = to.z - from.z, L = Math.hypot(dx, dz);
    const n = Math.max(0, Math.min(max, Math.floor((L - 18) / spacing)));
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.35), emissive: new THREE.Color(color), emissiveIntensity: 0.18,
      alphaMap: chevTex, transparent: true, opacity: 0.5, depthWrite: false, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2,
    });
    const mesh = new THREE.InstancedMesh(chevGeo, mat, Math.max(1, n));
    mesh.count = n;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-dx, -dz));
    const s = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3();
    // place them on the approach to the gate, ending ~10 m short of it
    for (let k = 0; k < n; k++) {
      const t = (L - 10 - k * spacing) / L;
      const x = from.x + dx * t, z = from.z + dz * t;
      v.set(x, groundY(x, z) + 0.07, z);
      mesh.setMatrixAt(k, m4.compose(v, q, s));
    }
    scene.add(mesh);
    const obj = {
      remove() {
        if (!live.has(obj)) return;
        live.delete(obj);
        scene.remove(mesh);
        mat.dispose();
        mesh.dispose();
      },
      tick() {
        mat.opacity = 0.4 + 0.12 * Math.sin(time * 2.2);
      },
    };
    live.add(obj);
    return obj;
  }

  return {
    add,
    chevrons,
    get count() {
      return live.size;
    },
    update(dt) {
      time += dt;
      for (const o of [...live]) o.tick(dt);
    },
    clear() {
      for (const o of [...live]) o.remove();
    },
  };
}
