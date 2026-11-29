/**
 * 手绘合成管线：把一帧 3D 画面"画"成纸上的水彩加墨线。
 *
 * 渲染顺序（每帧）：
 *   1. 主通道：手绘材质（三段柔阶 + 局部暖光回弹 + 笔触肌理 + 大气透视）→ rtMain（颜色 + 深度）
 *   2. 法线通道：视空间法线 + 类别 → rtNormal（找轮廓、区分平涂 / 精细构件 / 水彩 / 不描线）
 *   3. 辉光通道：先写深度遮挡，再叠加光晕精灵与星空 → rtGlow（半分辨率）
 *   4. 氛围特效通道：先写深度遮挡，再画细雨丝、漂浮雨雾、地面水花、分形闪电 → rtFx（不走水彩晕边和抖动，绝不糊成黑丝！）
 *   5. 合成：静态毛边位移 → 水彩晕边与颜料沉积 → 分类权重的墨线 → 叠氛围雨雾 → 加光 → 乘纸 → 暗角 → 转场 → 夹在 ink..cream
 *
 * 关于"手抖"：原技能每秒重画 12 次（boil）。在可交互、会被长时间静看的 3D 场景里，全屏 12 fps 抖动的体感是
 * "页面在震动"，所以默认改为**静态**手工毛边：位移噪声固定在纸面上，边缘依旧不规则、颜料依旧溢出墨线，
 * 但静止时画面纹丝不动。`?boil=1` 可以打开动态抖动做对比。动起来的只留给真正的活物（雨、云、树、灯、船）。
 */
import * as THREE from 'three';
import { NOISE_GLSL } from './glsl';
import { WORLD } from './materials';
import { PAL } from './palette';
import { makeGrainTexture, makePaperTexture } from './paper';

export interface PipelineOptions {
  quality: 'high' | 'low';
}

/**
 * 辉光 / 雨雾通道深度遮挡时，一张网格该怎么画（纯函数，单测直接测）：
 *   own   = 用自己的 `userData.depthMat`（刘看山立牌、纸偶：同样的顶点变换 + alpha 裁剪，只按真实轮廓写深度）
 *   skip  = 这一步藏起来（主材质半透明且不写深度，或标了 `userData.noDepth`）
 *   solid = 用通用的只写深度材质（不透明实体）
 */
export type DepthRole = 'own' | 'skip' | 'solid';
export function depthRole(userData: { depthMat?: unknown; noDepth?: boolean }, main: { transparent: boolean; depthWrite: boolean } | undefined): DepthRole {
  if (userData.depthMat) return 'own';
  if (userData.noDepth || (main && main.transparent && !main.depthWrite)) return 'skip';
  return 'solid';
}

export class PaintedPipeline {
  readonly composite: THREE.ShaderMaterial;
  private rtMain: THREE.WebGLRenderTarget;
  private rtNormal: THREE.WebGLRenderTarget;
  private rtGlow: THREE.WebGLRenderTarget;
  private rtFx: THREE.WebGLRenderTarget;
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false });
  private swapped: { obj: THREE.Mesh; mat: THREE.Material | THREE.Material[] }[] = [];
  private hidden: THREE.Object3D[] = [];
  private pixelRatio: number;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    private glowScene: THREE.Scene,
    private fxScene: THREE.Scene,
    opts: PipelineOptions,
  ) {
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, opts.quality === 'high' ? 1.5 : 1);
    const depthTexture = new THREE.DepthTexture(1, 1);
    depthTexture.type = THREE.UnsignedIntType;
    this.rtMain = new THREE.WebGLRenderTarget(1, 1, { depthTexture, depthBuffer: true });
    this.rtNormal = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
    this.rtGlow = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
    this.rtFx = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
    const paper = makePaperTexture();
    const grain = makeGrainTexture();

    this.composite = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tColor: { value: this.rtMain.texture },
        tDepth: { value: depthTexture },
        tNormal: { value: this.rtNormal.texture },
        tGlow: { value: this.rtGlow.texture },
        tFx: { value: this.rtFx.texture },
        tPaper: { value: paper },
        tGrain: { value: grain },
        uRes: { value: new THREE.Vector2(1, 1) },
        uPaperScale: { value: new THREE.Vector2(1, 1) },
        uBoil: WORLD.uBoil,
        /** 0 = 静态毛边（默认），1 = 每秒 12 次重画 */
        uBoilOn: { value: 0 },
        uNear: { value: camera.near },
        uFar: { value: camera.far },
        uInk: { value: new THREE.Color(PAL.ink) },
        uCream: { value: new THREE.Color(PAL.cream) },
        uPaperCol: { value: new THREE.Color(PAL.paper) },
        /** 毛边位移幅度（像素）。静态，所以可以比动态时大一些 */
        uWobble: { value: 1.0 },
        /** 墨线粗细（像素） */
        uLineW: { value: 1.3 },
        uEdgeDark: { value: 1.75 },
        uGran: { value: 1.0 },
        uPaperK: { value: 1.0 },
        uWipe: { value: 0 },
        uWipeCenter: { value: new THREE.Vector2(0.5, 0.5) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        ${NOISE_GLSL}
        uniform sampler2D tColor, tDepth, tNormal, tGlow, tFx, tPaper, tGrain;
        uniform vec2 uRes, uPaperScale, uWipeCenter;
        uniform float uBoil, uBoilOn, uNear, uFar, uWobble, uLineW, uEdgeDark, uGran, uPaperK, uWipe;
        uniform vec3 uInk, uCream, uPaperCol;
        varying vec2 vUv;

        // 各类别的墨线权重；天空返回 -1（不参与）
        float clsW(float a) {
          if (a < 0.12) return -1.0;
          if (a < 0.42) return 0.3;   // fill：背景、云、岛体
          if (a < 0.58) return 0.42;  // detail：精细构件
          return 1.0;                 // wash / bare（bare 另有遮罩）
        }

        float linDepth(vec2 uv) {
          float z = texture2D(tDepth, uv).r * 2.0 - 1.0;
          return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
        }

        void main() {
          vec2 px = 1.0 / uRes;
          vec2 asp = vec2(uRes.x / uRes.y, 1.0);
          vec2 bq = vUv * asp * 3.2;
          float bf = uBoil * uBoilOn; // 静态毛边时恒为 0

          // ---- 1. 起笔抖动：低频位移，精细构件抖动减半防止糊边 ----
          vec2 wob = vec2(vnoise(bq + bf * 7.13), vnoise(bq + bf * 3.71 + 19.7)) - 0.5;
          vec4 nc = texture2D(tNormal, vUv);
          float cls = nc.a;
          float isSky = step(cls, 0.12);
          float isFill = step(0.20, cls) * step(cls, 0.42);
          float isDetail = step(0.42, cls) * step(cls, 0.58);
          float wobAmt = mix(1.9 + 2.0 * isFill + 1.8 * isSky, 0.85, isDetail);
          vec2 uvc = vUv + wob * wobAmt * uWobble * px;

          // ---- 2. 水彩：颜料在色块边缘堆积（变深），在纸纹凹处沉积（颗粒）----
          vec3 c = texture2D(tColor, uvc).rgb;
          float r = mix(2.8, 1.4, isDetail);
          vec3 bl = (texture2D(tColor, uvc + px * vec2(r, 0.0)).rgb + texture2D(tColor, uvc - px * vec2(r, 0.0)).rgb
                   + texture2D(tColor, uvc + px * vec2(0.0, r)).rgb + texture2D(tColor, uvc - px * vec2(0.0, r)).rgb) * 0.25;
          float ed = clamp(length(bl - c) * 4.6, 0.0, 1.0);
          c = pow(max(c, vec3(1e-4)), vec3(1.0 + uEdgeDark * ed * mix(1.0, 0.45, isDetail)));
          float g = texture2D(tGrain, vUv * uPaperScale).r;
          float dens = 1.0 - dot(c, vec3(0.299, 0.587, 0.114));
          c *= mix(1.0, 0.80 + 0.28 * g, uGran * dens * (0.52 + 0.44 * isFill + 0.28 * isSky));
          c *= 0.88 + 0.24 * fbm2(vUv * asp * 4.0 + cls * 13.0); // 纸吸色不匀：按区域起伏，固定不抖
          // 水痕：颜料干后在不规则的"水渍"边界处留下一圈稍深的色线（固定在纸面上）
          float pool = fbm2(vUv * asp * 2.3 + 7.0);
          c *= 1.0 - 0.07 * smoothstep(0.035, 0.0, abs(pool - 0.5)) * (1.0 - isSky);
          float lum0 = dot(c, vec3(0.299, 0.587, 0.114));
          c = mix(c, mix(vec3(lum0), uPaperCol, 0.42), 0.12);

          // ---- 3. 墨线：深度二阶差 + 法线差；实体清朗、背景柔和、精细构件用细线不糊黑 ----
          vec2 uvl = vUv + (vec2(vnoise(bq * 1.7 + bf * 5.3 + 3.0), vnoise(bq * 1.7 + bf * 2.9 + 41.0)) - 0.5) * 0.9 * uWobble * px;
          float press = 0.72 + 0.56 * vnoise(vUv * asp * 14.0 + bf * 0.37);
          vec2 s = px * uLineW * press * mix(1.0, 0.68, isDetail);
          float d0 = linDepth(uvl);
          float dl = linDepth(uvl - vec2(s.x, 0.0)), dr = linDepth(uvl + vec2(s.x, 0.0));
          float dd = linDepth(uvl - vec2(0.0, s.y)), du = linDepth(uvl + vec2(0.0, s.y));
          float dEdge = (abs(dl + dr - 2.0 * d0) + abs(du + dd - 2.0 * d0)) / max(d0, 0.1);
          vec4 nl = texture2D(tNormal, uvl - vec2(s.x, 0.0)), nr = texture2D(tNormal, uvl + vec2(s.x, 0.0));
          vec4 nd = texture2D(tNormal, uvl - vec2(0.0, s.y)), nu = texture2D(tNormal, uvl + vec2(0.0, s.y));
          float nEdge = length(nl.rgb - nr.rgb) + length(nu.rgb - nd.rgb);
          // 精细构件抬高一点法线阈值，只在真正的轮廓和主折角出线
          float edge = max(smoothstep(0.028, 0.082, dEdge), smoothstep(mix(0.42, 0.62, isDetail), mix(0.78, 0.98, isDetail), nEdge));
          float bare = max(max(step(0.9, nl.a), step(0.9, nr.a)), max(step(0.9, nu.a), step(0.9, nd.a)));
          bare = max(bare, step(0.9, cls));
          // 线的轻重按"两侧谁更重"定：天空本身不算。否则云、岛体贴着天空的外轮廓会按天空（最重）去描，变成贴纸边
          float clsWeight = max(max(clsW(cls), clsW(nl.a)), max(max(clsW(nr.a), clsW(nu.a)), clsW(nd.a)));
          clsWeight = clsWeight < 0.0 ? 1.0 : clsWeight;
          float lineK = edge * (1.0 - bare) * clsWeight;
          lineK *= mix(0.58, 1.0, smoothstep(0.12, 0.32, vnoise(vUv * asp * 38.0 + bf * 1.7)));
          lineK *= 1.0 - 0.68 * smoothstep(42.0, 118.0, min(d0, 200.0)); // 远处线淡
          c = mix(c, uInk, clamp(lineK, 0.0, 1.0) * 0.84);

          // ---- 4. 氛围特效层：柔和雨丝、雨雾、水花、分形闪电（不走晕边与墨线） ----
          vec4 fx = texture2D(tFx, vUv);
          c = c * (1.0 - fx.a) + fx.rgb;

          // ---- 5. 光：只做加法，在纸纹之下 ----
          c += texture2D(tGlow, vUv).rgb;

          // ---- 6. 纸 + 暖色暗角 ----
          vec3 paper = texture2D(tPaper, vUv * uPaperScale).rgb;
          c *= mix(vec3(1.0), paper, uPaperK);
          float vig = smoothstep(0.48, 0.98, length((vUv - 0.5) * asp));
          c *= mix(vec3(1.0), vec3(0.82, 0.74, 0.66), vig * 0.5);

          // ---- 7. 转场：带毛边的圆形收口，收到纸色 ----
          if (uWipe > 0.0) {
            vec2 dv = (vUv - uWipeCenter) * asp;
            float rad = mix(1.4, -0.12, uWipe);
            float rough = (vnoise(vec2(atan(dv.y, dv.x) * 5.0 + 3.0, uBoil * 0.5)) - 0.5) * 0.09;
            float m = smoothstep(rad - 0.012, rad + 0.012, length(dv) + rough);
            c = mix(c, uPaperCol * paper, m);
          }

          // 没有纯黑纯白
          gl_FragColor = vec4(clamp(c, uInk, uCream), 1.0);
        }
      `,
    });
    this.quadScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.composite));
  }

  setSize(w: number, h: number) {
    const pr = this.pixelRatio;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    const W = Math.max(1, Math.round(w * pr)), H = Math.max(1, Math.round(h * pr));
    this.rtMain.setSize(W, H);
    this.rtNormal.setSize(W, H);
    this.rtFx.setSize(W, H);
    this.rtGlow.setSize(Math.ceil(W / 2), Math.ceil(H / 2));
    this.composite.uniforms.uRes.value.set(W, H);
    WORLD.uViewH.value = H;
    this.composite.uniforms.uPaperScale.value.set(W / 1024, H / 1024);
  }

  /**
   * 辉光 / 雨雾通道的深度遮挡：不用全局 `scene.overrideMaterial`——那会盖掉纸片人自己的 alpha 裁剪和顶点变形，
   * 整张方形面片写进深度，身后的光晕、窗光、雨雾被裁出一块方形暗影；半透明不写深度的网格也会误写深度。
   * 在法线通道已换好的基础上逐网格切换：
   *   - 有 `userData.depthMat` 的（刘看山立牌、纸偶）用自己的轮廓深度材质；
   *   - 主材质半透明且不写深度的（或标了 `userData.noDepth`）这一步藏起来；
   *   - 其余不透明实体用 `depthOnly`。
   * 恢复和法线通道共用 swapped / hidden 两张表。
   */
  private useDepthMaterials() {
    for (const s of this.swapped) {
      const o = s.obj;
      const role = depthRole(o.userData, Array.isArray(s.mat) ? s.mat[0] : s.mat);
      if (role === 'own') o.material = o.userData.depthMat as THREE.Material;
      else if (role === 'skip') {
        o.visible = false;
        this.hidden.push(o);
      } else o.material = this.depthOnly;
    }
  }

  render() {
    const r = this.renderer;
    const prevClear = r.getClearColor(new THREE.Color());
    const prevAlpha = r.getClearAlpha();

    // 1. 主通道
    r.setRenderTarget(this.rtMain);
    r.setClearColor(PAL.paper, 1);
    r.clear();
    r.render(this.scene, this.camera);

    // 2. 法线通道：有 normalMat 的换材质，其余（天空等）藏起来
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!o.visible) return;
      const nm = o.userData?.normalMat as THREE.Material | undefined;
      if (nm && mesh.isMesh) {
        this.swapped.push({ obj: mesh, mat: mesh.material });
        mesh.material = nm;
      } else if ((mesh.isMesh || (o as THREE.Points).isPoints || (o as THREE.Line).isLine) && !nm) {
        this.hidden.push(o);
        o.visible = false;
      }
    });
    r.setRenderTarget(this.rtNormal);
    r.setClearColor(new THREE.Color(0.5, 0.5, 1), 0);
    r.clear();
    r.render(this.scene, this.camera);

    // 3. 辉光通道（半分辨率）：先写深度做遮挡（按网格换深度材质，见 useDepthMaterials），再叠光晕与星空
    r.setRenderTarget(this.rtGlow);
    r.setClearColor(0x000000, 0);
    r.clear();
    this.useDepthMaterials();
    r.render(this.scene, this.camera);
    const auto = r.autoClear;
    r.autoClear = false;
    r.render(this.glowScene, this.camera);
    r.autoClear = auto;

    // 4. 氛围特效通道（全分辨率）：同样的深度遮挡材质（第 3 步已换好），再渲染细雨丝、雨雾、水花、分形闪电
    r.setRenderTarget(this.rtFx);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(this.scene, this.camera);
    r.autoClear = false;
    r.render(this.fxScene, this.camera);
    r.autoClear = auto;

    for (const s of this.swapped) s.obj.material = s.mat;
    for (const o of this.hidden) o.visible = true;
    this.swapped.length = 0;
    this.hidden.length = 0;

    // 5. 合成到屏幕
    r.setRenderTarget(null);
    r.setClearColor(prevClear, prevAlpha);
    r.render(this.quadScene, this.quadCam);
  }
}
