/**
 * 经典问题清单（队友 B）：V1.2 §4.6.1 选题“热榜 + 长期热门的经典问题”，经典问题高赞回答多、差距明显。
 *
 * 每条是**真实知乎问题**的 ID 与标题（2026-11-15 联调时从真实 zhihu_search 响应的回答 URL
 * `/question/{qid}/answer/{aid}` 中取得，只保留问题 ID 和标题这两项公开元数据，不含回答内容）。
 * 生成题包时用标题搜索，只认 URL 里问题 ID 与之相同的回答，所以清单里的 ID 必须真实存在。
 *
 * 为什么不用“凭印象写的标题”：联调发现猜测的标题（如“有哪些让你相见恨晚的学习方法？”）在知乎上
 * 并不存在完全一致的问题，搜索只返回相似问题，精确匹配全部落空（4/4 淘汰）。
 * 扩充清单时请同样从真实搜索结果里取问题 ID，不要手写猜测。
 */
export interface TopicCandidate {
  title: string;
  /** 已知问题 ID 时按 ID 精确匹配；为 null 时按标题精确匹配（只忽略“ - 知乎”、空白和句末标点）。 */
  questionId: string | null;
  source: 'hot' | 'classic';
}

export interface ClassicTopic {
  title: string;
  questionId: string;
}

export const CLASSIC_TOPICS: readonly ClassicTopic[] = [
  { title: '有什么值得长期坚持的好习惯？', questionId: '440957405' },
  { title: '有哪些让你相见恨晚的数学学习方法？', questionId: '49457183' },
  { title: '如何克服严重的拖延症？', questionId: '20357585' },
  { title: '怎么样才能克服拖延症的？', questionId: '1950464743258173503' },
  { title: '有什么值得你长期坚持的好习惯？', questionId: '567771273' },
];

/** 兼容两种写法：真实问题 { title, questionId }（推荐），或只有标题（按标题精确匹配）。 */
export function classicCandidates(list: readonly (ClassicTopic | string)[] = CLASSIC_TOPICS): TopicCandidate[] {
  return list.map((c) => (typeof c === 'string' ? { title: c, questionId: null, source: 'classic' as const } : { title: c.title, questionId: c.questionId, source: 'classic' as const }));
}
