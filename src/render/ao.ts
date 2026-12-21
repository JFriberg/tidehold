import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// Screen-space ambient obscurance from the depth buffer alone (normals are rebuilt from depth).
const AO_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tDepth;
uniform vec2 uRes;
uniform mat4 uProj;
uniform mat4 uProjInv;
uniform float uRadius;
uniform float uIntensity;
uniform float uBias;

vec3 viewPos(vec2 uv) {
  float d = texture2D(tDepth, uv).x;
  vec4 v = uProjInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return v.xyz / v.w;
}
float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
void main() {
  float d = texture2D(tDepth, vUv).x;
  if (d >= 0.99995) {
    gl_FragColor = vec4(1.0);
    return;
  }
  vec3 p = viewPos(vUv);
  vec2 px = 1.0 / uRes;
  vec3 pr = viewPos(vUv + vec2(px.x, 0.0));
  vec3 pl = viewPos(vUv - vec2(px.x, 0.0));
  vec3 pu = viewPos(vUv + vec2(0.0, px.y));
  vec3 pd = viewPos(vUv - vec2(0.0, px.y));
  vec3 dx = abs(pr.z - p.z) < abs(p.z - pl.z) ? pr - p : p - pl;
  vec3 dy = abs(pu.z - p.z) < abs(p.z - pd.z) ? pu - p : p - pd;
  vec3 n = normalize(cross(dx, dy));
  float rpx = clamp(uRadius * uProj[1][1] * 0.5 * uRes.y / max(-p.z, 0.1), 3.0, 90.0);
  float ang = ign(gl_FragCoord.xy) * 6.2831853;
  float r2 = uRadius * uRadius;
  float sum = 0.0;
  const int N = 11;
  for (int i = 0; i < N; i++) {
    float t = (float(i) + 0.5) / float(N);
    float a = ang + t * 6.2831853 * 2.61;
    vec2 o = vec2(cos(a), sin(a)) * rpx * sqrt(t) * px;
    vec3 v = viewPos(vUv + o) - p;
    float vv = dot(v, v);
    float vn = dot(v, n);
    float f = max(r2 - vv, 0.0);
    sum += f * f * f * max((vn - uBias) / (0.02 + vv), 0.0);
  }
  float ao = max(0.0, 1.0 - sum * uIntensity * 5.0 / (r2 * r2 * r2 * float(N)));
  gl_FragColor = vec4(ao, ao, ao, 1.0);
}`;

const BLEND_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform sampler2D tAO;
uniform sampler2D tDepth;
uniform vec2 uAoRes;
uniform float uNear;
uniform float uFar;
uniform float uStrength;
float lin(float d) {
  float z = d * 2.0 - 1.0;
  return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
}
void main() {
  vec4 c = texture2D(tDiffuse, vUv);
  float d0 = lin(texture2D(tDepth, vUv).x);
  float sum = 0.0;
  float wsum = 0.0;
  for (int y = -2; y <= 1; y++) {
    for (int x = -2; x <= 1; x++) {
      vec2 uv = vUv + (vec2(float(x), float(y)) + 0.5) / uAoRes;
      float a = texture2D(tAO, uv).r;
      float d = lin(texture2D(tDepth, uv).x);
      float w = max(0.0, 1.0 - abs(d - d0) / (0.02 * d0 + 0.05));
      sum += a * w;
      wsum += w;
    }
  }
  float ao = wsum > 0.001 ? sum / wsum : 1.0;
  // fade the effect out with distance so that far terrain does not get dirty
  ao = mix(ao, 1.0, smoothstep(90.0, 220.0, d0));
  gl_FragColor = vec4(c.rgb * mix(1.0, ao, uStrength), c.a);
}`;

/**
 * Ambient occlusion as a post-processing pass. Needs the composer's render target to carry a
 * depth texture (see Stage.buildComposer).
 */
export class AOPass extends Pass {
  private readonly aoMat: THREE.ShaderMaterial;
  private readonly blendMat: THREE.ShaderMaterial;
  private readonly quad = new FullScreenQuad();
  private readonly target: THREE.WebGLRenderTarget;

  constructor(private readonly camera: THREE.PerspectiveCamera) {
    super();
    this.needsSwap = true;
    this.target = new THREE.WebGLRenderTarget(2, 2, { depthBuffer: false, type: THREE.UnsignedByteType });
    this.target.texture.minFilter = THREE.LinearFilter;
    this.target.texture.magFilter = THREE.LinearFilter;
    this.aoMat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: AO_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDepth: { value: null },
        uRes: { value: new THREE.Vector2(2, 2) },
        uProj: { value: new THREE.Matrix4() },
        uProjInv: { value: new THREE.Matrix4() },
        uRadius: { value: 1.1 },
        uIntensity: { value: 0.9 },
        uBias: { value: 0.06 },
      },
    });
    this.blendMat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: BLEND_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDiffuse: { value: null },
        tAO: { value: this.target.texture },
        tDepth: { value: null },
        uAoRes: { value: new THREE.Vector2(2, 2) },
        uNear: { value: 0.5 },
        uFar: { value: 900 },
        uStrength: { value: 0.85 },
      },
    });
  }

  override setSize(width: number, height: number): void {
    const w = Math.max(2, Math.round(width / 2));
    const h = Math.max(2, Math.round(height / 2));
    this.target.setSize(w, h);
    (this.aoMat.uniforms.uRes.value as THREE.Vector2).set(w, h);
    (this.blendMat.uniforms.uAoRes.value as THREE.Vector2).set(w, h);
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    const depth = readBuffer.depthTexture;
    const au = this.aoMat.uniforms;
    au.tDepth.value = depth;
    (au.uProj.value as THREE.Matrix4).copy(this.camera.projectionMatrix);
    (au.uProjInv.value as THREE.Matrix4).copy(this.camera.projectionMatrixInverse);
    this.quad.material = this.aoMat;
    renderer.setRenderTarget(this.target);
    this.quad.render(renderer);

    const bu = this.blendMat.uniforms;
    bu.tDiffuse.value = readBuffer.texture;
    bu.tDepth.value = depth;
    bu.uNear.value = this.camera.near;
    bu.uFar.value = this.camera.far;
    this.quad.material = this.blendMat;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  override dispose(): void {
    this.target.dispose();
    this.aoMat.dispose();
    this.blendMat.dispose();
    this.quad.dispose();
  }
}
