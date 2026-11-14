/**
 * 经典问题清单（队友 B）：V1.2 §4.6.1 选题“热榜 + 长期热门的经典问题”，经典问题高赞回答多、差距明显。
 *
 * 注意：这里只是**候选搜索词**，不是题目数据。生成题包时用标题搜索，只有搜索结果里
 * 标题（去掉“ - 知乎”）与之精确一致、且 URL 能解析出同一问题 ID 的回答才会入选；
 * 匹配不上的条目会被自动淘汰并计入生成报告，不会产生任何伪造题目。上线前请运营核对/替换。
 */
export interface TopicCandidate {
  title: string;
  /** 已知问题 ID（来自热榜 URL）时按 ID 精确匹配；经典问题为 null，按标题精确匹配。 */
  questionId: string | null;
  source: 'hot' | 'classic';
}

export const CLASSIC_TITLES: readonly string[] = [
  '有哪些让你相见恨晚的学习方法？',
  '如何克服拖延症？',
  '有哪些让你受益终身的好习惯？',
  '有哪些值得一看的纪录片？',
  '为什么要读书？',
  '如何培养阅读习惯？',
  '读研和工作哪个更好？',
  '程序员如何提高自己的编程水平？',
  '怎样才能早睡早起？',
  '有哪些冷门但很有意思的知识？',
  '一个人在家可以做哪些有意思的事？',
  '如何系统地学习经济学？',
  '有哪些好用的效率工具？',
  '考研的意义是什么？',
  '你有哪些相见恨晚的生活小技巧？',
  '人为什么会做梦？',
  '如何高效学习？',
  '健身的好处有哪些？',
  '如何提高自己的写作能力？',
  '第一份工作应该选择大公司还是小公司？',
  '为什么猫咪那么受欢迎？',
  '如何学好英语？',
  '年轻人应该如何理财？',
  '有哪些适合新手的家常菜？',
  '如何看待“内卷”？',
];

export function classicCandidates(titles: readonly string[] = CLASSIC_TITLES): TopicCandidate[] {
  return titles.map((title) => ({ title, questionId: null, source: 'classic' as const }));
}
