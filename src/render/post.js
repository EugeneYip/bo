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
  EffectAttribute,
  BlendFunction,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';

// Post-processing stack (pmndrs/postprocessing):
//   RenderPass -> N8AO (ambient occlusion) -> [extra passes, e.g. water SSR] ->
//   EffectPass(bloom, grade: AgX tone map + warm autumn grade + dither, vignette) -> SMAA/FXAA
// Replaces ctx.engine.renderFn. Contract:
//   ctx.post.composer               the EffectComposer
//   ctx.post.setEnabled(name, bool) name in 'ao' | 'bloom' | 'vignette' | 'smaa' | 'grade' | 'sharpen'
//   ctx.post.grade                  grade uniforms (exposure, saturation, contrast, warmth, ...)
//   ctx.post.addPass(pass, slot)    slot 'afterAO' (default) — passes that need scene colour/depth
//   ctx.post.ao / bloom / sharpen   the underlying effect objects (tuning)
// Emissive materials bloom when their (pre-exposed) radiance exceeds ~1.0: use emissiveIntensity
// 2-8 for lamps, neon and car lights.

// sRGB transfer and the final-output dither, shared by the grade and the sharpen pass (the colour
// buffers between passes hold linear light; the last pass encodes to sRGB)
const DISPLAY_GLSL = /* glsl */ `
float gHash(vec2 p) {
	vec3 p3 = fract(vec3(p.xyx) * 0.1031);
	p3 += dot(p3, p3.yzx + 33.33);
	return fract((p3.x + p3.y) * p3.z);
}
vec3 toDisplay(vec3 l) {
	l = max(l, 0.0);
	return mix(l * 12.92, 1.055 * pow(l, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, l));
}
vec3 toLinear(vec3 s) {
	s = max(s, 0.0);
	return mix(s / 12.92, pow((s + 0.055) / 1.055, vec3(2.4)), step(0.04045, s));
}
vec3 ditherDisplay(vec3 l, vec2 fc) {
	return toLinear(clamp(toDisplay(l) + (gHash(fc) - 0.5) * (0.8 / 255.0), 0.0, 1.0));
}`;

const GRADE_FRAG = /* glsl */ `
uniform float uDither;
uniform float uExposure;
uniform float uSaturation;
uniform float uContrast;
uniform vec3 uShadowTint;
uniform vec3 uHighTint;
uniform float uWarmth;
uniform float uBlackLift;
uniform float uToe;
uniform float uEase;
uniform float uVeil;
uniform float uWhite;
uniform float uCurve;
uniform float uVibrance;
uniform sampler2D tMeter;
uniform vec4 uMeter; // key (log2 luminance), strength, min gain, max gain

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
${DISPLAY_GLSL}
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
	vec3 c = max(inputColor.rgb, 0.0) * uExposure;
	// auto exposure: a frame that sits in street-level shade is opened up toward the key a sunlit
	// frame is graded for (partial compensation, so shade still reads as shade)
	float meterLog = texture2D(tMeter, vec2(0.5)).r;
	c *= clamp(exp2((uMeter.x - meterLog) * uMeter.y), uMeter.z, uMeter.w);
	// white balance toward a warm afternoon on sunlit surfaces; shade stays neutral (not brown)
	float l0 = dot(c, vec3(0.2126, 0.7152, 0.0722));
	c *= mix(vec3(1.0), vec3(1.07, 1.0, 0.9), uWarmth * smoothstep(0.03, 0.3, l0));
	c = agx(c);
	// gentle filmic S-curve around mid grey (AgX already has a soft toe and shoulder)
	c = mix(c, c * c * (3.0 - 2.0 * c), uCurve);
	// toe lift: shadow detail opens up (deep shade under trees) while true black stays black
	// (a cool lift: open shade is lit by the blue sky, so it opens up cool, never brown)
	c += 0.36 * c * pow(1.0 - c, vec3(5.0)) * vec3(0.92, 1.0, 1.14);
	// highlight shoulder: sunlit pale surfaces roll off instead of clipping to flat tan
	c = c - 0.3 * max(c - 0.76, 0.0) * max(c - 0.76, 0.0) / 0.24;
	// hue care: sickly yellow-greens toward a deeper olive, autumn reds less neon
	{
		float yg = smoothstep(0.02, 0.12, c.g - c.b) * smoothstep(0.1, 0.0, abs(c.r - c.g * 0.92));
		c = mix(c, vec3(c.r * 0.97, c.g * 0.92, c.b * 0.98), yg * 0.6);
		float rd = smoothstep(0.08, 0.32, c.r - max(c.g, c.b));
		float lr = dot(c, vec3(0.2126, 0.7152, 0.0722));
		c = mix(c, lr + (c - lr) * 0.76, rd);
	}
	// split toning: cool shadows, amber highlights (weights fade to neutral in the mids)
	float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
	c *= mix(vec3(1.0), uShadowTint, 1.0 - smoothstep(0.0, 0.42, l));
	c *= mix(vec3(1.0), uHighTint, smoothstep(0.3, 0.95, l));
	// black point. At night a small lift (slightly blue) keeps dark streets from crushing; by day it
	// laid a flat veil of about 16/255 over every shadow (milky blacks), so there a luminance toe takes
	// true shadows (contact shade under cars, crevices) toward black instead: hue kept, and the slope
	// stays near 1 above about 8/255, so tyre sidewalls and dark window detail keep their steps
	c += uBlackLift * (1.0 - c) * vec3(0.97, 0.99, 1.03);
	l = dot(c, vec3(0.2126, 0.7152, 0.0722));
	{
		float lt = l * l / max(l + uToe, 1e-6);
		// the toe eased where it bit hardest: the deepest shade (2-6/255) comes up about 3 codes, so
		// a bumper underside or the foot of a tyre does not sink into the contact shadow beneath it;
		// faded out by about 15/255, so the depth of ordinary shade is kept
		float y = toDisplay(vec3(lt)).x * 255.0;
		lt = toLinear(vec3((y + uEase * y * exp(-y / 3.2)) / 255.0)).x;
		// colour: the shade keeps the softer, slightly cool chromaticity the old veil gave it (only its
		// luminance is gone), so taking the veil away does not drift warm shade toward orange
		vec3 cv = c + uVeil * (1.0 - smoothstep(40.0, 150.0, y)) * (1.0 - c) * vec3(0.97, 0.99, 1.03);
		c = cv * (lt / max(dot(cv, vec3(0.2126, 0.7152, 0.0722)), 1e-6));
	}
	// vibrance: lift muted colours more than already-saturated ones (controlled saturation)
	float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
	l = dot(c, vec3(0.2126, 0.7152, 0.0722));
	c = l + (c - l) * (1.0 + uVibrance * (1.0 - clamp((mx - mn) / max(mx, 1e-3), 0.0, 1.0)));
	c = clamp(c, 0.0, 1.0);
	// white point: AgX's long shoulder left the brightest sunlit whites (paint, signs, a lamp globe,
	// cloud tops) near 220/255. Above 168/255 luminance is opened toward white (a smooth S: slope 1 at
	// the knee, flat at the top, peaking at 253/255); the pixel is scaled as a whole, so hue is kept,
	// and the scale stops where its brightest channel would pass 253/255, so saturated colours (sunlit
	// leaves, a red sign) neither clip nor glow. Midtones are untouched
	if (uWhite > 0.0) {
		float lw = dot(c, vec3(0.2126, 0.7152, 0.0722));
		float d = toDisplay(vec3(lw)).x;
		if (d > 0.66) {
			float u = (d - 0.66) / 0.34;
			float e = mix(d, 0.66 + 0.332 * (1.0 - pow(1.0 - u, 4.5) * (1.0 + 3.5 * u)), uWhite);
			float pk = max(c.r, max(c.g, c.b));
			c *= max(min(toLinear(vec3(e)).x / lw, toLinear(vec3(0.992)).x / max(pk, 1e-4)), 1.0);
		}
	}
	// dither against banding in the sky, added in display (sRGB) space at +-0.4/255: added to the
	// linear value it grew to several steps of noise in dark shade once encoded. Only when this is
	// the last colour pass; the sharpen pass dithers its own output instead (sharpening a dithered
	// image amplified the noise into crunch)
	if (uDither > 0.0) c = ditherDisplay(c, gl_FragCoord.xy);
	outputColor = vec4(c, inputColor.a);
}`;

class GradeEffect extends Effect {
  constructor() {
    super('GradeEffect', GRADE_FRAG, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map([
        ['uDither', new THREE.Uniform(1)],
        ['uExposure', new THREE.Uniform(1)],
        ['uSaturation', new THREE.Uniform(1.04)],
        ['uContrast', new THREE.Uniform(1.0)],
        ['uShadowTint', new THREE.Uniform(new THREE.Vector3(0.95, 1.0, 1.06))],
        ['uHighTint', new THREE.Uniform(new THREE.Vector3(1.04, 1.0, 0.94))],
        ['uWarmth', new THREE.Uniform(0.5)],
        ['uBlackLift', new THREE.Uniform(0)],
        ['uToe', new THREE.Uniform(0.0008)],
        ['uEase', new THREE.Uniform(2.6)],
        ['uVeil', new THREE.Uniform(0.005)],
        ['uWhite', new THREE.Uniform(1)],
        ['uCurve', new THREE.Uniform(0.2)],
        ['uVibrance', new THREE.Uniform(0.12)],
        ['tMeter', new THREE.Uniform(null)],
        // key = metered log2 luminance of a sunlit street frame (gain 1); shade frames open up
        ['uMeter', new THREE.Uniform(new THREE.Vector4(-3.85, 0.8, 0.95, 1.65))],
      ]),
    });
    this.meter = new ExposureMeter();
    this.uniforms.get('tMeter').value = this.meter.texture;
  }
  update(renderer, inputBuffer, deltaTime) {
    this.meter.update(renderer, inputBuffer, deltaTime);
    this.uniforms.get('tMeter').value = this.meter.texture;
  }
}

// Exposure meter: the frame's log-average luminance (centre and street-level weighted, so a bright
// sky band doesn't dominate) reduced through a 64x64 mip chain, then eased over time in a 1x1
// target. Capture mode (zero delta time) meters the current frame directly.
const METER_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = vec4(position.xy, 0.0, 1.0);
}`;
class ExposureMeter {
  constructor() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.lumRT = new THREE.WebGLRenderTarget(64, 64, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true });
    const opt = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false };
    this.adapt = [new THREE.WebGLRenderTarget(1, 1, opt), new THREE.WebGLRenderTarget(1, 1, opt)];
    this.lumMat = new THREE.ShaderMaterial({
      uniforms: { tIn: { value: null } },
      vertexShader: METER_VERT,
      fragmentShader: /* glsl */ `
uniform sampler2D tIn;
varying vec2 vUv;
float lumAt(vec2 uv) { return dot(texture2D(tIn, uv).rgb, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
	vec2 o = vec2(0.25 / 64.0);
	float l = 0.25 * (lumAt(vUv + vec2(-o.x, -o.y)) + lumAt(vUv + vec2(o.x, -o.y)) + lumAt(vUv + vec2(-o.x, o.y)) + lumAt(vUv + vec2(o.x, o.y)));
	l = clamp(l, 0.002, 6.0);
	vec2 d = (vUv - vec2(0.5, 0.4)) * vec2(1.5, 1.9);
	float w = exp(-dot(d, d) * 1.6) + 0.08;
	gl_FragColor = vec4(log2(l) * w, w, 0.0, 1.0);
}`,
      depthTest: false,
      depthWrite: false,
    });
    this.adaptMat = new THREE.ShaderMaterial({
      uniforms: { tLum: { value: this.lumRT.texture }, tPrev: { value: null }, uBlend: { value: 1 } },
      vertexShader: METER_VERT,
      fragmentShader: /* glsl */ `
uniform sampler2D tLum;
uniform sampler2D tPrev;
uniform float uBlend;
varying vec2 vUv;
void main() {
	vec4 m = textureLod(tLum, vec2(0.5), 6.0);
	float cur = m.x / max(m.y, 1e-4);
	float prev = texture2D(tPrev, vec2(0.5)).r;
	gl_FragColor = vec4(mix(prev, cur, uBlend), 0.0, 0.0, 1.0);
}`,
      depthTest: false,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(geo, this.lumMat);
    this.mesh.frustumCulled = false;
    this.i = 0;
    this.first = true;
    this.enabled = true;
  }
  get texture() {
    return this.adapt[this.i].texture;
  }
  update(renderer, inputBuffer, dt) {
    if (!this.enabled) return;
    const prevRT = renderer.getRenderTarget();
    this.lumMat.uniforms.tIn.value = inputBuffer.texture;
    this.mesh.material = this.lumMat;
    renderer.setRenderTarget(this.lumRT);
    renderer.render(this.mesh, this.camera);
    const src = this.adapt[this.i], dst = this.adapt[1 - this.i];
    this.adaptMat.uniforms.tPrev.value = src.texture;
    // eye-like adaptation in play (about a second), instant for single-frame captures
    this.adaptMat.uniforms.uBlend.value = this.first || !(dt > 0) ? 1 : 1 - Math.exp(-dt * 1.6);
    this.mesh.material = this.adaptMat;
    renderer.setRenderTarget(dst);
    renderer.render(this.mesh, this.camera);
    this.i = 1 - this.i;
    this.first = false;
    renderer.setRenderTarget(prevRT);
  }
  read(renderer) {
    const buf = new Uint16Array(4);
    renderer.readRenderTargetPixels(this.adapt[this.i], 0, 0, 1, 1, buf);
    return THREE.DataUtils.fromHalfFloat(buf[0]);
  }
}

// Sun shafts (high / ultra): a single-pass radial march from each pixel toward the sun's screen
// position over the depth buffer, gated on occluders near the sun; open sky near the sun (depth at the far plane, above the
// horizon) scatters light along the ray, so shafts stream through foliage and past cornices.
const SHAFT_FRAG = /* glsl */ `
uniform vec2 uSunUv;
uniform float uStrength;
uniform vec3 uShaftColor;
uniform float uAspect;
uniform vec3 uHz;
void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
	outputColor = vec4(0.0);
	if (uStrength <= 0.0) return;
	// only where something actually breaks up the sun (foliage, a cornice, a tower) do shafts
	// form: a sun in open sky has no shadowed air beside it, and the march drew a radial filter
	// across the clear sky. A ring of samples around the sun measures how much of it is occluded
	float occ = 0.0;
	for (int k = 0; k < 6; k++) {
		float an = float(k) * 1.0472 + 0.35;
		vec2 o = vec2(cos(an) / uAspect, sin(an));
		vec2 p1 = clamp(uSunUv + o * 0.045, 0.0, 1.0), p2 = clamp(uSunUv + o * 0.1, 0.0, 1.0);
		occ += 1.0 - step(0.99999, readDepth(p1)) * step(0.0, dot(vec3(p1, 1.0), uHz));
		occ += 1.0 - step(0.99999, readDepth(p2)) * step(0.0, dot(vec3(p2, 1.0), uHz));
	}
	float gate = smoothstep(0.12, 0.45, occ / 12.0);
	if (gate <= 0.0) return;
	const int N = 26;
	vec2 d = (uSunUv - uv) / float(N);
	float j = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
	vec2 p = uv + d * j;
	float acc = 0.0, w = 1.0;
	for (int i = 0; i < N; i++) {
		float sky = step(0.99999, readDepth(p)) * step(0.0, dot(vec3(p, 1.0), uHz));
		float r = length((uSunUv - p) * vec2(uAspect, 1.0));
		acc += sky * w * exp(-r * 7.0);
		w *= 0.965;
		p += d;
	}
	float fall = exp(-length((uSunUv - uv) * vec2(uAspect, 1.0)) * 3.2);
	// a roofline or chimney against the sun keeps its silhouette: little lit air lies in front of a
	// near facade (at full strength the shafts laid a grey veil over the rooftops around the sun)
	float own = step(0.99999, depth) * step(0.0, dot(vec3(uv, 1.0), uHz));
	outputColor = vec4(uShaftColor * (acc / float(N)) * fall * uStrength * gate * mix(0.4, 1.0, own), 0.0);
}`;

// Sharpening (after AA), on display (sRGB) values so shade is sharpened as the eye sees it.
// - Sky pixels (from the depth buffer, with a soft roll-off over the last 5% before the far plane)
//   are left exactly as rendered: no rings around globes, lamp posts or crowns, no mottled sky.
// - Everything else gets a mild contrast-adaptive sharpen (uSharp scales the CAS weight, 1 = the
//   full 0.2) plus a small-radius (2 px), luminance-only, edge-aware clarity (uClarity). Areas of
//   near-zero local variance (car paint, skin, flat paint) are pulled back.
// - Overshoot is held to a few levels (uLim: x, y = share of the local range and the cap the CAS
//   may pass the local maximum by; z, w = how far the result may rise above / sink below the
//   unsharpened value), and nothing is pushed toward black, so no white halos on edges, no dark
//   rings or inked outlines and no crushed blacks.
// - It used to run at full CAS weight, 2.6x clarity and up to 20/255 of overshoot: more than twice
//   the pixel-scale energy of the unsharpened image and bright halos on one pixel in seven, read as
//   over-sharpened, noisy textures, white edge halos and crawling speckle on brick and leaves.
//   Now it adds about 40% to the pixel-scale energy and 11% to the 2-5 px detail, and one pixel in
//   ninety passes the local maximum by more than 6 levels.
// - The near field (the first 40 m, fading out by 80 m; not water, not sky) gets more: a cored,
//   clamped, luminance-only unsharp mask on top (uNear, uNearLim), held within 4 levels of the
//   unsharpened 3x3 range. There it adds about 63% to the pixel-scale energy and 17% to the 2-5 px
//   detail (the old full-strength pass: 114% and 29%), so close brick, bark, paint and knit read
//   crisp again, and one pixel in five hundred passes the local maximum by more than 6 levels.
// It is the last colour pass, so it also adds the final-output dither.
const SHARPEN_FRAG = /* glsl */ `
uniform float uSharp;
uniform float uClarity;
uniform vec4 uLim;
uniform vec4 uNear;
uniform vec4 uNearLim;
uniform float uNearK;
uniform vec3 uAdapt;
uniform vec3 uPeak;
uniform vec2 uCamNF;
uniform vec4 uRowY;
uniform vec3 uTanW;
${DISPLAY_GLSL}
const vec3 LUMW = vec3(0.2126, 0.7152, 0.0722);
vec3 tapD(vec2 uv, vec2 o) { return toDisplay(texture2D(inputBuffer, uv + o * texelSize).rgb); }
void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
	vec3 c0 = inputColor.rgb;
	// sky: linear view distance from the perspective depth, rolled off over the last 5%
	float viewZ = uCamNF.x * uCamNF.y / max(uCamNF.y - depth * (uCamNF.y - uCamNF.x), 1e-4);
	float ground = 1.0 - smoothstep(0.95, 0.995, viewZ / uCamNF.y);
	// near field: the first uNear.z-uNear.w metres, not water (the water pass writes no depth, so a
	// pixel whose depth lies below the pond surface is seen through water)
	float worldY = dot(uRowY.xyz, vec3((uv * 2.0 - 1.0) * uTanW.xy * viewZ, -viewZ)) + uRowY.w;
	float nf = (1.0 - smoothstep(uNear.z, uNear.w, viewZ)) * smoothstep(uTanW.z - 0.12, uTanW.z + 0.03, worldY) * ground;
	vec3 c = toDisplay(c0);
	vec3 s = c;
	if (ground > 0.0) {
		vec3 a = tapD(uv, vec2(0.0, -1.0)), b = tapD(uv, vec2(-1.0, 0.0));
		vec3 d = tapD(uv, vec2(1.0, 0.0)), e = tapD(uv, vec2(0.0, 1.0));
		vec3 f = tapD(uv, vec2(-1.0, -1.0)), g = tapD(uv, vec2(1.0, -1.0));
		vec3 h = tapD(uv, vec2(-1.0, 1.0)), k = tapD(uv, vec2(1.0, 1.0));
		// near-zero local variance (car paint, skin, flat paint) is pulled back; any grain is not
		float l0 = dot(c, LUMW);
		float la = dot(a, LUMW), lb = dot(b, LUMW), ld = dot(d, LUMW), le = dot(e, LUMW);
		float lf = dot(f, LUMW), lg = dot(g, LUMW), lh = dot(h, LUMW), lk = dot(k, LUMW);
		float lm = (l0 + la + lb + ld + le + lf + lg + lh + lk) / 9.0;
		float lv = ((l0 - lm) * (l0 - lm) + (la - lm) * (la - lm) + (lb - lm) * (lb - lm) + (ld - lm) * (ld - lm) + (le - lm) * (le - lm)
			+ (lf - lm) * (lf - lm) + (lg - lm) * (lg - lm) + (lh - lm) * (lh - lm) + (lk - lm) * (lk - lm)) / 9.0;
		float gain = smoothstep(0.0008, 0.0035, sqrt(lv)) * ground;
		// contrast-adaptive gain for all three terms: texture whose 3x3 range is
		// already high (brick against mortar, carved stone, leaf against sky) gets less, and a pixel
		// standing alone above or below all its neighbours (a single-pixel peak, about to alias)
		// gets less again. Full gain stayed on high-contrast fine detail, and brick and stone
		// sparkled pixel by pixel and crawled as the camera moved.
		float lmn = min(min(min(min(la, lb), min(ld, le)), min(min(lf, lg), min(lh, lk))), l0);
		float lmx = max(max(max(max(la, lb), max(ld, le)), max(max(lf, lg), max(lh, lk))), l0);
		float bl = (4.0 * l0 + 2.0 * (la + lb + ld + le) + (lf + lg + lh + lk)) * 0.0625;
		float hp = l0 - bl;
		float adapt = (1.0 - (1.0 - uAdapt.z) * smoothstep(uAdapt.x, uAdapt.y, lmx - lmn))
			* (1.0 - uPeak.z * smoothstep(uPeak.x, uPeak.y, abs(hp) / max(lmx - lmn, 1e-3)));
		// contrast-adaptive sharpen
		vec3 mn = min(min(min(a, b), min(d, e)), c);
		vec3 mx = max(max(max(a, b), max(d, e)), c);
		vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, 1e-4), 0.0, 1.0));
		vec3 w = -amp * 0.2 * uSharp * gain * adapt;
		s = (c + (a + b + d + e) * w) / (1.0 + 4.0 * w);
		vec3 r = mx - mn;
		s = clamp(s, mn - r * 0.04, mx + min(r * uLim.x, vec3(uLim.y)));
		// edge-aware clarity (2 px, luminance only)
		float acc = l0, ws = 1.0;
		for (int i = 0; i < 8; i++) {
			vec2 o = i == 0 ? vec2(2.0, 0.0) : i == 1 ? vec2(-2.0, 0.0) : i == 2 ? vec2(0.0, 2.0) : i == 3 ? vec2(0.0, -2.0)
				: i == 4 ? vec2(2.0, 2.0) : i == 5 ? vec2(-2.0, -2.0) : i == 6 ? vec2(2.0, -2.0) : vec2(-2.0, 2.0);
			float li = dot(tapD(uv, o), LUMW);
			float wi = exp(-((li - l0) * (li - l0)) / (0.06 * 0.06));
			acc += wi * li;
			ws += wi;
		}
		float dl = clamp(l0 - acc / ws, -0.05, 0.05) * (uClarity + uNear.y * nf) * gain * adapt;
		float ls = dot(s, LUMW);
		s *= (ls + dl) / max(ls, 1e-3);
		// near-field crispness: a mild luminance-only unsharp mask (3x3), cored below about a level
		// so no grain or dither is lifted and kept out of deep shade; the whole near-field result is
		// then held within a few levels of the unsharpened 3x3 luminance range, so textures gain
		// contrast without edge halos or dark rings
		if (nf > 0.0) {
			hp *= smoothstep(uNearLim.z, 2.5 * uNearLim.z, abs(hp));
			float ln = dot(s, LUMW);
			float lt = ln + clamp(hp * uNear.x, -uNearLim.x, uNearLim.x) * nf * gain * adapt * smoothstep(uNearLim.w, 3.0 * uNearLim.w, l0);
			lt = mix(lt, clamp(lt, lmn - uNearLim.y, lmx + uNearLim.y), nf);
			s *= lt / max(ln, 1e-3);
		}
		// dark side: never far below the unsharpened value, and nothing toward black; bright side capped
		float limK = 1.0 + uNearK * nf;
		s = max(s, c - uLim.w * limK * smoothstep(0.09, 0.3, c));
		s = min(s, c + uLim.z * limK);
		// and never sharpened up into clipping: the grade's white point peaks at 253/255
		s = min(s, max(c, vec3(0.992)));
	}
	s = clamp(s + (gHash(gl_FragCoord.xy) - 0.5) * (0.8 / 255.0), 0.0, 1.0);
	outputColor = vec4(toLinear(s), inputColor.a);
}`;

class SharpenEffect extends Effect {
  constructor() {
    super('SharpenEffect', SHARPEN_FRAG, {
      blendFunction: BlendFunction.SRC,
      attributes: EffectAttribute.CONVOLUTION | EffectAttribute.DEPTH,
      uniforms: new Map([
        ['uSharp', new THREE.Uniform(0.45)],
        ['uClarity', new THREE.Uniform(0.7)],
        ['uLim', new THREE.Uniform(new THREE.Vector4(0.1, 0.02, 0.035, 0.03))],
        // near field: x unsharp amount, y extra clarity, z/w fade start/end (m)
        ['uNear', new THREE.Uniform(new THREE.Vector4(0.52, 0.87, 40, 80))],
        // x clamp of the near term, y margin around the unsharpened 3x3 range, z coring level, w shade level
        ['uNearLim', new THREE.Uniform(new THREE.Vector4(0.03, 0.016, 0.0025, 0.04))],
        ['uNearK', new THREE.Uniform(0.5)],
        // contrast-adaptive gain: x/y 3x3 luminance range over which it falls to z
        ['uAdapt', new THREE.Uniform(new THREE.Vector3(0.04, 0.2, 0.4))],
        // single-pixel peaks: x/y |high-pass| / range over which the gain drops by z
        ['uPeak', new THREE.Uniform(new THREE.Vector3(0.3, 0.6, 0.85))],
        ['uCamNF', new THREE.Uniform(new THREE.Vector2(0.1, 4000))],
        // camera-to-world row for y, 1 / projection scale (x, y), water level
        ['uRowY', new THREE.Uniform(new THREE.Vector4(0, 1, 0, 0))],
        ['uTanW', new THREE.Uniform(new THREE.Vector3(1, 1, -0.3))],
      ]),
    });
  }
}

class SunShaftsEffect extends Effect {
  constructor() {
    super('SunShaftsEffect', SHAFT_FRAG, {
      blendFunction: BlendFunction.ADD,
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map([
        ['uSunUv', new THREE.Uniform(new THREE.Vector2(0.5, 0.5))],
        ['uStrength', new THREE.Uniform(0)],
        ['uShaftColor', new THREE.Uniform(new THREE.Vector3(1, 0.8, 0.6))],
        ['uAspect', new THREE.Uniform(16 / 9)],
        ['uHz', new THREE.Uniform(new THREE.Vector3())],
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
  ao.configuration.aoRadius = 1.5;
  ao.configuration.distanceFalloff = 0.8;
  ao.configuration.intensity = 1.9; // (stacked on the sun shadow and the sky fill's own falloff it crushed the shade)
  ao.configuration.color = new THREE.Color(0.03, 0.04, 0.07);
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
  const shafts = new SunShaftsEffect();
  const sharpen = new SharpenEffect();
  let sharpPass = null;
  const shaftU = shafts.uniforms;
  let shaftsOn = false;
  const vignette = new VignetteEffect({ offset: 0.35, darkness: 0.3 });
  const smaa = new SMAAEffect({ preset: SMAAPreset.HIGH, edgeDetectionMode: EdgeDetectionMode.COLOR });
  const fxaa = new FXAAEffect();

  const extra = { afterAO: [] };
  const enabled = { ao: true, bloom: true, vignette: true, smaa: true, grade: true, sharpen: true };
  // debug: ?postoff=ao,bloom disables passes for A/B captures
  const urlQ = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
  for (const k of (urlQ.get('postoff') || '').split(',')) if (k in enabled) enabled[k] = false;
  // ?postoff=meter freezes auto exposure at unity gain; ?shadowprofile reports the metered log2 luminance
  if ((urlQ.get('postoff') || '').split(',').includes('meter')) grade.uniforms.get('uMeter').value.set(0, 0, 1, 1);
  const meterProfile = urlQ.has('shadowprofile');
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
    releasePass(sharpPass);
    sharpPass = null;
    composer.addPass(renderPass);
    if (s.ao && enabled.ao) {
      const hi = s.name === 'high' || s.name === 'ultra';
      ao.setQualityMode(s.name === 'ultra' ? 'High' : hi ? 'Medium' : 'Low');
      ao.configuration.halfRes = !hi;
      composer.addPass(ao);
    }
    for (const p of extra.afterAO) composer.addPass(p);
    const fx = [];
    shaftsOn = s.name === 'high' || s.name === 'ultra';
    if (shaftsOn) fx.push(shafts);
    if (s.bloom && enabled.bloom) fx.push(bloom);
    fx.push(grade);
    if (enabled.vignette) fx.push(vignette);
    mainPass = new EffectPass(camera, ...fx);
    composer.addPass(mainPass);
    if (enabled.smaa) {
      aaPass = new EffectPass(camera, s.smaa ? smaa : fxaa);
      composer.addPass(aaPass);
    } else aaPass = null;
    const sharpOn = s.name !== 'low' && enabled.sharpen;
    // the last colour pass dithers the final output (the grade only when nothing follows it)
    grade.uniforms.get('uDither').value = sharpOn ? 0 : 1;
    if (sharpOn) {
      sharpen.uniforms.get('uSharp').value = s.name === 'medium' ? 0.4 : 0.45;
      sharpen.uniforms.get('uClarity').value = s.name === 'medium' ? 0.5 : 0.7;
      // (medium has no MSAA: its near-field boost stays at about 70%, so stair-stepped edges are not
      // drawn out)
      const nu = sharpen.uniforms.get('uNear').value;
      nu.x = s.name === 'medium' ? 0.36 : 0.52;
      nu.y = s.name === 'medium' ? 0.6 : 0.87;
      sharpPass = new EffectPass(camera, sharpen);
      composer.addPass(sharpPass);
    }
    fitPingPong(composer.multisampling);
    composer.setSize(undefined, undefined, false);
  }

  // Only targets that geometry is rasterized into need MSAA. The composer gives its ping-pong
  // buffer the beauty buffer's samples (at 720p two more 4x colour and depth buffers, about 42 MB;
  // 95 MB at 1080p), but fullscreen passes write every sample of a pixel alike, so they resolve to
  // the same pixels without it. The buffers alternate per swapping pass: the ping-pong buffer keeps
  // MSAA only when an extra pass that draws meshes (the water surface) lands on it.
  function fitPingPong(ms) {
    let inBeauty = true, geoOnPingPong = false;
    for (const p of composer.passes) {
      if (!p.enabled) continue;
      if (inBeauty && extra.afterAO.includes(p)) geoOnPingPong = true;
      if (p.needsSwap) inBeauty = !inBeauty;
    }
    const ob = composer.outputBuffer;
    const want = geoOnPingPong ? ms : 0;
    if (ob.samples !== want) {
      ob.samples = want;
      ob.dispose();
    }
  }

  const gradeU = grade.uniforms;
  const _sv = new THREE.Vector3(), _cf = new THREE.Vector3(), _cr = new THREE.Vector3(), _cu = new THREE.Vector3();
  function updateShafts(el, n) {
    if (!shaftsOn || !ctx.sky) return;
    const sd = ctx.sky.sunDir;
    camera.matrixWorld.extractBasis(_cr, _cu, _cf);
    _cf.negate();
    const facing = sd.dot(_cf);
    const overcast = ctx.sky.weather?.overcast ?? 0;
    // strongest with a low sun in front of the camera; gone at night, overcast, or sun behind
    const k = THREE.MathUtils.smoothstep(facing, 0.05, 0.45) * THREE.MathUtils.smoothstep(el, -1.5, 2) * (1 - THREE.MathUtils.smoothstep(el, 25, 55) * 0.6) * (1 - n) * (1 - Math.min(1, overcast * 1.4));
    if (k <= 0) return void (shaftU.get('uStrength').value = 0);
    _sv.copy(camera.position).addScaledVector(sd, 1000).project(camera);
    // a sun just outside the frame must not leave a glow blob (a ghost) pinned to the frame edge
    const off = Math.max(Math.abs(_sv.x), Math.abs(_sv.y)) - 1;
    shaftU.get('uStrength').value = k * (1 - THREE.MathUtils.smoothstep(off, -0.15, 0.3));
    shaftU.get('uSunUv').value.set(_sv.x * 0.5 + 0.5, _sv.y * 0.5 + 0.5);
    shaftU.get('uAspect').value = camera.aspect;
    const ty = Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5), tx = ty * camera.aspect;
    // view-ray height (sign only) as a linear function of uv: above the horizon = sky candidate
    const ay = _cr.y * tx, by = _cu.y * ty;
    shaftU.get('uHz').value.set(2 * ay, 2 * by, _cf.y - ay - by);
    const c = ctx.sky.sunColor;
    shaftU.get('uShaftColor').value.set(c.r, c.g, c.b).multiplyScalar(0.34);
  }
  const api = {
    name: 'post',
    composer,
    ao,
    bloom,
    sharpen,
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
      // the sharpen pass reads linear view distance from depth (sky is left untouched)
      sharpen.uniforms.get('uCamNF').value.set(camera.near, camera.far);
      // (and rebuilds world height from it, to leave water out of the near-field sharpen)
      const me = camera.matrixWorld.elements, pe = camera.projectionMatrix.elements;
      sharpen.uniforms.get('uRowY').value.set(me[1], me[5], me[9], me[13]);
      sharpen.uniforms.get('uTanW').value.set(1 / pe[0], 1 / pe[5], Math.max(ctx.water?.level ?? -1.2, ctx.water?.pondLevel ?? -0.3));
      if (meterProfile) ctx.engine.stats.meterLog2 = +grade.meter.read(renderer).toFixed(3);
      // time-of-day grade: warm golden afternoon, neutral-cool night
      const n = ctx.sky?.nightFactor ?? 0;
      const el = ctx.sky?.sunElevation ?? 30;
      const golden = THREE.MathUtils.smoothstep(el, -2, 4) * (1 - THREE.MathUtils.smoothstep(el, 14, 30));
      gradeU.get('uWarmth').value = 0.18 + golden * 0.06 - n * 0.18; // (a stronger golden push drifted muddy brown)
      api.grade.highTint.set(1.012 + golden * 0.006, 1.0, 0.985 - golden * 0.008).lerp(new THREE.Vector3(1.02, 1.0, 0.97), n);
      api.grade.shadowTint.set(0.9, 0.975, 1.12).lerp(new THREE.Vector3(0.94, 0.98, 1.07), n);
      gradeU.get('uSaturation').value = 1.02 + golden * 0.08 - n * 0.08;
      // black point: a toe toward true black by day, the old shadow lift at night
      gradeU.get('uBlackLift').value = 0.005 * n;
      gradeU.get('uToe').value = 0.0008 * (1 - n);
      gradeU.get('uEase').value = 2.6 * (1 - n);
      gradeU.get('uVeil').value = 0.005 * (1 - n);
      // white point by day (night frames, lamps and neon, keep their grade)
      gradeU.get('uWhite').value = 1 - n;
      // daytime: only the sun disc and true hot spots bloom (no halos on sunlit clear-coat)
      // low golden sun: higher threshold and less spread, so the disc doesn't wash a third of the frame
      bloom.intensity = (0.28 - golden * 0.04) * (1 - n) + n;
      bloom.luminanceMaterial.threshold = (3.2 + golden * 1.6) * (1 - n) + n * 0.85;
      updateShafts(el, n);
      // the sun in frame: its glare blooms into a soft blaze (not a small hard disc)
      if (shaftsOn) {
        const sk = shaftU.get('uStrength').value;
        // (a stronger, lower-threshold blaze lifted the sky around the sun by 20-30 levels: a veil;
        // r20: eased again, the rooftops around the sun dissolved into grey)
        bloom.intensity += 0.35 * sk;
        bloom.luminanceMaterial.threshold *= 1 - 0.2 * sk;
        // (r21: and a tighter spread: at the full radius the sun's bloom still laid a grey veil a
        // fifth of the frame wide over the rooftops and chimneys around it)
        bloom.mipmapBlurPass.radius = 0.72 - 0.17 * sk;
      }
      // metering: looking into a low sun, expose for the bright sky so the skyline reads as a
      // contrasty silhouette and the sunset keeps its colour (instead of a washed haze)
      if (ctx.sky) {
        camera.matrixWorld.extractBasis(_cr, _cu, _cf);
        const facing = -_cf.dot(ctx.sky.sunDir);
        const k = THREE.MathUtils.smoothstep(facing, 0.25, 0.85) * (1 - THREE.MathUtils.smoothstep(el, 6, 16)) * THREE.MathUtils.smoothstep(el, -3, 0.5) * (1 - n);
        gradeU.get('uExposure').value = 1 - 0.18 * k;
        gradeU.get('uCurve').value = 0.2 + 0.16 * k;
        // backlit: facades facing the camera go toward silhouette instead of evenly lit tan
        if (ctx.sky.envIntensity != null) scene.environmentIntensity = ctx.sky.envIntensity * (1 - 0.45 * k);
      }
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
