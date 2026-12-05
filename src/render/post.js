import * as THREE from 'three';
import {
  EffectComposer,
  RenderPass,
  EffectPass,
  BloomEffect,
  SMAAEffect,
  SMAAPreset,
  EdgeDetectionMode,
  VignetteEffect,
  FXAAEffect,
  Effect,
  BlendFunction,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';

// Post-processing stack (pmndrs/postprocessing):
//   RenderPass -> N8AO (ambient occlusion) -> [extra passes, e.g. water SSR] ->
//   EffectPass(bloom, grade: AgX tone map + warm autumn grade + dither, vignette) -> SMAA/FXAA
// Replaces ctx.engine.renderFn. Contract:
//   ctx.post.composer               the EffectComposer
//   ctx.post.setEnabled(name, bool) name in 'ao' | 'bloom' | 'vignette' | 'smaa' | 'grade'
//   ctx.post.grade                  grade uniforms (exposure, saturation, contrast, warmth, ...)
//   ctx.post.addPass(pass, slot)    slot 'afterAO' (default) — passes that need scene colour/depth
//   ctx.post.ao / bloom             the underlying effect objects (tuning)
// Emissive materials bloom when their (pre-exposed) radiance exceeds ~1.0: use emissiveIntensity
// 2-8 for lamps, neon and car lights.

const GRADE_FRAG = /* glsl */ `
uniform float uExposure;
uniform float uSaturation;
uniform float uContrast;
uniform vec3 uShadowTint;
uniform vec3 uHighTint;
uniform float uWarmth;
uniform float uBlackLift;
uniform float uCurve;
uniform float uVibrance;

const mat3 LIN_SRGB_TO_REC2020 = mat3(
	vec3(0.6274, 0.0691, 0.0164),
	vec3(0.3293, 0.9195, 0.0880),
	vec3(0.0433, 0.0113, 0.8956)
);
const mat3 LIN_REC2020_TO_SRGB = mat3(
	vec3(1.6605, -0.1246, -0.0182),
	vec3(-0.5876, 1.1329, -0.1006),
	vec3(-0.0728, -0.0083, 1.1187)
);
const mat3 AGX_IN = mat3(
	vec3(0.856627153315983, 0.137318972929847, 0.11189821299995),
	vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
	vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859)
);
const mat3 AGX_OUT = mat3(
	vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
	vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
	vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405)
);
vec3 agxContrast(vec3 x) {
	vec3 x2 = x * x;
	vec3 x4 = x2 * x2;
	return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
vec3 agx(vec3 c) {
	c = LIN_SRGB_TO_REC2020 * c;
	c = AGX_IN * c;
	c = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
	c = agxContrast(c);
	// "punchy" look: slight power + saturation in AgX space
	float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
	c = pow(max(c, 0.0), vec3(uContrast));
	c = l + (c - l) * uSaturation;
	c = AGX_OUT * c;
	c = pow(max(vec3(0.0), c), vec3(2.2));
	c = LIN_REC2020_TO_SRGB * c;
	return clamp(c, 0.0, 1.0);
}
float gHash(vec2 p) {
	vec3 p3 = fract(vec3(p.xyx) * 0.1031);
	p3 += dot(p3, p3.yzx + 33.33);
	return fract((p3.x + p3.y) * p3.z);
}
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
	vec3 c = max(inputColor.rgb, 0.0) * uExposure;
	// white balance toward a warm afternoon
	c *= mix(vec3(1.0), vec3(1.07, 1.0, 0.9), uWarmth);
	c = agx(c);
	// gentle filmic S-curve around mid grey (AgX already has a soft toe and shoulder)
	c = mix(c, c * c * (3.0 - 2.0 * c), uCurve);
	// split toning: cool shadows, amber highlights (weights fade to neutral in the mids)
	float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
	c *= mix(vec3(1.0), uShadowTint, 1.0 - smoothstep(0.0, 0.42, l));
	c *= mix(vec3(1.0), uHighTint, smoothstep(0.3, 0.95, l));
	// lifted, slightly blue blacks: shadows keep detail instead of crushing
	c += uBlackLift * (1.0 - c) * vec3(0.85, 0.95, 1.15);
	// vibrance: lift muted colours more than already-saturated ones (controlled saturation)
	float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
	l = dot(c, vec3(0.2126, 0.7152, 0.0722));
	c = l + (c - l) * (1.0 + uVibrance * (1.0 - clamp((mx - mn) / max(mx, 1e-3), 0.0, 1.0)));
	// dither against banding in the sky
	c += (gHash(gl_FragCoord.xy) - 0.5) / 255.0;
	outputColor = vec4(clamp(c, 0.0, 1.0), inputColor.a);
}`;

class GradeEffect extends Effect {
  constructor() {
    super('GradeEffect', GRADE_FRAG, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map([
        ['uExposure', new THREE.Uniform(1)],
        ['uSaturation', new THREE.Uniform(1.04)],
        ['uContrast', new THREE.Uniform(1.0)],
        ['uShadowTint', new THREE.Uniform(new THREE.Vector3(0.95, 1.0, 1.06))],
        ['uHighTint', new THREE.Uniform(new THREE.Vector3(1.04, 1.0, 0.94))],
        ['uWarmth', new THREE.Uniform(0.5)],
        ['uBlackLift', new THREE.Uniform(0.022)],
        ['uCurve', new THREE.Uniform(0.2)],
        ['uVibrance', new THREE.Uniform(0.22)],
      ]),
    });
  }
}

export function createPost(ctx) {
  const { renderer, scene, camera } = ctx.engine;
  const composer = new EffectComposer(renderer, {
    frameBufferType: THREE.HalfFloatType,
    depthBuffer: true,
    stencilBuffer: false,
    multisampling: 0,
  });
  const msaaFor = (st) => st.msaa ?? (st.name === 'high' || st.name === 'ultra' ? 4 : 0);
  composer.multisampling = Math.min(msaaFor(ctx.quality.settings), renderer.capabilities.maxSamples || 0);
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());

  const renderPass = new RenderPass(scene, camera);
  const ao = new N8AOPostPass(scene, camera, size.x, size.y);
  ao.configuration.aoRadius = 2.2;
  ao.configuration.distanceFalloff = 1.0;
  ao.configuration.intensity = 1.7;
  ao.configuration.color = new THREE.Color(0.02, 0.025, 0.04);
  ao.configuration.gammaCorrection = false;

  const bloom = new BloomEffect({
    mipmapBlur: true,
    luminanceThreshold: 1.0,
    luminanceSmoothing: 0.35,
    intensity: 0.7,
    radius: 0.72,
    levels: 7,
  });
  const grade = new GradeEffect();
  const vignette = new VignetteEffect({ offset: 0.32, darkness: 0.42 });
  const smaa = new SMAAEffect({ preset: SMAAPreset.HIGH, edgeDetectionMode: EdgeDetectionMode.COLOR });
  const fxaa = new FXAAEffect();

  const extra = { afterAO: [] };
  const enabled = { ao: true, bloom: true, vignette: true, smaa: true, grade: true };
  let mainPass = null, aaPass = null;

  // detach an EffectPass without disposing the (reused) effects
  function releasePass(p) {
    if (!p) return;
    for (const e of p.effects || []) e.removeEventListener('change', p.listener);
    p.fullscreenMaterial?.dispose();
  }

  function rebuild() {
    const s = ctx.quality.settings;
    const ms = Math.min(msaaFor(s), renderer.capabilities.maxSamples || 0);
    if (composer.multisampling !== ms) composer.multisampling = ms;
    composer.removeAllPasses();
    releasePass(mainPass);
    releasePass(aaPass);
    composer.addPass(renderPass);
    if (s.ao && enabled.ao) {
      const hi = s.name === 'high' || s.name === 'ultra';
      ao.setQualityMode(s.name === 'ultra' ? 'High' : hi ? 'Medium' : 'Low');
      ao.configuration.halfRes = !hi;
      composer.addPass(ao);
    }
    for (const p of extra.afterAO) composer.addPass(p);
    const fx = [];
    if (s.bloom && enabled.bloom) fx.push(bloom);
    fx.push(grade);
    if (enabled.vignette) fx.push(vignette);
    mainPass = new EffectPass(camera, ...fx);
    composer.addPass(mainPass);
    if (enabled.smaa) {
      aaPass = new EffectPass(camera, s.smaa ? smaa : fxaa);
      composer.addPass(aaPass);
    } else aaPass = null;
    composer.setSize(undefined, undefined, false);
  }

  const gradeU = grade.uniforms;
  const api = {
    name: 'post',
    composer,
    ao,
    bloom,
    vignette,
    gradeEffect: grade,
    grade: {
      get exposure() { return gradeU.get('uExposure').value; },
      set exposure(v) { gradeU.get('uExposure').value = v; },
      get saturation() { return gradeU.get('uSaturation').value; },
      set saturation(v) { gradeU.get('uSaturation').value = v; },
      get contrast() { return gradeU.get('uContrast').value; },
      set contrast(v) { gradeU.get('uContrast').value = v; },
      get warmth() { return gradeU.get('uWarmth').value; },
      set warmth(v) { gradeU.get('uWarmth').value = v; },
      shadowTint: gradeU.get('uShadowTint').value,
      highTint: gradeU.get('uHighTint').value,
    },
    setEnabled(name, on) {
      if (!(name in enabled)) return;
      enabled[name] = !!on;
      rebuild();
    },
    addPass(pass, slot = 'afterAO') {
      (extra[slot] || extra.afterAO).push(pass);
      rebuild();
    },
    removePass(pass) {
      for (const k in extra) extra[k] = extra[k].filter((p) => p !== pass);
      rebuild();
    },
    update() {
      // time-of-day grade: warm golden afternoon, neutral-cool night
      const n = ctx.sky?.nightFactor ?? 0;
      const el = ctx.sky?.sunElevation ?? 30;
      const golden = THREE.MathUtils.smoothstep(el, -2, 4) * (1 - THREE.MathUtils.smoothstep(el, 14, 30));
      gradeU.get('uWarmth').value = 0.35 + golden * 0.45 - n * 0.35;
      api.grade.highTint.set(1.04 + golden * 0.04, 1.0, 0.94 - golden * 0.05).lerp(new THREE.Vector3(1.02, 1.0, 0.97), n);
      api.grade.shadowTint.set(0.93, 0.99, 1.08).lerp(new THREE.Vector3(0.9, 0.98, 1.12), n);
      gradeU.get('uSaturation').value = 1.04 + golden * 0.04 - n * 0.06;
      bloom.intensity = 0.55 + n * 0.55;
      bloom.luminanceMaterial.threshold = 1.0 - n * 0.25;
    },
    render(dt) {
      composer.render(dt);
    },
    dispose() {
      composer.dispose();
    },
  };

  rebuild();
  ctx.quality.onChange?.(() => rebuild());
  ctx.events.on('resize', () => composer.setSize(undefined, undefined, false));
  ctx.engine.renderFn = (dt) => composer.render(dt);
  return api;
}
