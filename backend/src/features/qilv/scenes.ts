/**
 * 奇旅景点注册表（B2）。sceneId 与前端 apps/qilv-demo/web/src/content.json 的 scenes 键一一对应，
 * 不发明不存在的场景；杭州等新城市的场景等前端与素材组确认后再补。
 * keywords 用于知乎检索（V1.3 §1.3：每到一站按关键词检索真实内容）。
 */
export interface QilvScene {
  name: string;
  city: 'nanjing';
  keywords: string[];
}

export const SCENES: Record<string, QilvScene> = {
  monkey: { name: '猕猴世界', city: 'nanjing', keywords: ['红山动物园 猴山', '南京 动物园 猕猴'] },
  panda: { name: '大熊猫', city: 'nanjing', keywords: ['红山动物园 大熊猫', '南京 熊猫馆 体验'] },
  cat: { name: '猫科星球', city: 'nanjing', keywords: ['红山动物园 猫科星球', '南京 动物园 豹 虎'] },
  elephant: { name: '亚洲象', city: 'nanjing', keywords: ['红山动物园 亚洲象', '南京 动物园 大象'] },
  hornbill: { name: '犀鸟', city: 'nanjing', keywords: ['红山动物园 犀鸟', '动物园 鸟馆 体验'] },
  'qh-gate': { name: '夫子庙', city: 'nanjing', keywords: ['夫子庙 逛吃 体验', '南京 夫子庙 攻略'] },
  'qh-arch': { name: '古秦淮牌坊', city: 'nanjing', keywords: ['秦淮河 夫子庙 牌坊', '南京 老门东 秦淮'] },
  'qh-bank': { name: '秦淮河畔', city: 'nanjing', keywords: ['秦淮河 边 散步 体验', '南京 秦淮河 夜景'] },
  'qh-boat': { name: '夜游画舫', city: 'nanjing', keywords: ['秦淮河 画舫 夜游', '南京 夜游秦淮 值得吗'] },
  'qh-canal': { name: '河道夜色', city: 'nanjing', keywords: ['秦淮河 夜景 体验', '南京 内秦淮 河道'] },
  'qh-stage': { name: '水岸戏台', city: 'nanjing', keywords: ['秦淮河 戏台 演出', '南京 夫子庙 演出'] },
};

export function sceneOf(sceneId: string): QilvScene | undefined {
  return SCENES[sceneId];
}
