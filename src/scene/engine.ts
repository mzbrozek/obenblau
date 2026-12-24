import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { common, compositeFrag, shadowFrag, terrainFrag, terrainVert } from './shaders.ts';
import { skyAt } from './sky.ts';
import { sunPosition } from '../core/sun.ts';
import { toLV95 } from '../core/lv95.ts';
import { groundAt, kept, loadGround, type Ground, type TerrainMeta } from './ground.ts';

const OE = 2660000, ON = 1185000; // scene origin, LV95
export const toScene = (e: number, n: number) => ({ x: (e - OE) / 1000, z: (ON - n) / 1000 });
/** Fog field on a regular grid covering the terrain: r = top km, g = probability, b = band half-width km, a = upper cloud 0..1 */
export interface FogField { w: number; h: number; data: Float32Array }

export class Engine {
  renderer: THREE.WebGLRenderer; camera = new THREE.PerspectiveCamera(32, 1, 0.5, 1400); controls: OrbitControls;
  meta!: TerrainMeta; heights!: Float32Array; private ground!: Ground; onFrame: ((dt: number) => void) | null = null;
  reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private scene = new THREE.Scene(); private u: Record<string, THREE.IUniform> = {}; private rt!: THREE.WebGLRenderTarget; private srt!: THREE.WebGLRenderTarget;
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); private qcam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private shadowMat!: THREE.ShaderMaterial; private compMat!: THREE.ShaderMaterial; private chunks: { mesh: THREE.Mesh; c: THREE.Vector3 }[] = []; private lods: THREE.BufferGeometry[] = [];
  private sunKey = ''; private last = 0; private fly: { t: number; d: number; p0: THREE.Vector3; p1: THREE.Vector3; g0: THREE.Vector3; g1: THREE.Vector3 } | null = null;
  private canvas: HTMLCanvasElement; private base: string;

  constructor(canvas: HTMLCanvasElement, base = './data/') {
    this.canvas = canvas; this.base = base;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; this.renderer.autoClear = true;
    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.06, minDistance: 9, maxDistance: 330, maxPolarAngle: 1.45, minPolarAngle: 0.25, zoomSpeed: 0.6, rotateSpeed: 0.45 });
    this.controls.addEventListener('start', () => { this.fly = null; });
  }

  async load(lightsUrl?: string) {
    const b = this.base;
    const ground = await loadGround(b), { meta, heights } = ground; this.ground = ground; this.meta = meta; this.heights = heights;
    const half = new Uint16Array(heights.length); for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(heights[i] / 1000);
    const tH = new THREE.DataTexture(half, meta.cols, meta.rows, THREE.RedFormat, THREE.HalfFloatType);
    tH.minFilter = tH.magFilter = THREE.LinearFilter; tH.needsUpdate = true;
    const tl = new THREE.TextureLoader(); const img = async (u: string) => { const at = URL.createObjectURL(await (await kept(u)).blob()); return tl.loadAsync(at).finally(() => URL.revokeObjectURL(at)).then((t) => { t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.anisotropy = 8; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; return t; }); };
    const [tN, tSky, tL] = await Promise.all([img(b + 'terrain-normal.webp'), img(b + 'terrain-sky.webp'), lightsUrl ? img(b + lightsUrl) : Promise.resolve(this.flat())]);
    const w = (meta.cols * meta.cell) / 1000, d = (meta.rows * meta.cell) / 1000, o = toScene(meta.e0 - meta.cell / 2, meta.n0 + meta.cell / 2);
    this.srt = new THREE.WebGLRenderTarget(950, 625, { type: THREE.HalfFloatType, format: THREE.RGFormat, depthBuffer: false });
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) });
    const empty = this.fogTex({ w: 2, h: 2, data: new Float32Array(16) });
    const v = (x: unknown) => ({ value: x });
    this.u = { uB: v(new THREE.Vector4(o.x, o.z, w, d)), uVE: v(1.55), uSun: v(new THREE.Vector3(0, 1, 0)), uSunCol: v(new THREE.Vector3()), uAmb: v(new THREE.Vector3()), uZen: v(new THREE.Vector3()), uHor: v(new THREE.Vector3()), uGlow: v(new THREE.Vector3()),
      tH: v(tH), tN: v(tN), tSky: v(tSky), tS: v(this.srt.texture), tNoise: v(this.noise()), tL: v(tL), uSnow: v(1.15), uNight: v(0), tC: v(this.rt.texture), tD: v(this.rt.depthTexture), tFA: v(empty), tFB: v(empty), uMix: v(0), uT: v(0), uIVP: v(new THREE.Matrix4()), uCam: v(this.camera.position), uFogMax: v(1), uExp: v(1), uSteps: v(90) };
    const vs = 'out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';
    const mat = (vertexShader: string, fragmentShader: string, extra = {}) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: this.u, vertexShader, fragmentShader, ...extra });
    this.shadowMat = mat(vs, common + shadowFrag, { depthTest: false, depthWrite: false }); this.compMat = mat(vs, common + compositeFrag, { depthTest: false, depthWrite: false });
    const tm = mat(common + terrainVert, common + terrainFrag, { side: THREE.DoubleSide });
    this.quad.frustumCulled = false; this.lods = [this.grid(190, 125), this.grid(96, 64), this.grid(40, 26)];
    for (let i = 0; i < 10; i++) for (let k = 0; k < 10; k++) { const m = new THREE.Mesh(this.lods[2], tm); m.scale.set(w / 10, 1, d / 10); m.position.set(o.x + (i * w) / 10, 0, o.z + (k * d) / 10); this.scene.add(m); this.chunks.push({ mesh: m, c: new THREE.Vector3(m.position.x + w / 20, 1.5, m.position.z + d / 20) }); }
    this.resize(); addEventListener('resize', () => this.resize());
  }

  private flat() { const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); t.needsUpdate = true; return t; }
  private grid(nx: number, nz: number) {
    const g = new THREE.BufferGeometry(), pos: number[] = [], idx: number[] = [], W = nx + 3;
    for (let z = -1; z <= nz + 1; z++) for (let x = -1; x <= nx + 1; x++) { const s = x < 0 || z < 0 || x > nx || z > nz; pos.push(Math.min(Math.max(x, 0), nx) / nx, s ? 1 : 0, Math.min(Math.max(z, 0), nz) / nz); }
    for (let z = 0; z < nz + 2; z++) for (let x = 0; x < nx + 2; x++) { const a = z * W + x; idx.push(a, a + W, a + 1, a + 1, a + W, a + W + 1); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0.5, 2, 0.5), 5); return g;
  }
  /** Tiling value-noise fbm, two channels. */
  private noise() {
    const S = 512, out = new Uint16Array(S * S * 4); let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let ch = 0; ch < 2; ch++) { const acc = new Float32Array(S * S); let amp = 1, tot = 0;
      for (let f = 6; f <= 192; f *= 2) { const l = new Float32Array(f * f).map(rnd);
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const fx = (x / S) * f, fy = (y / S) * f, ix = fx | 0, iy = fy | 0; let u = fx - ix, w = fy - iy; u = u * u * u * (u * (u * 6 - 15) + 10); w = w * w * w * (w * (w * 6 - 15) + 10); const x1 = (ix + 1) % f, y1 = (iy + 1) % f; acc[y * S + x] += amp * ((l[iy * f + ix] * (1 - u) + l[iy * f + x1] * u) * (1 - w) + (l[y1 * f + ix] * (1 - u) + l[y1 * f + x1] * u) * w); }
        tot += amp; amp *= 0.5; }
      for (let i = 0; i < S * S; i++) out[i * 4 + ch] = THREE.DataUtils.toHalfFloat(Math.min(1, Math.max(0, (acc[i] / tot - 0.5) * 1.7 + 0.5))); }
    const t = new THREE.DataTexture(out, S, S, THREE.RGBAFormat, THREE.HalfFloatType); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t;
  }
  private fogTex(f: FogField) { const d = new Uint16Array(f.data.length); for (let i = 0; i < d.length; i++) d[i] = THREE.DataUtils.toHalfFloat(f.data[i]); const t = new THREE.DataTexture(d, f.w, f.h, THREE.RGBAFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; }

  /** Two neighbouring hours and the blend between them. */
  private fogKey: [FogField | null, FogField | null] = [null, null];
  setFog(a: FogField, b: FogField, mix: number) {
    if (this.fogKey[0] !== a || this.fogKey[1] !== b) {
      (this.u.tFA.value as THREE.Texture).dispose(); (this.u.tFB.value as THREE.Texture).dispose();
      this.u.tFA.value = this.fogTex(a); this.u.tFB.value = this.fogTex(b); this.fogKey = [a, b];
      let m = 0; for (const f of [a, b]) for (let i = 0; i < f.data.length; i += 4) if (f.data[i + 1] > 0.2) m = Math.max(m, f.data[i]); this.u.uFogMax.value = m;
    }
    this.u.uMix.value = mix;
  }
  /** Cloud above the viewer, 0..1: greys the sky. */
  private over = 0; setOvercast(v: number) { this.over = Math.min(1, Math.max(0, (v - 0.35) / 0.6)); }
  /** Render once at a fixed size and hand back a bitmap, for the share card. */
  snapshot(w: number, h: number) {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const pr = this.renderer.getPixelRatio(), size = this.renderer.getSize(new THREE.Vector2()), { aspect, fov } = this.camera;
    this.renderer.setPixelRatio(1); this.renderer.setSize(w, h, false); this.rt.setSize(w, h); this.camera.aspect = w / h; this.camera.fov = 30; this.camera.updateProjectionMatrix(); const f = this.onFrame; this.onFrame = null; this.render(); c.getContext('2d')!.drawImage(this.canvas, 0, 0);
    this.onFrame = f; this.renderer.setPixelRatio(pr); this.renderer.setSize(size.x, size.y, false); this.rt.setSize(Math.round(size.x * pr), Math.round(size.y * pr)); this.camera.aspect = aspect; this.camera.fov = fov; this.camera.updateProjectionMatrix(); this.render(); return c;
  }
  setSnowline(m: number) { this.u.uSnow.value = m / 1000; }
  setTime(ms: number) {
    const s = sunPosition(ms, 46.9, 8.2), r = Math.PI / 180, ca = Math.cos(s.altitude * r);
    (this.u.uSun.value as THREE.Vector3).set(Math.sin(s.azimuth * r) * ca, Math.sin(s.altitude * r), -Math.cos(s.azimuth * r) * ca);
    const k0 = skyAt(s.altitude), o = this.over, g = (c: readonly number[], m: number, t: number) => { const l = (c[0] + c[1] + c[2]) / 3; return c.map((x, i) => x + (l * m * [0.93, 1, 1.09][i] - x) * o * t); }, k = { ...k0, zen: g(k0.zen, 1.9, 0.88), hor: g(k0.hor, 0.98, 0.8), glow: k0.glow.map((x) => x * (1 - 0.85 * o)) }; for (const [n, c] of [['uSunCol', k.sun], ['uAmb', k.amb], ['uZen', k.zen], ['uHor', k.hor], ['uGlow', k.glow]] as const) (this.u[n].value as THREE.Vector3).set(c[0], c[1], c[2]);
    this.u.uNight.value = k.night; this.u.uExp.value = k.exposure;
    const key = s.altitude.toFixed(2) + s.azimuth.toFixed(2); if (key === this.sunKey) return; this.sunKey = key;
    this.quad.material = this.shadowMat; this.renderer.setRenderTarget(this.srt); this.renderer.render(this.quad, this.qcam); this.renderer.setRenderTarget(null);
  }
  heightAt(e: number, n: number) { return groundAt(this.ground, e, n); }
  /** Screen position in CSS pixels, or null when behind the camera. */
  project(lat: number, lon: number, elev: number) { const p = toLV95(lat, lon), s = toScene(p.e, p.n); const v = new THREE.Vector3(s.x, (elev / 1000) * this.u.uVE.value, s.z); const dist = v.distanceTo(this.camera.position); v.project(this.camera); return v.z > 1 ? null : { x: (v.x * 0.5 + 0.5) * this.canvas.clientWidth, y: (-v.y * 0.5 + 0.5) * this.canvas.clientHeight, dist }; }
  /** Look at a point from a compass bearing, distance in km, pitch in degrees above the horizon. */
  view(lat: number, lon: number, bearing: number, dist: number, pitch: number, seconds = 0) {
    const p = toLV95(lat, lon), s = toScene(p.e, p.n), r = Math.PI / 180, g = new THREE.Vector3(s.x, 1.2, s.z);
    const c = new THREE.Vector3(s.x - Math.sin(bearing * r) * Math.cos(pitch * r) * dist, 1.2 + Math.sin(pitch * r) * dist, s.z + Math.cos(bearing * r) * Math.cos(pitch * r) * dist);
    if (!seconds || this.reducedMotion) { this.fly = null; this.camera.position.copy(c); this.controls.target.copy(g); this.controls.update(); return; }
    this.fly = { t: 0, d: seconds, p0: this.camera.position.clone(), p1: c, g0: this.controls.target.clone(), g1: g };
  }
  resize() {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight, pr = Math.min(devicePixelRatio, w < 800 ? 1.5 : 1.35);
    this.renderer.setPixelRatio(pr); this.renderer.setSize(w, h, false); this.rt.setSize(Math.round(w * pr), Math.round(h * pr)); this.camera.aspect = w / h; this.camera.fov = w < h ? 46 : 32; this.camera.updateProjectionMatrix();
  }
  render(now = performance.now()) {
    const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    if (this.fly) { const f = this.fly; f.t = Math.min(1, f.t + dt / f.d); const e = f.t < 0.5 ? 4 * f.t ** 3 : 1 - (-2 * f.t + 2) ** 3 / 2; this.camera.position.lerpVectors(f.p0, f.p1, e); this.controls.target.lerpVectors(f.g0, f.g1, e); if (f.t >= 1) this.fly = null; }
    this.controls.update(); const cp = this.camera.position; cp.y = Math.max(cp.y, 1.1);
    if (!this.reducedMotion) this.u.uT.value += dt; this.camera.updateMatrixWorld();
    for (const c of this.chunks) { const d = c.c.distanceTo(cp); c.mesh.geometry = this.lods[d < 95 ? 0 : d < 200 ? 1 : 2]; }
    (this.u.uIVP.value as THREE.Matrix4).multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse).invert();
    this.onFrame?.(dt);
    this.renderer.setRenderTarget(this.rt); this.renderer.render(this.scene, this.camera);
    this.quad.material = this.compMat; this.renderer.setRenderTarget(null); this.renderer.render(this.quad, this.qcam);
  }
  start() { this.renderer.setAnimationLoop((t) => this.render(t)); }
}
