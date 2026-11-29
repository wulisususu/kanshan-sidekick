/**
 * 刘看山 2.5D 纸偶（运动副岛用）。
 *
 * IP 红线：不建 3D 模型、不重画、不改色。这里只是把**官方无球素材**（待机 / 晃悠 / 打招呼）像剪纸一样
 * 剪成三块：身子（髋线以上）+ 后腿 + 前腿，各自绕髋关节转动——和皮影、纸偶一个道理，造型一笔没改。
 *
 * 两种画法：
 * - puppet：身子用待机帧（呼吸照常），两条腿取待机第 0 帧单独转。踢球、蓄力、站定都用它——
 *   因为脚尖在哪儿是**算出来的**（footContact），球才能和脚尖同一帧对上。
 * - frame：整帧播放某段官方序列（晃悠里的迈步做跑动、打招呼做欢呼），腿不单独画。
 *
 * 一张网格三块面片，所有姿态都在顶点着色器里做（形变、前倾、蹦跳、左右朝向），零额外网格。
 */
import * as THREE from 'three';
import { CLS, WORLD } from '../painted/materials';
import { FRAME_PX, loadSheets, placeholderSheet, type Sheet } from './kanshanSheets';

// ---- 官方待机帧上量出来的剪纸位置（320 像素画幅，y 向下） ----
/** 身子在 puppet 模式下剪到这一行（再往下只剩两条腿） */
const HIP_CUT = 262;
const LEG_WIN = [new THREE.Vector4(118, 246, 162, 318), new THREE.Vector4(164, 246, 220, 318)];
const LEG_PIVOT = [new THREE.Vector2(141, 258), new THREE.Vector2(183, 258)];
/** 前脚背（球落在这里）、前脚尖 */
const TOE_TOP = new THREE.Vector2(205, 295);
/** 头顶正中（两耳之间） */
const HEAD_TOP = new THREE.Vector2(160, 82);

const VERT = /* glsl */ `
  attribute vec2 aCorner;
  attribute float aPart;
  uniform float uS, uClip, uLegOn, uFacing;
  uniform vec2 uLegA;
  uniform vec4 uPose; // sx, sy, lean, hop
  varying vec2 vFp;
  varying float vPart;
  vec2 toLocal(vec2 fp) { return vec2((fp.x / ${FRAME_PX.toFixed(1)} - 0.5) * uS, (1.0 - fp.y / ${FRAME_PX.toFixed(1)}) * uS); }
  void main() {
    vec4 win = aPart < 0.5 ? vec4(0.0, 0.0, ${FRAME_PX.toFixed(1)}, uClip)
      : aPart < 1.5 ? vec4(${LEG_WIN[0].toArray().map((v) => v.toFixed(1)).join(',')})
      : vec4(${LEG_WIN[1].toArray().map((v) => v.toFixed(1)).join(',')});
    vec2 fp = mix(win.xy, win.zw, aCorner);
    vFp = fp;
    vPart = aPart;
    vec2 lp = toLocal(fp);
    float z = 0.0;
    if (aPart > 0.5) {
      vec2 piv = toLocal(aPart < 1.5 ? vec2(${LEG_PIVOT[0].x.toFixed(1)}, ${LEG_PIVOT[0].y.toFixed(1)}) : vec2(${LEG_PIVOT[1].x.toFixed(1)}, ${LEG_PIVOT[1].y.toFixed(1)}));
      float a = aPart < 1.5 ? uLegA.x : uLegA.y;
      vec2 d = lp - piv;
      float c = cos(a), s = sin(a);
      lp = piv + vec2(c * d.x - s * d.y, s * d.x + c * d.y);
      z = -0.015; // 腿在身子后面：髋部被身子盖住，转起来不露剪口
    }
    lp.x *= uPose.x;
    lp.y *= uPose.y;
    lp.x += uPose.z * lp.y;
    lp.y += uPose.w;
    lp.x *= uFacing;
    gl_Position = (aPart > 0.5 && uLegOn < 0.5) ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * modelViewMatrix * vec4(lp, z, 1.0);
  }
`;

const SAMPLE = /* glsl */ `
  uniform sampler2D uMapBody, uMapLeg;
  uniform vec2 uGridBody, uGridLeg;
  uniform float uFrameBody, uFrameLeg, uClip;
  varying vec2 vFp;
  varying float vPart;
  vec4 cell(sampler2D map, vec2 grid, float frame) {
    vec2 uv = vec2(vFp.x / ${FRAME_PX.toFixed(1)}, 1.0 - vFp.y / ${FRAME_PX.toFixed(1)});
    vec2 c = vec2(mod(frame, grid.x), floor(frame / grid.x));
    return texture2D(map, (vec2(c.x, grid.y - 1.0 - c.y) + clamp(uv, 0.002, 0.998)) / grid);
  }
  vec4 puppet() {
    if (vPart < 0.5) {
      if (vFp.y > uClip) return vec4(0.0);
      return cell(uMapBody, uGridBody, uFrameBody);
    }
    vec4 t = cell(uMapLeg, uGridLeg, uFrameLeg);
    // 腿窗口里只留黑色的腿（窗口顶上压着一点白肚皮，交给身子去画）
    if (dot(t.rgb, vec3(0.333)) > 0.42) return vec4(0.0);
    return t;
  }
`;

export type PuppetSheet = 'idle' | 'sway' | 'greet' | 'sleepy';

export interface PuppetPose {
  mode: 'puppet' | 'frame';
  sheet: PuppetSheet;
  frame: number;
  /** 后腿 / 前腿转角（弧度，正 = 向前抬） */
  legBack: number;
  legFront: number;
  sx: number;
  sy: number;
  /** 前倾（剪切），正 = 朝面向的方向倾 */
  lean: number;
  hop: number;
  /** 1 = 面朝屏幕右（素材原向），-1 = 镜像朝左 */
  facing: number; // ±1 = 朝右 / 朝左；转身时连续过渡（纸片翻面），击球那一刻一定是 ±1
}

export class KanshanPuppet {
  readonly mesh: THREE.Mesh;
  readonly pose: PuppetPose = { mode: 'puppet', sheet: 'idle', frame: 0, legBack: 0, legFront: 0, sx: 1, sy: 1, lean: 0, hop: 0, facing: 1 };
  private sheets = new Map<string, Sheet>();
  private u = {
    uMapBody: { value: placeholderSheet().tex as THREE.Texture },
    uGridBody: { value: new THREE.Vector2(1, 1) },
    uFrameBody: { value: 0 },
    uMapLeg: { value: placeholderSheet().tex as THREE.Texture },
    uGridLeg: { value: new THREE.Vector2(1, 1) },
    uFrameLeg: { value: 0 },
    uS: { value: 2 },
    uClip: { value: HIP_CUT },
    uLegOn: { value: 1 },
    uFacing: { value: 1 },
    uLegA: { value: new THREE.Vector2() },
    uPose: { value: new THREE.Vector4(1, 1, 0, 0) },
  };

  constructor(readonly size = 2) {
    this.u.uS.value = size;
    const geo = new THREE.BufferGeometry();
    const corner: number[] = [], part: number[] = [], idx: number[] = [];
    for (let p = 0; p < 3; p++) {
      const b = p * 4;
      corner.push(0, 0, 1, 0, 1, 1, 0, 1);
      part.push(p, p, p, p);
      idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Array(12 * 3).fill(0), 3));
    geo.setAttribute('aCorner', new THREE.Float32BufferAttribute(corner, 2));
    geo.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
    geo.setIndex(idx);
    const paint = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { ...this.u, uLightCol: WORLD.uLightCol, uLightK: WORLD.uLightK, uFlash: WORLD.uFlash, uFogCol: WORLD.uFogCol, uLampCol: WORLD.uLampCol, uLampK: { value: 0 } },
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        ${SAMPLE}
        uniform vec3 uLightCol, uFogCol, uLampCol;
        uniform float uLightK, uFlash, uLampK;
        void main() {
          vec4 t = puppet();
          if (t.a < 0.5) discard;
          vec3 col = t.rgb * mix(vec3(1.0), uLightCol * uLightK, 0.45);
          col += t.rgb * uLampCol * uLampK * 0.35; // 夜场灯塔的暖光
          col = mix(col, uFogCol, 0.06) + uFlash * 0.3;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const normal = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { ...this.u },
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        ${SAMPLE}
        void main() {
          if (puppet().a < 0.5) discard;
          gl_FragColor = vec4(0.5, 0.5, 1.0, ${CLS.bare.toFixed(2)}); // 素材自带墨线，不再描
        }
      `,
    });
    // 辉光 / 雨雾通道的深度遮挡：同一个顶点着色器（姿态、腿角、镜像）+ 同样的裁剪，只按纸偶真实轮廓写深度
    const depth = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      colorWrite: false,
      uniforms: { ...this.u },
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        ${SAMPLE}
        void main() {
          if (puppet().a < 0.5) discard;
          gl_FragColor = vec4(0.0);
        }
      `,
    });
    this.mesh = new THREE.Mesh(geo, paint);
    this.mesh.frustumCulled = false;
    this.mesh.userData = { cls: CLS.bare, paintMat: paint, normalMat: normal, depthMat: depth };
    this.mesh.renderOrder = 2;
  }

  /** 暖光（灯塔）强度 0..1 */
  set lamp(k: number) { ((this.mesh.material as THREE.ShaderMaterial).uniforms.uLampK.value = k); }

  async load() {
    this.sheets = await loadSheets();
    const idle = this.sheets.get('idle');
    if (idle) {
      this.u.uMapLeg.value = idle.tex;
      this.u.uGridLeg.value.set(idle.meta.cols, idle.meta.rows);
    }
    return this.sheets.size > 0;
  }

  has(sheet: PuppetSheet) { return this.sheets.has(sheet); }
  frames(sheet: PuppetSheet) { return this.sheets.get(sheet)?.meta.frames ?? 1; }
  fps(sheet: PuppetSheet) { return this.sheets.get(sheet)?.meta.fps ?? 10; }

  /** 只绕竖轴转向镜头（立牌） */
  face(camera: THREE.Camera) {
    const p = this.mesh.getWorldPosition(new THREE.Vector3());
    this.mesh.rotation.y = Math.atan2(camera.position.x - p.x, camera.position.z - p.z);
  }

  /** 立牌平面的世界朝向：x = 素材"右"（未镜像），n = 朝镜头的法线 */
  axes() {
    const yaw = this.mesh.rotation.y;
    return { x: new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)), n: new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)) };
  }

  /** 把姿态写进 uniform（每帧调用一次） */
  apply() {
    const p = this.pose;
    const s = (p.mode === 'puppet' ? this.sheets.get('idle') : this.sheets.get(p.sheet) ?? this.sheets.get('idle')) ?? placeholderSheet();
    this.u.uMapBody.value = s.tex;
    this.u.uGridBody.value.set(s.meta.cols, s.meta.rows);
    this.u.uFrameBody.value = Math.floor(p.frame) % s.meta.frames;
    this.u.uClip.value = p.mode === 'puppet' ? HIP_CUT : FRAME_PX;
    this.u.uLegOn.value = p.mode === 'puppet' ? 1 : 0;
    this.u.uLegA.value.set(p.legBack, p.legFront);
    this.u.uPose.value.set(p.sx, p.sy, p.lean, p.hop);
    this.u.uFacing.value = p.facing;
  }

  // ---- 和顶点着色器一模一样的几何：脚尖、头顶在世界里的确切位置 ----
  private toLocal(fp: THREE.Vector2) {
    return new THREE.Vector2((fp.x / FRAME_PX - 0.5) * this.size, (1 - fp.y / FRAME_PX) * this.size);
  }
  private poseLocal(lp: THREE.Vector2, legAngle: number | null, leg = 1) {
    const p = this.pose;
    const q = lp.clone();
    if (legAngle !== null) {
      const piv = this.toLocal(LEG_PIVOT[leg]);
      q.sub(piv).rotateAround(new THREE.Vector2(), legAngle).add(piv);
    }
    q.x *= p.sx;
    q.y *= p.sy;
    q.x += p.lean * q.y;
    q.y += p.hop;
    q.x *= p.facing;
    return q;
  }
  /** 立牌局部（含镜像）→ 世界 */
  localToWorld(q: THREE.Vector2) {
    this.mesh.updateMatrixWorld();
    return new THREE.Vector3(q.x, q.y, 0).applyMatrix4(this.mesh.matrixWorld);
  }

  /** 前脚背在当前姿态下的世界位置，以及"脚背朝上"的法线（球从这里起飞） */
  footContact(legAngle = this.pose.legFront) {
    const tip = this.poseLocal(this.toLocal(TOE_TOP), legAngle, 1);
    // 脚背法线：垂直于腿、朝上前方
    const piv = this.poseLocal(this.toLocal(LEG_PIVOT[1]), null);
    const d = tip.clone().sub(piv).normalize();
    let nrm = new THREE.Vector2(-d.y, d.x);
    if (nrm.y < 0) nrm.negate();
    const { x, n } = this.axes();
    const nw = x.clone().multiplyScalar(nrm.x).add(new THREE.Vector3(0, nrm.y, 0)).normalize();
    void n;
    return { point: this.localToWorld(tip), normal: nw };
  }

  /** 前腿转到 legAngle 时，脚背中心相对髋关节的局部偏移（未镜像、未形变）：解击球角用 */
  static footOffset(size: number, legAngle: number) {
    const k = size / FRAME_PX;
    const v = new THREE.Vector2((TOE_TOP.x - LEG_PIVOT[1].x) * k, -(TOE_TOP.y - LEG_PIVOT[1].y) * k);
    return v.rotateAround(new THREE.Vector2(), legAngle);
  }
  /** 髋关节（前腿）局部位置（未镜像、未形变） */
  static hip(size: number) {
    return new THREE.Vector2((LEG_PIVOT[1].x / FRAME_PX - 0.5) * size, (1 - LEG_PIVOT[1].y / FRAME_PX) * size);
  }

  headContact() {
    return this.localToWorld(this.poseLocal(this.toLocal(HEAD_TOP), null));
  }
  static headTop(size: number) {
    return new THREE.Vector2((HEAD_TOP.x / FRAME_PX - 0.5) * size, (1 - HEAD_TOP.y / FRAME_PX) * size);
  }
}
