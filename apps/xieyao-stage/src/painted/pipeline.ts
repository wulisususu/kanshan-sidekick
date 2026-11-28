/**
 * 手绘合成管线：把一帧 3D 画面"画"成纸上的水彩加墨线。
 *
 * 渲染顺序（每帧）：
 *   1. 主通道：手绘材质（两段色阶 + 带色阴影 + 颜料不匀 + 大气透视）→ rtMain（颜色 + 深度）
 *   2. 法线通道：视空间法线 + 类别 → rtNormal（找轮廓、区分平涂 / 水彩 / 不描线）
 *   3. 辉光通道：先写深度遮挡，再叠加光晕精灵 → rtGlow（半分辨率）
 *   4. 合成：起笔抖动 → 水彩晕边与颜料沉积 → 墨线 → 加光 → 乘纸 → 暗角 → 转场 → 夹在 ink..cream 之间
 *
 * 与 painted-animation 的对应：
 *   paint({wash})        → 主通道平涂 + 类别 wash
 *   paint({fill,bleed})  → 类别 fill：更大的起笔抖动、更重的颗粒、更淡的线
 *   inkLine + boil       → 深度 / 法线边缘检测；线宽随"笔压"噪声变化，有断笔；噪声每秒换 12 次
 *   makePaper/makeGrain  → tPaper 乘在最后、tGrain 让颜料沉在纸纹里
 *   glow()               → 只用加法；在纸纹之下
 *   iris / brushWipe     → uWipe：带毛边的圆形转场，收到纸色
 */
import * as THREE from 'three';
import { NOISE_GLSL } from './glsl';
import { WORLD } from './materials';
import { PAL } from './palette';
import { makeGrainTexture, makePaperTexture } from './paper';

export interface PipelineOptions {
  quality: 'high' | 'low';
}

export class PaintedPipeline {
  readonly composite: THREE.ShaderMaterial;
  private rtMain: THREE.WebGLRenderTarget;
  private rtNormal: THREE.WebGLRenderTarget;
  private rtGlow: THREE.WebGLRenderTarget;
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
    opts: PipelineOptions,
  ) {
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, opts.quality === 'high' ? 1.5 : 1);
    const depthTexture = new THREE.DepthTexture(1, 1);
    depthTexture.type = THREE.UnsignedIntType;
    this.rtMain = new THREE.WebGLRenderTarget(1, 1, { depthTexture, depthBuffer: true });
    this.rtNormal = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
    this.rtGlow = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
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
        tPaper: { value: paper },
        tGrain: { value: grain },
        uRes: { value: new THREE.Vector2(1, 1) },
        uPaperScale: { value: new THREE.Vector2(1, 1) },
        uBoil: WORLD.uBoil,
        uNear: { value: camera.near },
        uFar: { value: camera.far },
        uInk: { value: new THREE.Color(PAL.ink) },
        uCream: { value: new THREE.Color(PAL.cream) },
        uPaperCol: { value: new THREE.Color(PAL.paper) },
        /** 起笔抖动幅度（像素）。0 = 关掉"手抖" */
        uWobble: { value: 1 },
        /** 墨线粗细（像素） */
        uLineW: { value: 1.6 },
        uEdgeDark: { value: 1.6 },
        uGran: { value: 0.8 },
        uPaperK: { value: 1 },
        uWipe: { value: 0 },
        uWipeCenter: { value: new THREE.Vector2(0.5, 0.5) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        ${NOISE_GLSL}
        uniform sampler2D tColor, tDepth, tNormal, tGlow, tPaper, tGrain;
        uniform vec2 uRes, uPaperScale, uWipeCenter;
        uniform float uBoil, uNear, uFar, uWobble, uLineW, uEdgeDark, uGran, uPaperK, uWipe;
        uniform vec3 uInk, uCream, uPaperCol;
        varying vec2 vUv;

        float linDepth(vec2 uv) {
          float z = texture2D(tDepth, uv).r * 2.0 - 1.0;
          return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
        }

        void main() {
          vec2 px = 1.0 / uRes;
          vec2 asp = vec2(uRes.x / uRes.y, 1.0);
          vec2 bq = vUv * asp * 3.2;

          // ---- 1. 起笔抖动：低频位移，每秒换 12 次（boil）----
          vec2 wob = vec2(vnoise(bq + uBoil * 7.13), vnoise(bq + uBoil * 3.71 + 19.7)) - 0.5;
          vec4 nc = texture2D(tNormal, vUv);
          float cls = nc.a;
          float isFill = step(0.2, cls) * step(cls, 0.5);
          float isSky = step(cls, 0.1);
          vec2 uvc = vUv + wob * (2.6 + 2.4 * isFill + 2.0 * isSky) * uWobble * px;

          // ---- 2. 水彩：颜料在色块边缘堆积（变深），在纸纹凹处沉积（颗粒）----
          vec3 c = texture2D(tColor, uvc).rgb;
          float r = 3.5;
          vec3 bl = (texture2D(tColor, uvc + px * vec2(r, 0.0)).rgb + texture2D(tColor, uvc - px * vec2(r, 0.0)).rgb
                   + texture2D(tColor, uvc + px * vec2(0.0, r)).rgb + texture2D(tColor, uvc - px * vec2(0.0, r)).rgb) * 0.25;
          float ed = clamp(length(bl - c) * 5.0, 0.0, 1.0);
          c = pow(max(c, vec3(1e-4)), vec3(1.0 + uEdgeDark * ed));
          float g = texture2D(tGrain, vUv * uPaperScale).r;
          float dens = 1.0 - dot(c, vec3(0.299, 0.587, 0.114));
          c *= mix(1.0, 0.78 + 0.3 * g, uGran * dens * (0.55 + 0.45 * isFill + 0.3 * isSky));
          c *= 0.88 + 0.24 * fbm2(vUv * asp * 4.0 + cls * 13.0); // 纸吸色不匀：按区域起伏，固定不抖
          float lum0 = dot(c, vec3(0.299, 0.587, 0.114));
          c = mix(c, mix(vec3(lum0), uPaperCol, 0.45), 0.12); // 颜色压一点灰：水彩不会是数码饱和色

          // ---- 3. 墨线：深度二阶差 + 法线差；笔压变化、偶有断笔 ----
          vec2 uvl = vUv + (vec2(vnoise(bq * 1.7 + uBoil * 5.3 + 3.0), vnoise(bq * 1.7 + uBoil * 2.9 + 41.0)) - 0.5) * 1.2 * uWobble * px;
          float press = 0.65 + 0.7 * vnoise(vUv * asp * 14.0 + uBoil * 0.37);
          vec2 s = px * uLineW * press;
          float d0 = linDepth(uvl);
          float dl = linDepth(uvl - vec2(s.x, 0.0)), dr = linDepth(uvl + vec2(s.x, 0.0));
          float dd = linDepth(uvl - vec2(0.0, s.y)), du = linDepth(uvl + vec2(0.0, s.y));
          float dEdge = (abs(dl + dr - 2.0 * d0) + abs(du + dd - 2.0 * d0)) / max(d0, 0.1);
          vec4 nl = texture2D(tNormal, uvl - vec2(s.x, 0.0)), nr = texture2D(tNormal, uvl + vec2(s.x, 0.0));
          vec4 nd = texture2D(tNormal, uvl - vec2(0.0, s.y)), nu = texture2D(tNormal, uvl + vec2(0.0, s.y));
          float nEdge = length(nl.rgb - nr.rgb) + length(nu.rgb - nd.rgb);
          float edge = max(smoothstep(0.03, 0.09, dEdge), smoothstep(0.4, 0.75, nEdge));
          float bare = max(max(step(0.9, nl.a), step(0.9, nr.a)), max(step(0.9, nu.a), step(0.9, nd.a)));
          bare = max(bare, step(0.9, cls));
          float lineK = edge * (1.0 - bare) * mix(1.0, 0.3, isFill);
          lineK *= mix(0.5, 1.0, smoothstep(0.12, 0.32, vnoise(vUv * asp * 38.0 + uBoil * 1.7)));
          lineK *= 1.0 - 0.7 * smoothstep(45.0, 120.0, min(d0, 200.0)); // 远处线淡
          c = mix(c, uInk, clamp(lineK, 0.0, 1.0) * 0.88);

          // ---- 4. 光：只做加法，在纸纹之下 ----
          c += texture2D(tGlow, vUv).rgb;

          // ---- 5. 纸 + 暖色暗角 ----
          vec3 paper = texture2D(tPaper, vUv * uPaperScale).rgb;
          c *= mix(vec3(1.0), paper, uPaperK);
          float vig = smoothstep(0.45, 0.95, length((vUv - 0.5) * asp));
          c *= mix(vec3(1.0), vec3(0.8, 0.72, 0.64), vig * 0.55);

          // ---- 6. 转场：带毛边的圆形收口，收到纸色 ----
          if (uWipe > 0.0) {
            vec2 dv = (vUv - uWipeCenter) * asp;
            float rad = mix(1.4, -0.12, uWipe); // 收到负值：合上时毛边不会在中心留一点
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
    this.rtGlow.setSize(Math.ceil(W / 2), Math.ceil(H / 2));
    this.composite.uniforms.uRes.value.set(W, H);
    this.composite.uniforms.uPaperScale.value.set(W / 1024, H / 1024);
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

    // 2. 法线通道：有 normalMat 的换材质，其余（天空、雨、星）藏起来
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

    // 3. 辉光：用同一份可见集合写深度做遮挡，再叠光晕
    r.setRenderTarget(this.rtGlow);
    r.setClearColor(0x000000, 0);
    r.clear();
    this.scene.overrideMaterial = this.depthOnly;
    r.render(this.scene, this.camera);
    this.scene.overrideMaterial = null;
    const auto = r.autoClear;
    r.autoClear = false;
    r.render(this.glowScene, this.camera);
    r.autoClear = auto;

    for (const s of this.swapped) s.obj.material = s.mat;
    for (const o of this.hidden) o.visible = true;
    this.swapped.length = 0;
    this.hidden.length = 0;

    // 4. 合成到屏幕
    r.setRenderTarget(null);
    r.setClearColor(prevClear, prevAlpha);
    r.render(this.quadScene, this.quadCam);
  }
}
