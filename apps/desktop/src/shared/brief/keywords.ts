/**
 * 看山报兴趣主题（F0_DECISIONS B10）：预置主题 + 自定义关键词，只做本地关键词匹配，
 * 不展示官方分类，只影响本机筛选与排序。
 */
import type { HotTopic } from '../api/types';

export interface TopicPreset {
  id: string;
  label: string;
  keywords: string[];
}

export const TOPIC_PRESETS: TopicPreset[] = [
  { id: 'tech', label: '科技', keywords: ['AI', '人工智能', '大模型', '芯片', '手机', '电脑', '软件', '编程', '互联网', '算法', '科技', '数码', '机器人', '电动车', '新能源'] },
  { id: 'career', label: '职场', keywords: ['工作', '职场', '公司', '面试', '跳槽', '大厂', '加班', '工资', '薪资', '老板', '同事', '创业', '裁员', '求职', '应届'] },
  { id: 'life', label: '生活', keywords: ['生活', '吃', '早餐', '健康', '睡眠', '租房', '旅行', '家庭', '父母', '孩子', '恋爱', '婚姻', '宠物', '运动', '减肥'] },
];

export interface TopicFilter {
  /** 选中的预置主题 id，或 'custom:<关键词>'；null 表示全部。 */
  active: string | null;
  customKeywords: string[];
}

export function keywordsFor(active: string, custom: string[]): string[] {
  if (active.startsWith('custom:')) return [active.slice(7)];
  const preset = TOPIC_PRESETS.find((p) => p.id === active);
  return preset ? preset.keywords : custom;
}

function matches(item: HotTopic, keywords: string[]): number {
  const hay = `${item.title} ${item.summary ?? ''}`.toLowerCase();
  let score = 0;
  for (const k of keywords) {
    const key = k.trim().toLowerCase();
    if (key && hay.includes(key)) score++;
  }
  return score;
}

/** 按当前主题筛选；未选主题时按自定义关键词命中数稳定上浮，其余保持原顺序。 */
export function applyTopicFilter(items: HotTopic[], filter: TopicFilter): HotTopic[] {
  if (filter.active) {
    const keys = keywordsFor(filter.active, filter.customKeywords);
    return items.filter((i) => matches(i, keys) > 0);
  }
  if (filter.customKeywords.length === 0) return items;
  return items
    .map((item, index) => ({ item, index, score: matches(item, filter.customKeywords) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((x) => x.item);
}

export interface InterestPrefs {
  /** 关注的预置主题 id。 */
  followed: string[];
  customKeywords: string[];
}

export interface RankedTopic {
  item: HotTopic;
  /** 热榜原始位置（从 0 开始），用于恢复原顺序和同分稳定。 */
  index: number;
  /** 命中的关注项（预置主题名或自定义关键词），用于向用户解释为什么排在前面。 */
  reasons: string[];
}

/**
 * 本机兴趣排序（可解释、可恢复）：每个关注的预置主题命中算 1 分（同一主题多个关键词命中也只算 1 分），
 * 每个自定义关键词命中算 1 分；分数高的在前，同分保持热榜原顺序。没有任何关注项时原样返回。
 * 只在本机计算，不上传兴趣，也不代表知乎官方分类。
 */
export function rankByInterest(items: HotTopic[], prefs: InterestPrefs): RankedTopic[] {
  const presets = TOPIC_PRESETS.filter((p) => prefs.followed.includes(p.id));
  const ranked = items.map((item, index) => {
    const reasons: string[] = [];
    for (const p of presets) if (matches(item, p.keywords) > 0) reasons.push(p.label);
    for (const k of prefs.customKeywords) if (matches(item, [k]) > 0) reasons.push(k);
    return { item, index, reasons };
  });
  if (!presets.length && !prefs.customKeywords.length) return ranked;
  return ranked.sort((a, b) => b.reasons.length - a.reasons.length || a.index - b.index);
}
