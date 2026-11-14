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
