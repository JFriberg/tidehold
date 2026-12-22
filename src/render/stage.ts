import { setArtPeek } from '../art/kit';
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SEA, MAP } from '../sim/config';
import type { Game } from '../sim/game';
import { AOPass } from './ao';

export type Quality = 'low' | 'medium' | 'high';

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const SKY_FRAG = /* glsl */ `
precision highp float;
varying vec3 vDir;
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uMoonDir;
uniform float uStars;
uniform float uTime;
float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.5));
  col = mix(col, uGround, smoothstep(0.0, -0.18, h));
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunColor * (smoothstep(0.9993, 0.9997, sd) * 8.0 + pow(sd, 90.0) * 0.5 + pow(sd, 8.0) * 0.12);
  float md = max(dot(d, uMoonDir), 0.0);
  col += vec3(0.75, 0.82, 1.0) * uStars * (smoothstep(0.9990, 0.9994, md) * 2.2 + pow(md, 60.0) * 0.18);
  if (uStars > 0.01 && h > 0.0) {
    vec3 g = floor(d * 190.0);
    float s = hash(g);
    float tw = 0.7 + 0.3 * sin(uTime * 1.7 + s * 97.0);
    col += vec3(0.85, 0.9, 1.0) * step(0.9972, s) * uStars * tw * smoothstep(0.0, 0.25, h) * 1.3;
  }
  gl_FragColor = vec4(col, 1.0);
}`;

const WATER_VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const WATER_FRAG = /* glsl */ `
precision highp float;
varying vec3 vWorld;
uniform sampler2D uHeight;
uniform float uMap;
uniform float uTime;
uniform float uLevel;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uSky;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform float uFoam;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float waves(vec2 p) {
  float t = uTime;
  float h = 0.0;
  h += sin(dot(p, vec2(0.42, 0.31)) + t * 0.9) * 0.5;
  h += sin(dot(p, vec2(-0.27, 0.58)) * 1.7 + t * 1.2) * 0.28;
  h += sin(dot(p, vec2(0.83, -0.44)) * 2.9 + t * 1.7) * 0.14;
  h += (vnoise(p * 1.6 + vec2(t * 0.35, -t * 0.22)) - 0.5) * 0.5;
  h += (vnoise(p * 4.1 - vec2(t * 0.5, t * 0.3)) - 0.5) * 0.2;
  return h;
}
void main() {
  vec2 p = vWorld.xz;
  vec2 uv = p / uMap;
  float ground = 0.0;
  if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) ground = texture2D(uHeight, uv).r * 32.0;
  float depth = uLevel - ground;
  float e = 0.18;
  float h0 = waves(p);
  float hx = waves(p + vec2(e, 0.0));
  float hz = waves(p + vec2(0.0, e));
  vec3 n = normalize(vec3(-(hx - h0) / e * 0.11, 1.0, -(hz - h0) / e * 0.11));
  vec3 v = normalize(cameraPosition - vWorld);
  float fres = 0.03 + 0.97 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
  float shallow = smoothstep(0.0, 2.4, depth);
  vec3 body = mix(uShallow, uDeep, shallow);
  vec3 col = mix(body, uSky, clamp(fres, 0.0, 0.85));
  vec3 r = reflect(-uSunDir, n);
  col += uSunColor * pow(max(dot(r, v), 0.0), 220.0) * 2.5;
  col += uSunColor * pow(max(dot(r, v), 0.0), 24.0) * 0.08;
  // foam where the water meets the land
  float edge = 1.0 - smoothstep(0.0, 0.42, depth + h0 * 0.06);
  float lace = vnoise(p * 3.2 + vec2(uTime * 0.4, uTime * 0.15));
  float band = smoothstep(0.35, 0.75, sin((depth * 9.0 - uTime * 1.3)) * 0.5 + 0.5);
  float foam = clamp(edge * (0.55 + 0.45 * lace) + (1.0 - smoothstep(0.1, 0.95, depth)) * band * lace * 0.5, 0.0, 1.0) * uFoam;
  col = mix(col, vec3(0.92, 0.96, 1.0) * (0.25 + 0.75 * length(uSky) * 0.8 + 0.2), foam);
  float alpha = mix(0.5, 0.94, shallow);
  alpha = max(alpha, foam);
  alpha = max(alpha, fres * 0.8);
  if (depth < -0.02) alpha = 0.0;
  float dist = length(cameraPosition - vWorld);
  float fog = smoothstep(uFogNear, uFogFar, dist);
  col = mix(col, uFogColor, fog);
  gl_FragColor = vec4(col, alpha);
}`;

const lerp3 = (out: THREE.Color, a: THREE.Color, b: THREE.Color, t: number): THREE.Color => out.copy(a).lerp(b, t);
const C = (r: number, g: number, b: number): THREE.Color => new THREE.Color(r, g, b);

const SKY = {
  dayTop: C(0.17, 0.4, 0.78), dayHor: C(0.6, 0.76, 0.9),
  duskTop: C(0.16, 0.2, 0.42), duskHor: C(0.95, 0.5, 0.26),
  nightTop: C(0.008, 0.014, 0.036), nightHor: C(0.03, 0.05, 0.095),
  daySun: C(1.0, 0.95, 0.84), duskSun: C(1.0, 0.56, 0.28),
  dayDeep: C(0.03, 0.16, 0.25), dayShallow: C(0.14, 0.5, 0.52),
  nightDeep: C(0.004, 0.012, 0.03), nightShallow: C(0.02, 0.06, 0.09),
};

/** Renderer, camera, sky, sun/moon, water and post-processing. */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(38, 1, 0.5, 900);
  readonly sun = new THREE.DirectionalLight(0xffffff, 3);
  readonly hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  readonly sunDir = new THREE.Vector3(0.4, 0.8, 0.3);
  readonly moonDir = new THREE.Vector3(-0.3, 0.7, -0.4);
  /** Direction the key light actually comes from (sun by day, moon by night). */
  readonly lightDir = new THREE.Vector3();
  quality: Quality = 'high';
  width = 1;
  height = 1;
  time = 0;
  shake = 0;

  private composer!: EffectComposer;
  private bloom!: UnrealBloomPass;
  private ao!: AOPass;
  private readonly sky: THREE.Mesh;
  private readonly skyMat: THREE.ShaderMaterial;
  private readonly water: THREE.Mesh;
  private readonly waterMat: THREE.ShaderMaterial;
  private readonly heightTex: THREE.DataTexture;
  private heightVersion = -1;
  private readonly fog = new THREE.Fog(0x9fc0e0, 110, 380);
  private readonly tmpA = new THREE.Color();
  private readonly tmpB = new THREE.Color();
  private readonly tmpC = new THREE.Color();
  private readonly focus = new THREE.Vector3(MAP / 2, 6, MAP / 2);
  private focusDist = 40;

  constructor(readonly canvas: HTMLCanvasElement) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', alpha: false, stencil: false });
    this.renderer = renderer;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.info.autoReset = false;

    this.scene.fog = this.fog;
    this.scene.add(this.hemi);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.035;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
      uniforms: {
        uTop: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uGround: { value: new THREE.Color() },
        uSunDir: { value: this.sunDir },
        uSunColor: { value: new THREE.Color() },
        uMoonDir: { value: this.moonDir },
        uStars: { value: 0 },
        uTime: { value: 0 },
      },
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), this.skyMat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);

    this.heightTex = new THREE.DataTexture(new Uint8Array(MAP * MAP), MAP, MAP, THREE.RedFormat, THREE.UnsignedByteType);
    this.heightTex.magFilter = THREE.LinearFilter;
    this.heightTex.minFilter = THREE.LinearFilter;
    this.heightTex.wrapS = this.heightTex.wrapT = THREE.ClampToEdgeWrapping;

    this.waterMat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      transparent: true,
      depthWrite: false,
      fog: false,
      uniforms: {
        uHeight: { value: this.heightTex },
        uMap: { value: MAP },
        uTime: { value: 0 },
        uLevel: { value: 2.55 },
        uSunDir: { value: this.lightDir },
        uSunColor: { value: new THREE.Color() },
        uDeep: { value: new THREE.Color() },
        uShallow: { value: new THREE.Color() },
        uSky: { value: new THREE.Color() },
        uFogColor: { value: this.fog.color },
        uFogNear: { value: this.fog.near },
        uFogFar: { value: this.fog.far },
        uFoam: { value: 1 },
      },
    });
    const wg = new THREE.PlaneGeometry(1800, 1800, 1, 1);
    wg.rotateX(-Math.PI / 2);
    this.water = new THREE.Mesh(wg, this.waterMat);
    this.water.position.set(MAP / 2, 2.55, MAP / 2);
    this.water.renderOrder = 5;
    this.water.frustumCulled = false;
    this.scene.add(this.water);

    this.buildComposer();
  }

  private buildComposer(): void {
    const r = this.renderer;
    const q = this.quality;
    const samples = q === 'low' ? 0 : 4;
    const size = r.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(Math.max(2, size.x), Math.max(2, size.y), {
      type: THREE.HalfFloatType,
      samples,
      depthBuffer: true,
    });
    target.depthTexture = new THREE.DepthTexture(Math.max(2, size.x), Math.max(2, size.y));
    target.depthTexture.type = THREE.UnsignedIntType;
    this.composer?.dispose();
    this.composer = new EffectComposer(r, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.ao = new AOPass(this.camera);
    this.ao.enabled = q === 'high';
    this.composer.addPass(this.ao);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.35, 0.6, 0.92);
    this.bloom.enabled = q !== 'low';
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    const shadow = q === 'high' ? 4096 : q === 'medium' ? 2048 : 1024;
    this.sun.shadow.mapSize.set(shadow, shadow);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
  }

  /**
   * Cut the view open at a level: everything from there up is left out of the picture (the sky,
   * the sea and the particles excepted). With the ground gone from over them, nothing below would
   * be lit rightly by a sun that still sees the ground, so the sun casts no shadows while it is cut.
   */
  setCut(level: number | null): void {
    if (level === null) this.renderer.clippingPlanes = [];
    else {
      // A hair above the level, so that ground whose top lies exactly on it is kept whole.
      this.cutPlane.constant = level + 0.01;
      this.renderer.clippingPlanes = [this.cutPlane];
    }
    this.sun.castShadow = level === null;
  }
  private readonly cutPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);

  private readonly peekSize = new THREE.Vector2();
  /**
   * The cursor is at (x, y) on the canvas, in CSS pixels, and what it points at lies `dist` away:
   * tree crowns between are thinned out in a window about three cells across there. No distance, no window.
   */
  setPeek(x: number, y: number, dist: number): void {
    if (!(dist > 0)) {
      setArtPeek(0, 0, 0);
      return;
    }
    const size = this.renderer.getDrawingBufferSize(this.peekSize);
    const k = size.x / Math.max(1, this.width);
    const perMetre = size.y / (2 * Math.tan((this.camera.fov * Math.PI) / 360) * dist);
    const radius = Math.min(size.y * 0.21, Math.max(size.y * 0.05, perMetre * 2.7));
    setArtPeek(x * k, size.y - y * k, radius);
  }

  setQuality(q: Quality): void {
    if (q === this.quality) return;
    this.quality = q;
    this.resize(true);
  }

  resize(force = false): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    const cap = this.quality === 'high' ? 2 : this.quality === 'medium' ? 1.5 : 1;
    const dpr = Math.min(window.devicePixelRatio || 1, cap);
    if (!force && w === this.width && h === this.height && dpr === this.renderer.getPixelRatio()) return;
    this.width = w;
    this.height = h;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.buildComposer();
  }

  /** Tell the stage what the camera is looking at, so the shadow map covers it. */
  setFocus(target: THREE.Vector3, distance: number): void {
    this.focus.copy(target);
    this.focusDist = distance;
  }

  private syncHeight(game: Game): void {
    const t = game.terrain;
    if (this.heightVersion === t.version) return;
    this.heightVersion = t.version;
    const data = this.heightTex.image.data as Uint8Array;
    // Where the tide does not reach - a pit or a mine inland, however deep - the sea is told the
    // ground stands above it, so that no water is drawn there.
    for (let i = 0; i < MAP * MAP; i++) data[i] = Math.min(255, (t.sea[i] ? t.h[i] : Math.max(t.h[i], SEA + 1)) * 8);
    this.heightTex.needsUpdate = true;
  }

  /** Sky, light and water follow the game's clock. */
  updateEnvironment(game: Game, dt: number): void {
    this.time += dt;
    this.syncHeight(game);
    const dark = game.darkness;
    const phase = game.phase;
    // The sun rises in the east (+x), climbs to the south and sets in the west.
    const dayT = Math.min(phase, 1);
    const sa = Math.PI * (0.04 + 0.92 * dayT);
    const elev = Math.sin(sa) * 0.95 + 0.06;
    this.sunDir.set(Math.cos(sa) * 0.9, elev, 0.42).normalize();
    const nightT = Math.max(0, phase - 1);
    const ma = Math.PI * (0.1 + 0.8 * nightT);
    this.moonDir.set(-Math.cos(ma) * 0.7, Math.sin(ma) * 0.7 + 0.35, -0.5).normalize();
    // Near the horizon the light warms up.
    const low = 1 - THREE.MathUtils.smoothstep(this.sunDir.y, 0.1, 0.5);
    const sunset = Math.max(low * (1 - dark), 0) * (phase < 1 ? 1 : 0.6);
    const u = this.skyMat.uniforms;
    lerp3(this.tmpA, SKY.dayTop, SKY.duskTop, sunset);
    (u.uTop.value as THREE.Color).copy(this.tmpA).lerp(SKY.nightTop, dark);
    lerp3(this.tmpB, SKY.dayHor, SKY.duskHor, sunset);
    const horizon = (u.uHorizon.value as THREE.Color).copy(this.tmpB).lerp(SKY.nightHor, dark);
    (u.uGround.value as THREE.Color).copy(horizon).multiplyScalar(0.55);
    const sunCol = lerp3(this.tmpC, SKY.daySun, SKY.duskSun, sunset);
    (u.uSunColor.value as THREE.Color).copy(sunCol).multiplyScalar(1 - dark);
    u.uStars.value = THREE.MathUtils.smoothstep(dark, 0.45, 1);
    u.uTime.value = this.time;

    // Key light: sun by day, moon by night, with a dip in between so the swap does not show.
    const useMoon = dark > 0.5;
    this.lightDir.copy(useMoon ? this.moonDir : this.sunDir);
    const swap = Math.abs(dark - 0.5) * 2; // 0 at the swap, 1 away from it
    if (useMoon) {
      this.sun.color.setRGB(0.55, 0.68, 1.0);
      this.sun.intensity = 0.62 * THREE.MathUtils.smoothstep(swap, 0, 0.6);
    } else {
      this.sun.color.copy(sunCol);
      this.sun.intensity = (3.1 - 0.5 * sunset) * THREE.MathUtils.smoothstep(swap, 0, 0.6);
    }
    this.hemi.color.setRGB(0.72, 0.84, 1.0).lerp(this.tmpA.setRGB(0.95, 0.74, 0.66), sunset * 0.45).lerp(this.tmpA.setRGB(0.2, 0.3, 0.62), dark);
    this.hemi.groundColor.setRGB(0.36, 0.33, 0.27).lerp(this.tmpA.setRGB(0.03, 0.04, 0.07), dark);
    this.hemi.intensity = 1.05 - 0.4 * sunset * (1 - dark) - 0.52 * dark;
    this.fog.color.copy(horizon);
    this.fog.near = 120 - 30 * dark;
    this.fog.far = 400 - 110 * dark;
    this.renderer.toneMappingExposure = 1.0 + 0.3 * dark;

    const wu = this.waterMat.uniforms;
    wu.uTime.value = this.time;
    wu.uLevel.value = game.waterLevel;
    this.water.position.y = game.waterLevel;
    (wu.uDeep.value as THREE.Color).copy(SKY.dayDeep).lerp(SKY.nightDeep, dark);
    (wu.uShallow.value as THREE.Color).copy(SKY.dayShallow).lerp(SKY.nightShallow, dark);
    (wu.uSky.value as THREE.Color).copy(horizon).lerp(u.uTop.value as THREE.Color, 0.35);
    (wu.uSunColor.value as THREE.Color).copy(this.sun.color).multiplyScalar(this.sun.intensity / 3);
    wu.uFogNear.value = this.fog.near;
    wu.uFogFar.value = this.fog.far;
    this.bloom.strength = 0.2 + 0.2 * dark;
  }

  private readonly sightMat = new THREE.Matrix4();
  private readonly sightLast = new THREE.Matrix4();
  private readonly sightView = new THREE.Frustum();
  private readonly sightShadow = new THREE.Frustum();
  private readonly sightOut: { view: THREE.Frustum; shadow: THREE.Frustum | null; eye: THREE.Vector3; moved: boolean } = { view: this.sightView, shadow: null, eye: new THREE.Vector3(), moved: true };

  /**
   * What the camera sees, and what the sun's shadow map covers, as they will be when this frame is drawn:
   * for views that draw only what is in sight. The shadow box is null while shadows are off; `moved` says
   * the camera is not where it was at the last call. Call it once a frame.
   */
  sight(): { view: THREE.Frustum; shadow: THREE.Frustum | null; eye: THREE.Vector3; moved: boolean } {
    this.fitShadow();
    const cam = this.camera;
    const out = this.sightOut;
    cam.updateMatrixWorld();
    this.sightMat.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    out.moved = !this.sightMat.equals(this.sightLast);
    this.sightLast.copy(this.sightMat);
    this.sightView.setFromProjectionMatrix(this.sightMat);
    out.eye.setFromMatrixPosition(cam.matrixWorld);
    out.shadow = null;
    if (this.sun.castShadow && this.renderer.shadowMap.enabled) {
      // The shadow camera is placed as the renderer will place it: at the light, looking at its target.
      const sc = this.sun.shadow.camera;
      this.sun.updateMatrixWorld();
      sc.position.setFromMatrixPosition(this.sun.matrixWorld);
      sc.lookAt(this.sun.target.position);
      sc.updateMatrixWorld();
      this.sightShadow.setFromProjectionMatrix(this.sightMat.multiplyMatrices(sc.projectionMatrix, sc.matrixWorldInverse));
      out.shadow = this.sightShadow;
    }
    return out;
  }

  private fitShadow(): void {
    const s = this.sun;
    const span = THREE.MathUtils.clamp(this.focusDist * 0.85 + 12, 26, 96);
    const cam = s.shadow.camera;
    cam.left = -span;
    cam.right = span;
    cam.top = span;
    cam.bottom = -span;
    cam.near = 1;
    cam.far = 320;
    // Snap the light's target to shadow-map texels so that the shadows do not swim when panning.
    const texel = (span * 2) / s.shadow.mapSize.x;
    const dir = this.lightDir;
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
    const up = new THREE.Vector3().crossVectors(dir, right).normalize();
    const fx = Math.round(this.focus.dot(right) / texel) * texel;
    const fy = Math.round(this.focus.dot(up) / texel) * texel;
    const fz = this.focus.dot(dir);
    s.target.position.copy(right).multiplyScalar(fx).addScaledVector(up, fy).addScaledVector(dir, fz);
    s.position.copy(s.target.position).addScaledVector(dir, 160);
    s.target.updateMatrixWorld();
    cam.updateProjectionMatrix();
  }

  addShake(amount: number): void {
    this.shake = Math.min(1.2, this.shake + amount);
  }

  render(dt: number): void {
    this.fitShadow();
    const cam = this.camera;
    this.sky.position.copy(cam.position);
    this.sky.scale.setScalar(cam.far * 0.9);
    let ox = 0, oy = 0;
    if (this.shake > 0.001) {
      const a = this.shake * this.shake * 0.5;
      ox = (Math.random() - 0.5) * a;
      oy = (Math.random() - 0.5) * a;
      cam.position.x += ox;
      cam.position.y += oy;
      cam.updateMatrixWorld();
      this.shake = Math.max(0, this.shake - dt * 2.4);
    }
    this.renderer.info.reset();
    this.composer.render(dt);
    if (ox || oy) {
      cam.position.x -= ox;
      cam.position.y -= oy;
    }
  }
}
