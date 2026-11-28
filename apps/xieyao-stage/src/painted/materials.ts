/**
 * 手绘材质。
 *
 * 类别写进法线通道 alpha，交给合成着色器决定墨线粗细和晕染程度：
 *   CLS.sky    (0.00) 天空：法线通道清空处
 *   CLS.fill   (0.33) 背景/地形：草地、岩体、云海。更晕、颗粒更重，墨线淡
 *   CLS.detail (0.50) 精细构件：瓦片、窗棂、栏杆、花草、小道具。保留水彩感，但墨线细而轻，避免细部糊黑
 *   CLS.wash   (0.66) 实体主廓：墙体、大屋顶、树干、船身。整块平涂，轮廓墨线清楚
 *   CLS.bare   (1.00) 不描线：刘看山序列帧、贴地柔影、发光玻璃芯
 *
 * 新增表现力（仍保持 100% 纸上水彩感，无 PBR 高光）：
 * - 顶点色支持（配合 PaintKit 合批，使每块瓦片/木板/岩石带微妙手绘色差）
 * - 局部暖光回弹（窗灯/门灯/路灯柔和照亮周围墙面、檐下与石径，雨夜氛围更立体）
 * - 程序化纸面笔触肌理（木纹/石层/草触），零外部贴图
 */
import * as THREE from 'three';
import { NOISE_GLSL } from './glsl';

export const CLS = { sky: 0, fill: 0.33, detail: 0.5, wash: 0.66, bare: 1 } as const;
export type PaintClass = (typeof CLS)[keyof typeof CLS];

export const MAX_LAMPS = 20;

/** 全场共享的"世界"uniform：天气切换与局部暖灯只改这里。 */
export const WORLD = {
  uTime: { value: 0 },
  /** 线条"抖动"的帧号：每秒 12 次重新起笔（BOIL = 12） */
  uBoil: { value: 0 },
  uLightDir: { value: new THREE.Vector3(-0.4, 0.8, 0.4).normalize() },
  uLightCol: { value: new THREE.Color('#EAE4D8') },
  uLightK: { value: 1 },
  uShadowCol: { value: new THREE.Color('#56628A') },
  uFogCol: { value: new THREE.Color('#C2BFB5') },
  uFogNear: { value: 26 },
  uFogFar: { value: 95 },
  uSkyTop: { value: new THREE.Color('#8593A8') },
  uSkyBottom: { value: new THREE.Color('#D4CDBF') },
  uCloudCol: { value: new THREE.Color('#9AA2B2') },
  uCloudAmt: { value: 0.7 },
  uStars: { value: 0 },
  uRain: { value: 0 },
  uWind: { value: 0.25 },
  uGlowK: { value: 1 },
  uFlash: { value: 0 },
  /** 天气饱和度：细雨/暴雨/深夜偏灰，晚霞饱满 */
  uSat: { value: 1 },
  /** 雨丝、水花的颜色（浅天用深靛灰，深天用冷银） */
  uRainCol: { value: new THREE.Color('#5D6E87') },
  /** 画布高度（像素，含像素比）：雨丝线宽保底用 */
  uViewH: { value: 900 },
  /** 岛上暖光源：xyz = 位置（随岛偏移自动加 uIslandY），w = 半径（0 表示未启用） */
  uLamps: { value: Array.from({ length: MAX_LAMPS }, () => new THREE.Vector4(0, 0, 0, 0)) },
  uLampCol: { value: new THREE.Color('#FFCB78') },
  uIslandY: { value: 0 },
};

/** 登记一盏会影响周围墙面/地面水彩暖色回弹的局部暖灯（最多 MAX_LAMPS 盏）。 */
let lampCursor = 0;
export function resetWorldLamps() {
  lampCursor = 0;
  for (let i = 0; i < MAX_LAMPS; i++) WORLD.uLamps.value[i].set(0, 0, 0, 0);
}
/** 返回槽位下标（满了返回 -1）：会开关的灯（夜场灯塔）靠它改半径 */
export function registerWorldLamp(pos: THREE.Vector3, radius: number): number {
  if (lampCursor >= MAX_LAMPS) return -1;
  WORLD.uLamps.value[lampCursor].set(pos.x, pos.y, pos.z, radius);
  return lampCursor++;
}

const WORLD_UNIFORMS_GLSL = /* glsl */ `
uniform float uTime;
uniform float uBoil;
uniform vec3 uLightDir;
uniform vec3 uLightCol;
uniform float uLightK;
uniform vec3 uShadowCol;
uniform vec3 uFogCol;
uniform float uFogNear;
uniform float uFogFar;
uniform vec3 uSkyTop;
uniform vec3 uSkyBottom;
uniform float uGlowK;
uniform float uFlash;
uniform float uWind;
uniform vec4 uLamps[${MAX_LAMPS}];
uniform vec3 uLampCol;
uniform float uIslandY;
uniform float uSat;
uniform vec3 uCloudCol;
`;

/** 顶点：可选风吹摇摆（树冠、草、挂旗）与顶点色传递。主通道和法线通道共用。 */
const VERTEX_BODY = /* glsl */ `
uniform float uTime;
uniform float uSway;
uniform float uWind;
varying vec3 vW;
varying vec3 vN;
varying vec3 vV;
varying vec3 vVN;
varying float vDepth;
varying vec3 vColor;
void main() {
  #ifdef USE_COLOR
    vColor = color;
  #else
    vColor = vec3(1.0);
  #endif
  vec4 w = modelMatrix * vec4(position, 1.0);
  float windK = 0.7 + uWind * 1.15;
  float lift = max(position.y, 0.0);
  w.x += sin(uTime * (1.3 + uWind * 0.9) + w.z * 0.75 + w.x * 0.35) * uSway * lift * 0.065 * windK;
  w.z += cos(uTime * (1.1 + uWind * 0.7) + w.x * 0.65) * uSway * lift * 0.042 * windK;
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vVN = normalize(normalMatrix * normal);
  vec4 mv = viewMatrix * w;
  vV = mv.xyz;
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

export interface PaintOptions {
  color: THREE.ColorRepresentation;
  cls?: PaintClass;
  /** 分面着色（岩石、屋顶）：用屏幕导数求面法线 */
  flat?: boolean;
  /** 0..1：窗灯、灯笼自身的亮色 */
  emissive?: number;
  emissiveColor?: THREE.ColorRepresentation;
  /** 颜料不匀的程度，默认 1 */
  pigment?: number;
  sway?: number;
  opacity?: number;
  /** 是否乘算几何体顶点色（PaintKit 合批开启） */
  vertexColors?: boolean;
  /** 表面程序化手绘笔触：0=标准水彩，1=木纹/砖瓦细笔，2=岩壁水平层理，3=草坡笔触 */
  grainKind?: 0 | 1 | 2 | 3;
  /** 双面渲染（如旗帜、窗帘、船帆） */
  doubleSide?: boolean;
  /** 0..1：固有色换成当前天气的云色（云团、炊烟用）。1 = 完全随天气 */
  cloudTint?: number;
  /** 远景大气透视：雾距离乘数（远山用 0.5 左右，让 150 米外的山不被雾完全吃掉），默认 1 */
  haze?: number;
  /** 0..1：越高处雾越薄（山顶从云雾里透出来），默认 0 */
  peakClear?: number;
  /** 0..1：夜里亮色（雪）被月光提亮：月照雪峰。只在有星星的天气生效 */
  moonlit?: number;
  /** 云雾脚：世界高度。此高度往上约 9 米内，颜色渐渐融进天气云色（远山脚融进云海，没有硬边） */
  mistBase?: number;
}

export interface PaintMesh extends THREE.Mesh {
  userData: { cls: PaintClass; paintMat: THREE.Material; normalMat: THREE.Material };
}

export function paintMaterial(o: PaintOptions): THREE.ShaderMaterial {
  const transparent = (o.opacity ?? 1) < 1;
  return new THREE.ShaderMaterial({
    transparent,
    depthWrite: !transparent,
    side: o.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    vertexColors: Boolean(o.vertexColors),
    uniforms: {
      ...WORLD,
      uAlbedo: { value: new THREE.Color(o.color) },
      uFlat: { value: o.flat ? 1 : 0 },
      uEmissive: { value: o.emissive ?? 0 },
      uEmissiveCol: { value: new THREE.Color(o.emissiveColor ?? '#FFD27A') },
      uPigment: { value: o.pigment ?? 1 },
      uSway: { value: o.sway ?? 0 },
      uOpacity: { value: o.opacity ?? 1 },
      uGrainKind: { value: o.grainKind ?? 0 },
      uCloudTint: { value: o.cloudTint ?? 0 },
      uHaze: { value: o.haze ?? 1 },
      uPeakClear: { value: o.peakClear ?? 0 },
      uMoonlit: { value: o.moonlit ?? 0 },
      uMistY: { value: o.mistBase ?? -9999 },
      uStars: WORLD.uStars,
    },
    vertexShader: VERTEX_BODY,
    fragmentShader: /* glsl */ `
      ${WORLD_UNIFORMS_GLSL}
      ${NOISE_GLSL}
      uniform vec3 uAlbedo;
      uniform float uFlat;
      uniform float uEmissive;
      uniform vec3 uEmissiveCol;
      uniform float uPigment;
      uniform float uOpacity;
      uniform float uGrainKind;
      uniform float uCloudTint;
      uniform float uHaze;
      uniform float uPeakClear;
      uniform float uMoonlit;
      uniform float uMistY;
      uniform float uStars;
      varying vec3 vW;
      varying vec3 vN;
      varying float vDepth;
      varying vec3 vColor;
      void main() {
        vec3 n = normalize(vN);
        if (uFlat > 0.5) n = normalize(cross(dFdx(vW), dFdy(vW)));
        if (!gl_FrontFacing) n = -n;

        vec3 baseCol = uAlbedo * vColor;
        // 云：固有色就是天气的云色，往天底色上提一点亮，才像被天光透过的水彩云
        vec3 cloudCol = mix(uCloudCol, uSkyBottom, 0.42) * 1.1 * vColor;
        baseCol = mix(baseCol, cloudCol, uCloudTint);
        float ndl = dot(n, normalize(uLightDir));

        // 三段柔和手绘色阶：深影 / 半调 / 亮面，让小建筑结构转折更清晰
        float b1 = smoothstep(-0.18, 0.08, ndl) * 0.56;
        float b2 = smoothstep(0.32, 0.62, ndl) * 0.44;
        float b = b1 + b2;
        // 底部/檐下环境遮蔽感：朝下的面自然沉一点
        float hemi = 0.86 + 0.14 * clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 shadowTint = mix(uShadowCol, vec3(1.0), 0.34);
        vec3 col = baseCol * mix(shadowTint, uLightCol * uLightK, b) * hemi;

        // 天光回填：朝上的面略带天色
        col += baseCol * uSkyTop * 0.08 * (n.y * 0.5 + 0.5);

        // 局部暖光水彩回弹：窗灯、门灯、灯笼柔柔照亮附近墙面与石径
        float warmAcc = 0.0;
        for (int i = 0; i < ${MAX_LAMPS}; i++) {
          vec4 lp = uLamps[i];
          if (lp.w > 0.01) {
            vec3 lpos = vec3(lp.x, lp.y + uIslandY, lp.z);
            vec3 d = lpos - vW;
            float dist = length(d);
            float att = clamp(1.0 - dist / lp.w, 0.0, 1.0);
            att = att * att;
            float facing = 0.38 + 0.62 * max(dot(n, normalize(d + vec3(1e-4))), 0.0);
            warmAcc += att * facing;
          }
        }
        col += baseCol * uLampCol * min(warmAcc, 1.25) * 0.52 * uGlowK;

        // 颜料不匀 + 材质笔触（世界空间固定，不随帧闪烁）
        vec3 wp = vW - vec3(0.0, uIslandY, 0.0);
        float p = fbm3(wp * 0.52);
        col *= 1.0 + (p - 0.5) * 0.30 * uPigment;

        if (uGrainKind > 0.5 && uGrainKind < 1.5) {
          // 木板 / 灰泥 / 瓦片细笔触
          float stroke = vnoise(vec2(wp.x * 6.5 + wp.z * 6.5, wp.y * 16.0));
          col *= 0.94 + stroke * 0.12;
        } else if (uGrainKind >= 1.5 && uGrainKind < 2.5) {
          // 岩壁水平层理 + 苔痕
          float strata = vnoise(vec2(wp.y * 2.8 + fbm2(wp.xz * 0.4) * 1.4, (wp.x + wp.z) * 0.55));
          col *= 0.86 + strata * 0.28;
        } else if (uGrainKind >= 2.5) {
          // 草坡笔触：柔和的明暗草斑
          float patchN = fbm2(wp.xz * 0.85);
          float tuft = vnoise(wp.xz * 5.2);
          col *= (0.91 + patchN * 0.18) * (0.96 + tuft * 0.08);
        }

        // 偶发闪电微弱补光（克制，不把全屏洗白）
        col += baseCol * uFlash * 0.22;

        // 月照雪峰：夜里亮色的固有色（雪）泛冷银光
        float bright = smoothstep(0.72, 0.92, dot(baseCol, vec3(0.299, 0.587, 0.114)));
        col += mix(uLightCol, vec3(0.92, 0.94, 1.0), 0.4) * bright * uStars * uMoonlit * 0.42;

        // 云雾脚：山脚融进云海（和云海用同一套云色与受光）
        float mist = smoothstep(uMistY + 9.0, uMistY + 0.5, vW.y);
        vec3 seaCol = mix(uCloudCol, uSkyBottom, 0.42) * 1.1 * (uLightCol * uLightK * 0.9 + uSkyTop * 0.08);
        col = mix(col, seaCol, mist);

        // 天气饱和度（在雾和自发光之前：暖窗不被压灰）
        col = mix(vec3(dot(col, vec3(0.299, 0.587, 0.114))), col, uSat);

        // 大气透视
        float f = smoothstep(uFogNear, uFogFar, vDepth * uHaze);
        f *= 1.0 - uPeakClear * smoothstep(-15.0, 35.0, vW.y);
        col = mix(col, uFogCol, f * 0.9);
        col = mix(col, uEmissiveCol, clamp(uEmissive * (0.58 + 0.42 * min(uGlowK, 1.15)), 0.0, 1.0));
        gl_FragColor = vec4(col, uOpacity);
      }
    `,
  });
}

/** 法线通道：rgb = 视空间法线，a = 类别。给合成着色器找轮廓、分材质。 */
export function normalMaterial(cls: PaintClass, sway = 0, flat = false, doubleSide = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    uniforms: { ...WORLD, uSway: { value: sway }, uCls: { value: cls }, uFlat: { value: flat ? 1 : 0 } },
    vertexShader: VERTEX_BODY,
    fragmentShader: /* glsl */ `
      uniform float uCls;
      uniform float uFlat;
      varying vec3 vV;
      varying vec3 vVN;
      void main() {
        vec3 n = normalize(vVN);
        if (uFlat > 0.5) n = normalize(cross(dFdx(vV), dFdy(vV)));
        if (!gl_FrontFacing) n = -n;
        gl_FragColor = vec4(n * 0.5 + 0.5, uCls);
      }
    `,
  });
}

/** 造一个手绘网格：同时备好主通道材质和法线通道材质。 */
export function paintMesh(geo: THREE.BufferGeometry, o: PaintOptions): PaintMesh {
  const cls = o.cls ?? CLS.wash;
  const paintMat = paintMaterial(o);
  const mesh = new THREE.Mesh(geo, paintMat) as unknown as PaintMesh;
  // 法线通道一律用平滑法线：分面只影响上色（水彩的块面），不让每个三角面都出墨线
  mesh.userData = { cls, paintMat, normalMat: normalMaterial(cls, o.sway ?? 0, false, o.doubleSide ?? false) };
  return mesh;
}

/** 天空：竖向两色水彩渐变 + 低频云团 + 横向笔触。 */
export function skyMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { ...WORLD },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_Position.z = gl_Position.w; // 永远在最远处
      }
    `,
    fragmentShader: /* glsl */ `
      ${WORLD_UNIFORMS_GLSL}
      ${NOISE_GLSL}
      uniform float uCloudAmt;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 col = mix(uSkyBottom, uSkyTop, smoothstep(0.2, 0.78, h));
        // 云：水彩团块，边缘软、内部有深浅
        vec2 q = vec2(atan(vDir.z, vDir.x) * 2.2, vDir.y * 5.0);
        float c = fbm2(q * 1.3 + vec2(uTime * 0.012, 0.0));
        float m = smoothstep(0.50, 0.72, c) * uCloudAmt * smoothstep(0.10, 0.46, h);
        col = mix(col, uCloudCol, m * 0.78);
        // 横向干笔：天空不是数码渐变
        float streak = vnoise(vec2(q.x * 0.6, vDir.y * 60.0));
        col *= 0.97 + streak * 0.05;
        // 偶发闪电让远空微亮
        col += vec3(0.75, 0.80, 0.95) * uFlash * 0.24 * smoothstep(0.32, 0.82, h);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * 水彩水面：溪流、泉池、瀑布共用。
 * - 颜色 = 天色倒影（随天气）+ 青绿底色；岸边颜料堆积变深（水彩的"水边线"）；
 * - 顺流的浅色笔触随时间流动（uFlow：每秒流过的距离）；瀑布更快、更白；
 * - 近处暖灯在水面上留一抹暖色倒影。
 * 几何需要 uv：u = 横向 0..1，v = 顺流方向的累计长度（米）。
 */
export function waterMaterial(o: { flow?: number; fall?: boolean; length?: number; opacity?: number } = {}): THREE.ShaderMaterial {
  const transparent = (o.opacity ?? 1) < 1 || Boolean(o.fall);
  return new THREE.ShaderMaterial({
    transparent,
    depthWrite: !transparent,
    side: THREE.DoubleSide,
    uniforms: { ...WORLD, uFlow: { value: o.flow ?? 0.6 }, uFall: { value: o.fall ? 1 : 0 }, uLen: { value: o.length ?? 1 }, uOpacity: { value: o.opacity ?? 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vW;
      varying float vDepth;
      void main() {
        vUv = uv;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        vec4 mv = viewMatrix * w;
        vDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${WORLD_UNIFORMS_GLSL}
      ${NOISE_GLSL}
      uniform float uFlow, uFall, uLen, uOpacity;
      varying vec2 vUv;
      varying vec3 vW;
      varying float vDepth;
      void main() {
        float across = abs(vUv.x * 2.0 - 1.0);
        vec3 sky = mix(uSkyBottom, uSkyTop, 0.45);
        vec3 deep = mix(vec3(0.16, 0.42, 0.5), uShadowCol, 0.3);
        vec3 col = mix(deep, sky, mix(0.3, 0.55, uFall)) * mix(0.8, 1.05, uLightK);
        // 顺流笔触：细长的浅色水纹
        float v = vUv.y - uTime * uFlow;
        float streak = vnoise(vec2(vUv.x * mix(7.0, 11.0, uFall), v * mix(0.9, 0.35, uFall)));
        streak = smoothstep(0.62, 0.9, streak);
        col = mix(col, mix(sky, vec3(0.96, 0.95, 0.9), 0.5 + 0.4 * uFall), streak * mix(0.45, 0.75, uFall));
        // 瀑布整体更白、更透（水花与水雾）
        col = mix(col, vec3(0.93, 0.94, 0.94) * mix(vec3(1.0), uLightCol, 0.4), uFall * 0.45);
        // 岸边颜料堆积
        col *= 1.0 - 0.3 * smoothstep(0.55, 0.98, across) * (1.0 - uFall);
        // 暖灯倒影
        float warm = 0.0;
        for (int i = 0; i < ${MAX_LAMPS}; i++) {
          vec4 lp = uLamps[i];
          if (lp.w > 0.01) {
            float dd = length(vec3(lp.x, lp.y + uIslandY, lp.z) - vW);
            warm += pow(clamp(1.0 - dd / (lp.w * 1.1), 0.0, 1.0), 2.0);
          }
        }
        col += uLampCol * min(warm, 1.0) * 0.35 * uGlowK;
        col += vec3(0.6) * uFlash * 0.2;
        col = mix(vec3(dot(col, vec3(0.299, 0.587, 0.114))), col, uSat);
        float f = smoothstep(uFogNear, uFogFar, vDepth);
        col = mix(col, uFogCol, f * 0.9);
        // 瀑布：两侧与底部羽化，落进云海里
        float a = uOpacity;
        a *= mix(1.0, (1.0 - smoothstep(0.55, 1.0, across)) * (1.0 - smoothstep(uLen * 0.7, uLen, vUv.y)) * (0.75 + 0.25 * streak), uFall);
        gl_FragColor = vec4(col, a);
      }
    `,
  });
}
