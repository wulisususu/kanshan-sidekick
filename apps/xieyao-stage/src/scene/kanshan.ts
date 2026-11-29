/**
 * 刘看山：用官方序列帧做"纸片人"立牌，始终转向镜头（只绕竖轴转）。
 *
 * 为什么不建 3D 模型：IP 规则只允许加装饰、不许改核心造型；自建模型等于重画角色，需先向主办方确认。
 * 纸片人放在整张"手绘纸面"里反而协调：纸纹、起笔抖动、暗角一视同仁地压在它身上（看山奇旅"像贴上去"的问题来自
 * 写实背景，不是 2D 角色本身）。
 *
 * 素材不进仓库：`npm run kanshan` 从本地素材目录转出 public/kanshan/（已 gitignore）。缺素材时画一个占位轮廓。
 */
import * as THREE from 'three';
import { CLS, WORLD } from '../painted/materials';
import { loadSheets, placeholderSheet, type SheetMeta } from './kanshanSheets';

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const SHEET_UV = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec2 uGrid;
  uniform float uFrame;
  varying vec2 vUv;
  vec4 sheet() {
    vec2 cell = vec2(mod(uFrame, uGrid.x), floor(uFrame / uGrid.x));
    return texture2D(uMap, (vec2(cell.x, uGrid.y - 1.0 - cell.y) + vUv) / uGrid);
  }
`;

export class Kanshan {
  readonly mesh: THREE.Mesh;
  private uniforms = {
    uMap: { value: placeholderSheet().tex as THREE.Texture },
    uGrid: { value: new THREE.Vector2(1, 1) },
    uFrame: { value: 0 },
  };
  private meta: SheetMeta = { file: '', cols: 1, rows: 1, frames: 1, fps: 1 };
  private sheets = new Map<string, { tex: THREE.Texture; meta: SheetMeta }>();
  private current = 'idle';

  constructor(size = 2.6) {
    const geo = new THREE.PlaneGeometry(size, size);
    geo.translate(0, size / 2, 0);
    const paint = new THREE.ShaderMaterial({
      uniforms: { ...this.uniforms, uLightCol: WORLD.uLightCol, uLightK: WORLD.uLightK, uFlash: WORLD.uFlash, uFogCol: WORLD.uFogCol },
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        ${SHEET_UV}
        uniform vec3 uLightCol, uFogCol;
        uniform float uLightK, uFlash;
        void main() {
          vec4 t = sheet();
          if (t.a < 0.5) discard;
          // 只借一半环境光色：角色要始终读得清
          vec3 col = t.rgb * mix(vec3(1.0), uLightCol * uLightK, 0.45);
          col = mix(col, uFogCol, 0.08) + uFlash * 0.3;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const normal = new THREE.ShaderMaterial({
      uniforms: { ...this.uniforms },
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        ${SHEET_UV}
        void main() {
          if (sheet().a < 0.5) discard;
          gl_FragColor = vec4(0.5, 0.5, 1.0, ${CLS.bare.toFixed(2)}); // 不再描线：素材自带墨线
        }
      `,
    });
    // 辉光 / 雨雾通道的深度遮挡：只按真实轮廓写深度（同样的顶点变换 + 同样的 alpha 裁剪），
    // 否则整张方形立牌会以不透明方块写进深度，把身后的路灯光晕、窗光、雨雾裁出一块"方形贴纸暗影"
    const depth = new THREE.ShaderMaterial({
      colorWrite: false,
      uniforms: { ...this.uniforms },
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        ${SHEET_UV}
        void main() {
          if (sheet().a < 0.5) discard;
          gl_FragColor = vec4(0.0);
        }
      `,
    });
    this.mesh = new THREE.Mesh(geo, paint);
    this.mesh.userData = { cls: CLS.bare, paintMat: paint, normalMat: normal, depthMat: depth };
    this.mesh.renderOrder = 2;
  }

  /** 读取 public/kanshan/sheets.json（和运动副岛纸偶共用一份纹理）；没有就保持占位。 */
  async load() {
    this.sheets = await loadSheets();
    if (!this.sheets.size) return false;
    this.play(this.sheets.has(this.current) ? this.current : 'idle');
    return true;
  }

  play(name: string) {
    this.current = name;
    const s = this.sheets.get(name);
    if (!s) return;
    this.uniforms.uMap.value = s.tex;
    this.uniforms.uGrid.value.set(s.meta.cols, s.meta.rows);
    this.meta = s.meta;
  }

  update(t: number, camera: THREE.Camera) {
    const p = this.mesh.getWorldPosition(new THREE.Vector3());
    this.mesh.rotation.y = Math.atan2(camera.position.x - p.x, camera.position.z - p.z);
    this.uniforms.uFrame.value = Math.floor(t * this.meta.fps) % this.meta.frames;
  }
}
