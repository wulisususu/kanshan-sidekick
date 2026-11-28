/**
 * 运动小游戏共用粒子：水彩星芒、碎草、雨天水花、尘点。
 *
 * 一张实例化网格（一次绘制），放进 fxScene：有深度遮挡，但不走水彩晕边和墨线（小点被晕边会糊成脏斑）。
 * 每颗粒子是一小团"颜料"：中心浅、边缘颜料沉积略深、轮廓带一点不规则（不是数码圆点）。
 */
import * as THREE from 'three';
import { WORLD } from '../painted/materials';

export type BurstKind = 'grass' | 'star' | 'water' | 'dust';

interface P { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; size: number; kind: number; r: number; g: number; b: number; grav: number; drag: number; rot: number; spin: number; ground: number }

const N = 160;

export class Particles {
  readonly mesh: THREE.Mesh;
  private ps: P[] = [];
  private aPos: THREE.InstancedBufferAttribute;
  private aCol: THREE.InstancedBufferAttribute;
  private aMisc: THREE.InstancedBufferAttribute; // size, alpha, kind, rot
  private seed = 1;

  constructor() {
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.getAttribute('position'));
    geo.setAttribute('uv', base.getAttribute('uv'));
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
    this.aCol = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
    this.aMisc = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4);
    for (const a of [this.aPos, this.aCol, this.aMisc]) a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iPos', this.aPos);
    geo.setAttribute('iCol', this.aCol);
    geo.setAttribute('iMisc', this.aMisc);
    geo.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uLightCol: WORLD.uLightCol, uLightK: WORLD.uLightK },
      vertexShader: /* glsl */ `
        attribute vec3 iPos, iCol;
        attribute vec4 iMisc;
        varying vec2 vUv;
        varying vec3 vCol;
        varying float vA, vKind, vSeed;
        void main() {
          vUv = uv;
          vCol = iCol;
          vA = iMisc.y;
          vKind = iMisc.z;
          vSeed = fract(iPos.x * 7.13 + iPos.z * 3.7);
          float c = cos(iMisc.w), s = sin(iMisc.w);
          vec2 q = vec2(c * position.x - s * position.y, s * position.x + c * position.y) * iMisc.x;
          if (vKind > 0.5 && vKind < 1.5) q *= 1.0; // 星芒
          if (vKind > 1.5 && vKind < 2.5) q.y *= 2.2; // 草屑：细长
          vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
          mv.xy += q;
          gl_Position = iMisc.y > 0.002 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uLightCol;
        uniform float uLightK;
        varying vec2 vUv;
        varying vec3 vCol;
        varying float vA, vKind, vSeed;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float a;
          vec3 col = vCol;
          if (vKind > 0.5 && vKind < 1.5) {
            // 四角星芒：两道交叉的细笔 + 柔和的芯
            float star = max(1.0 - abs(p.x) * 7.0 - abs(p.y) * 0.9, 1.0 - abs(p.y) * 7.0 - abs(p.x) * 0.9);
            float core = 1.0 - length(p) * 2.2;
            a = clamp(max(star, core), 0.0, 1.0);
            col = mix(col, vec3(1.0, 0.97, 0.88), clamp(core, 0.0, 1.0) * 0.6);
          } else {
            // 一小团颜料：轮廓带一点不规则，边缘颜料沉积略深
            float ang = atan(p.y, p.x);
            float r = length(p) * (1.0 + 0.12 * sin(ang * 3.0 + vSeed * 20.0) + 0.06 * sin(ang * 7.0 + vSeed * 9.0));
            a = smoothstep(1.0, 0.82, r);
            col *= mix(1.0, 0.82, smoothstep(0.45, 0.95, r));
          }
          col *= mix(vec3(1.0), uLightCol * uLightK, 0.35);
          a *= vA;
          if (a < 0.01) discard;
          gl_FragColor = vec4(col, a);
        }
      `,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  private rnd() { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0; return this.seed / 4294967296; }

  /**
   * 一簇粒子。dir：主方向（不给 = 四散）；spread：锥角（弧度）；ground：落地高度（落地就停、慢慢淡掉）
   */
  burst(o: { at: THREE.Vector3; kind: BurstKind; count: number; dir?: THREE.Vector3; spread?: number; speed?: [number, number]; size?: [number, number]; ground?: number; color?: THREE.ColorRepresentation; life?: [number, number] }) {
    const kindIdx = { dust: 0, star: 1, grass: 2, water: 0 }[o.kind];
    const palette: Record<BurstKind, string[]> = {
      grass: ['#6E9F55', '#86B566', '#5C8A4C', '#9BC27A'],
      star: ['#FFE3A0', '#FFF0C8', '#FFD08A'],
      water: ['#C9DAE6', '#E2ECF2', '#AFC6D8'],
      dust: ['#CDBB9A', '#BDA987'],
    };
    const dir = o.dir?.clone().normalize();
    for (let i = 0; i < o.count; i++) {
      if (this.ps.length >= N) this.ps.shift();
      const sp = (o.speed?.[0] ?? 1) + this.rnd() * ((o.speed?.[1] ?? 2) - (o.speed?.[0] ?? 1));
      let v: THREE.Vector3;
      if (dir) {
        const cone = (o.spread ?? 0.8) * Math.sqrt(this.rnd());
        const tmp = Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
        const u = new THREE.Vector3().crossVectors(dir, tmp).normalize();
        const w = new THREE.Vector3().crossVectors(dir, u);
        const az = this.rnd() * Math.PI * 2;
        v = dir.clone().multiplyScalar(Math.cos(cone)).add(u.multiplyScalar(Math.sin(cone) * Math.cos(az))).add(w.multiplyScalar(Math.sin(cone) * Math.sin(az))).multiplyScalar(sp);
      } else {
        v = new THREE.Vector3(this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5).normalize().multiplyScalar(sp);
      }
      const c = new THREE.Color(o.color ?? palette[o.kind][Math.floor(this.rnd() * palette[o.kind].length)]);
      const max = (o.life?.[0] ?? 0.4) + this.rnd() * ((o.life?.[1] ?? 0.8) - (o.life?.[0] ?? 0.4));
      const size = (o.size?.[0] ?? 0.05) + this.rnd() * ((o.size?.[1] ?? 0.1) - (o.size?.[0] ?? 0.05));
      this.ps.push({
        x: o.at.x, y: o.at.y, z: o.at.z, vx: v.x, vy: v.y, vz: v.z, life: 0, max, size, kind: kindIdx,
        r: c.r, g: c.g, b: c.b,
        grav: o.kind === 'star' ? 0 : o.kind === 'water' ? 7 : o.kind === 'grass' ? 5 : 2,
        drag: o.kind === 'star' ? 5.5 : 1.6,
        rot: this.rnd() * Math.PI * 2, spin: (this.rnd() - 0.5) * (o.kind === 'grass' ? 14 : 2),
        ground: o.ground ?? -1e9,
      });
    }
  }

  update(dt: number) {
    let n = 0;
    const keep: P[] = [];
    for (const p of this.ps) {
      p.life += dt;
      if (p.life >= p.max) continue;
      keep.push(p);
      p.vy -= p.grav * dt;
      const d = Math.exp(-p.drag * dt);
      p.vx *= d; p.vy *= p.grav ? 1 : d; p.vz *= d;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < p.ground) { p.y = p.ground; p.vx *= 0.3; p.vz *= 0.3; p.vy = 0; p.spin = 0; }
      p.rot += p.spin * dt;
      const k = p.life / p.max;
      const alpha = p.kind === 1 ? (1 - k) * (1 - k) : Math.min(1, (1 - k) * 2.2);
      const size = p.kind === 1 ? p.size * (0.6 + 1.2 * Math.sqrt(k)) : p.size;
      this.aPos.setXYZ(n, p.x, p.y, p.z);
      this.aCol.setXYZ(n, p.r, p.g, p.b);
      this.aMisc.setXYZW(n, size, alpha * 0.92, p.kind, p.rot);
      n++;
    }
    this.ps = keep;
    (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = n;
    this.aPos.needsUpdate = this.aCol.needsUpdate = this.aMisc.needsUpdate = true;
  }

  clear() { this.ps = []; (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = 0; }
}
