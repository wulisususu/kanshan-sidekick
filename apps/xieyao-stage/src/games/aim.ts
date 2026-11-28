/**
 * 手绘水彩虚线瞄准弧（点球射门 / 篮球投篮共用）。
 *
 * 一条始终朝向镜头的细带子，沿弧线铺开：奶油色水彩短划，边缘晕开、每一划粗细略有起伏，
 * 越往后越淡（只给出前半段走向，落点要靠手感）。放在特效层（fxScene），不描墨线。
 * 点由玩法用和真实飞行同一套积分器算出来——暴雨横风会让虚线肉眼可见地偏过去。
 */
import * as THREE from 'three';
import { WORLD } from '../painted/materials';

const MAX = 64;

export class AimLine {
  readonly mesh: THREE.Mesh;
  private pos: Float32Array;
  private side: Float32Array;
  private along: Float32Array;
  private geo: THREE.BufferGeometry;
  private mat: THREE.ShaderMaterial;

  constructor(color = '#FFF1D2') {
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(MAX * 2 * 3);
    this.side = new Float32Array(MAX * 2 * 3);
    this.along = new Float32Array(MAX * 2 * 2);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSide', new THREE.BufferAttribute(this.side, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlong', new THREE.BufferAttribute(this.along, 2).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    for (let i = 0; i < MAX - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    geo.setIndex(idx);
    geo.setDrawRange(0, 0);
    this.geo = geo;
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      uniforms: { uCol: { value: new THREE.Color(color) }, uK: { value: 0 }, uTime: WORLD.uTime, uWidth: { value: 0.06 }, uLightK: WORLD.uLightK },
      vertexShader: /* glsl */ `
        attribute vec3 aSide;
        attribute vec2 aAlong; // x = 沿弧长（米），y = 0..1（带子的两侧）
        uniform float uWidth;
        varying vec2 vA;
        void main() {
          vA = aAlong;
          vec4 w = modelMatrix * vec4(position, 1.0);
          // 带子朝向镜头：侧向 = 切线 × 视线
          vec3 view = normalize(cameraPosition - w.xyz);
          vec3 s = normalize(cross(aSide, view));
          float wob = 1.0 + 0.25 * sin(aAlong.x * 7.0);
          w.xyz += s * (aAlong.y - 0.5) * uWidth * wob;
          gl_Position = projectionMatrix * viewMatrix * w;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uCol;
        uniform float uK, uTime, uLightK;
        varying vec2 vA;
        void main() {
          // 虚线：每 0.22 米一划，划与划之间留白；两头晕开
          float seg = fract(vA.x / 0.22 - uTime * 0.6);
          float dash = smoothstep(0.0, 0.12, seg) * smoothstep(0.72, 0.55, seg);
          float edge = smoothstep(0.0, 0.32, vA.y) * smoothstep(1.0, 0.68, vA.y);
          float fade = exp(-vA.x * 0.35);
          float a = dash * edge * fade * uK * 0.9;
          if (a < 0.01) discard;
          gl_FragColor = vec4(uCol * mix(0.85, 1.05, uLightK), a);
        }
      `,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  /** 显隐（带淡入淡出由调用方逐帧调 opacity） */
  set opacity(k: number) { this.mat.uniforms.uK.value = k; }
  get opacity() { return this.mat.uniforms.uK.value; }
  set width(w: number) { this.mat.uniforms.uWidth.value = w; }

  /** 铺一条弧：pts 为世界坐标（最多 64 个点） */
  set(pts: THREE.Vector3[]) {
    const n = Math.min(MAX, pts.length);
    let s = 0;
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const t = pts[Math.min(n - 1, i + 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize();
      if (i > 0) s += p.distanceTo(pts[i - 1]);
      for (let k = 0; k < 2; k++) {
        const o = (i * 2 + k);
        this.pos.set([p.x, p.y, p.z], o * 3);
        this.side.set([t.x, t.y, t.z], o * 3);
        this.along.set([s, k], o * 2);
      }
    }
    for (const a of ['position', 'aSide', 'aAlong']) (this.geo.getAttribute(a) as THREE.BufferAttribute).needsUpdate = true;
    this.geo.setDrawRange(0, Math.max(0, (n - 1) * 6));
  }
}
