/**
 * 手绘材质。
 *
 * painted-animation 有两种上色：角色和道具用"平涂 wash"加墨线，背景用"水彩 fill"（晕边、颜料肌理、细线或无线）。
 * 3D 里对应成"类别"，写进法线通道的 alpha，交给合成着色器决定墨线粗细和晕染程度：
 *   CLS.wash  实体：房子、树、道具、角色。整块平涂，墨线清楚。
 *   CLS.fill  背景：岩体、云海、远山。更晕、颗粒更重，墨线淡。
 *   CLS.bare  不描线：雨、刘看山序列帧（素材自带墨线，不要描两遍）。
 *   天空：法线通道清空处（alpha 0）。
 *
 * 光照：两段柔和色阶（亮面 / 暗面），暗面是带色的，不是变黑；没有高光、没有 PBR。
 * 深度：远处褪向雾色（远 = 更淡、更偏天色），对应原技能"farther = smaller, bluer, paler"。
 */
import * as THREE from 'three';
import { NOISE_GLSL } from './glsl';

export const CLS = { sky: 0, fill: 0.33, wash: 0.66, bare: 1 } as const;
export type PaintClass = (typeof CLS)[keyof typeof CLS];

/** 全场共享的"世界"uniform：天气切换只改这里。 */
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
  uGlowK: { value: 1 },
  uFlash: { value: 0 },
};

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
`;

/** 顶点：可选风吹摇摆（树冠、草）。主通道和法线通道共用，保证两遍几何一致。 */
const VERTEX_BODY = /* glsl */ `
uniform float uTime;
uniform float uSway;
varying vec3 vW;
varying vec3 vN;
varying vec3 vV;
varying vec3 vVN;
varying float vDepth;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  float lift = max(position.y, 0.0);
  w.x += sin(uTime * 1.3 + w.z * 0.7) * uSway * lift * 0.08;
  w.z += cos(uTime * 1.1 + w.x * 0.6) * uSway * lift * 0.05;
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
}

export interface PaintMesh extends THREE.Mesh {
  userData: { cls: PaintClass; paintMat: THREE.Material; normalMat: THREE.Material };
}

export function paintMaterial(o: PaintOptions): THREE.ShaderMaterial {
  const transparent = (o.opacity ?? 1) < 1;
  return new THREE.ShaderMaterial({
    transparent,
    depthWrite: !transparent,
    uniforms: {
      ...WORLD,
      uAlbedo: { value: new THREE.Color(o.color) },
      uFlat: { value: o.flat ? 1 : 0 },
      uEmissive: { value: o.emissive ?? 0 },
      uEmissiveCol: { value: new THREE.Color(o.emissiveColor ?? '#FFD27A') },
      uPigment: { value: o.pigment ?? 1 },
      uSway: { value: o.sway ?? 0 },
      uOpacity: { value: o.opacity ?? 1 },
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
      varying vec3 vW;
      varying vec3 vN;
      varying float vDepth;
      void main() {
        vec3 n = normalize(vN);
        if (uFlat > 0.5) n = normalize(cross(dFdx(vW), dFdy(vW)));
        float ndl = dot(n, normalize(uLightDir));
        // 两段柔和色阶：像水彩先铺暗面、再留出亮面
        float b = smoothstep(-0.08, 0.08, ndl) * 0.62 + smoothstep(0.42, 0.58, ndl) * 0.38;
        vec3 shadowTint = mix(uShadowCol, vec3(1.0), 0.38);
        vec3 col = uAlbedo * mix(shadowTint, uLightCol * uLightK, b);
        // 天光回填：朝上的面略带天色
        col += uAlbedo * uSkyTop * 0.07 * (n.y * 0.5 + 0.5);
        // 颜料不匀：世界空间低频噪声，固定不抖（纸上的一块颜料，不随帧变）
        float p = fbm3(vW * 0.45);
        col *= 1.0 + (p - 0.5) * 0.36 * uPigment;
        col += uAlbedo * uFlash * 0.35;
        // 大气透视
        float f = smoothstep(uFogNear, uFogFar, vDepth);
        col = mix(col, uFogCol, f * 0.92);
        col = mix(col, uEmissiveCol, clamp(uEmissive * (0.55 + 0.45 * uGlowK), 0.0, 1.0));
        gl_FragColor = vec4(col, uOpacity);
      }
    `,
  });
}

/** 法线通道：rgb = 视空间法线，a = 类别。给合成着色器找轮廓、分材质。 */
export function normalMaterial(cls: PaintClass, sway = 0, flat = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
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
  mesh.userData = { cls, paintMat, normalMat: normalMaterial(cls, o.sway ?? 0, false) };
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
      uniform vec3 uCloudCol;
      uniform float uCloudAmt;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 col = mix(uSkyBottom, uSkyTop, smoothstep(0.2, 0.78, h)); // 俯视镜头也看得到渐变
        // 云：水彩团块，边缘软、内部有深浅
        vec2 q = vec2(atan(vDir.z, vDir.x) * 2.2, vDir.y * 5.0);
        float c = fbm2(q * 1.3 + vec2(uTime * 0.012, 0.0));
        float m = smoothstep(0.52, 0.72, c) * uCloudAmt * smoothstep(0.12, 0.45, h);
        col = mix(col, uCloudCol, m * 0.75);
        // 横向干笔：天空不是数码渐变
        float streak = vnoise(vec2(q.x * 0.6, vDir.y * 60.0));
        col *= 0.97 + streak * 0.05;
        col += uFlash * 0.35;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}
