/**
 * Mock 数据。全部是为联调前开发编写的【示意数据】，不是真实知乎内容；
 * 响应 meta.dataMode 固定为 mock，界面必须显示“演示数据”（接口规范 2.3）。
 */
import type { DecisionReport, GamePack, GameQuestion, HotTopic, SourceCard, ZhihuEvidence } from '../api/types';

const T0 = '2026-11-14T05:50:00Z';

export const MOCK_TOPICS: HotTopic[] = [
  ['为什么国内止痛药普遍使用布洛芬而不是阿司匹林？', '从药理机制和不良反应两方面看，两者适用场景不同……'],
  ['在图书馆看闲书而不是自习的人，是怎么想的？', '有人觉得图书馆的安静本身就值得……'],
  ['人一定要有一份“稳定”的工作才算好吗？', null],
  ['高架上的风筝线为什么能割坏汽车？遇到该怎么办？', '细线在高速下的切割力远超直觉……'],
  ['早餐适合吃什么？', null],
  ['大模型写的代码，团队里应该怎么评审？', '多位工程师分享了评审清单和踩过的坑……'],
  ['应届生第一份工作选大厂还是创业公司？', '回答集中在成长速度、稳定性与家庭托底三个方面……'],
  ['租房时有哪些容易被忽略的细节？', '采光、噪音、水压和合同条款被反复提到……'],
  ['新能源车冬天续航打折是怎么回事？', '电池化学特性与热管理策略决定了衰减幅度……'],
  ['如何看待越来越多年轻人选择回老家工作？', null],
  ['手机芯片的“制程”到底意味着什么？', '制程数字与实际性能并非一一对应……'],
  ['养猫之前应该做哪些准备？', '疫苗、绝育、预算与时间投入是高频建议……'],
].map(([title, summary], i) => ({
  rank: i + 1,
  questionId: String(700100 + i),
  title: `［示意］${title}`,
  url: `https://www.zhihu.com/question/${700100 + i}`,
  thumbnailUrl: null,
  summary: summary ? `［示意］${summary}` : null,
  fetchedAt: T0,
}));

function q(i: number, stem: string, a: [string, string | null, number], b: [string, string | null, number]): GameQuestion {
  const qid = String(800100 + i);
  const opt = (id: 'A' | 'B', [excerpt, author, votes]: [string, string | null, number], aid: number) => ({
    optionId: id,
    answerId: String(aid),
    authorName: author,
    authorHeadline: null,
    excerpt: `［示意］${excerpt}`,
    sourceUrl: `https://www.zhihu.com/question/${qid}/answer/${aid}`,
    voteUpCount: votes,
    createTime: '2026-11-10T08:00:00Z',
  });
  const oa = opt('A', a, 9900 + i * 2);
  const ob = opt('B', b, 9901 + i * 2);
  return {
    id: `qg_${String(i).padStart(3, '0')}`,
    gameType: 'high-vote',
    questionId: qid,
    stem: `［示意］${stem}`,
    options: [oa, ob],
    correctOptionId: oa.voteUpCount > ob.voteUpCount ? 'A' : 'B',
    sourceRefs: [oa.sourceUrl, ob.sourceUrl],
    qualityStatus: 'valid',
    capturedAt: '2026-11-14T04:58:00Z',
  };
}

export const MOCK_PACK: GamePack = {
  packId: 'pack_mock_20261114',
  generatedAt: '2026-11-14T05:00:00Z',
  capturedAt: '2026-11-14T04:58:00Z',
  questions: [
    q(1, '在图书馆看闲书而不是自习的人，是怎么想的？', ['看闲书本身就是一种学习，只是没有考试。', '示例答主甲', 1848], ['图书馆的安静让我更容易读进去。', null, 34]),
    q(2, '为什么很多人工作后反而不爱看书了？', ['不是不爱看，是下班后的注意力被耗尽了。', '示例答主乙', 2310], ['因为工作本身就需要大量阅读。', '示例答主丙', 120]),
    q(3, '第一次养猫最容易犯什么错？', ['以为猫不需要陪伴。', '示例答主丁', 88], ['没提前做好家里的防护网。', '示例答主戊', 905]),
    q(4, '程序员如何避免“越写越不会写”？', ['定期写不依赖框架的小项目。', '示例答主己', 640], ['把每次评审意见整理成自己的清单。', null, 41]),
    q(5, '租房最该先看合同还是先看房？', ['先看房，再逐条读合同。', '示例答主庚', 75], ['先确认房东身份和产权，再谈别的。', '示例答主辛', 1203]),
    q(6, '早起真的能提高效率吗？', ['关键是固定作息，不是几点起。', '示例答主壬', 3420], ['早上的大块时间确实更难被打断。', '示例答主癸', 516]),
    q(7, '应届生怎么判断一家公司值不值得去？', ['看带你的人，而不是看公司名气。', '示例答主子', 1980], ['看现金流和最近一年的人员变动。', null, 260]),
    q(8, '为什么有人喜欢一个人旅行？', ['节奏完全由自己决定。', '示例答主丑', 99], ['一个人才会和当地人说更多话。', '示例答主寅', 734]),
    q(9, '新手做饭最该先学什么？', ['先学会控制火候。', '示例答主卯', 1520], ['先学会三道常吃的家常菜。', '示例答主辰', 330]),
    q(10, '怎样和父母聊自己的职业选择？', ['先讲清楚你打算怎么兜底。', '示例答主巳', 2766], ['别指望一次聊完，分几次说。', null, 410]),
    q(11, '电动车冬天要怎么保养电池？', ['尽量停在室内或带保温的地方。', '示例答主午', 58], ['电量别长期低于两成。', '示例答主未', 640]),
    q(12, '读研和工作，哪个更能提升竞争力？', ['取决于行业是否认学历。', '示例答主申', 1130], ['先工作两年再决定，信息会多很多。', '示例答主酉', 3880]),
  ],
};

export const MOCK_EVIDENCE: ZhihuEvidence[] = [
  ['示例答主甲', '互联网从业者', '大厂前两年学到的流程和协作方式，换到哪里都用得上；但要警惕只做边缘模块。', 1800, 126, 'answer-1'],
  ['示例答主乙', null, '创业公司一个人顶几个岗位，成长快，但要先看清公司还能活多久。', 293, 41, 'answer-2'],
  [null, null, '家里没有托底的话，第一份工作先选稳定收入，别把试错成本压在自己身上。', 46, 9, 'answer-3'],
  ['示例答主丙', '前创业公司技术负责人', '我们团队的应届生里，成长最快的是被扔进核心项目的那几个，跟公司大小关系不大。', 812, 77, 'answer-4'],
  ['示例答主丁', null, '大厂的螺丝钉也分位置，核心业务的螺丝钉和边缘业务的螺丝钉是两回事。', 1204, 98, 'answer-5'],
  ['示例答主戊', '人力资源', '简历上第一段经历的公司名，在之后几年的筛选里确实有分量，这是现实。', 655, 132, 'answer-6'],
  ['示例答主己', null, '创业公司倒闭后我花了半年才找到下一份工作，期间心态很差。', 389, 64, 'answer-7'],
  ['示例答主庚', '职业规划咨询', '与其问大厂还是创业公司，不如先问自己三年后想具备什么能力。', 921, 55, 'answer-8'],
  ['示例答主辛', null, '我去了大厂，第一年几乎在写文档和对齐，第二年才真正碰到代码核心。', 274, 38, 'answer-9'],
].map(([author, headline, excerpt, votes, comments, slug], i) => ({
  evidenceId: `E${i + 1}`,
  sourceType: 'answer',
  questionId: String(600100 + (i % 3)),
  answerId: String(990100 + i),
  questionTitle: '［示意］毕业后第一份工作，去大厂还是创业公司？',
  url: `https://www.zhihu.com/question/${600100 + (i % 3)}/answer/${990100 + i}`,
  excerpt: `［示意］${excerpt as string}`,
  authorName: author as string | null,
  authorHeadline: headline as string | null,
  authorBadgeText: null,
  voteUpCount: votes as number,
  commentCount: comments as number,
  featuredComments: i === 0 ? [{ authorName: '示例评论者', content: '［示意］同意，关键是别一直待在边缘组。', likeCount: 32 }] : [],
  authorityLevel: null,
  createTime: '2026-10-02T08:00:00Z',
  editTime: null,
  capturedAt: '2026-11-14T05:59:00Z',
  _slug: slug,
})).map(({ _slug, ...e }) => e as ZhihuEvidence);

export function mockReport(query: string, depth: 'compact' | 'full'): DecisionReport {
  return {
    query,
    summary: '［示意］多数回答认为第一份工作的关键不是公司大小，而是能否接触核心业务、有人带；经济压力大时稳定收入的权重更高。',
    consensus: [
      { text: '［示意］能否进入核心项目、有没有人带，比公司规模更影响成长速度。', evidenceIds: ['E1', 'E4', 'E5'], confidence: 'high' },
      { text: '［示意］第一段经历的公司名在之后几年的求职筛选中有实际分量。', evidenceIds: ['E6', 'E1'], confidence: 'medium' },
    ],
    disagreements: [
      {
        topic: '［示意］试错成本由谁承担',
        sides: [
          { label: 'A', claim: { text: '［示意］年轻时试错成本低，创业公司成长更快。', evidenceIds: ['E2', 'E4'], confidence: 'medium' } },
          { label: 'B', claim: { text: '［示意］没有家庭托底时，失败的代价会持续很久。', evidenceIds: ['E3', 'E7'], confidence: 'medium' } },
        ],
      },
    ],
    minorityViews: [{ text: '［示意］与其在两者间选，不如先明确三年后想具备的能力，再倒推选择。', evidenceIds: ['E8'], confidence: 'low' }],
    risks: [
      { text: '［示意］大厂边缘岗位前一两年可能主要在写文档和对齐，接触不到核心。', evidenceIds: ['E9', 'E5'], confidence: 'medium' },
      { text: '［示意］创业公司倒闭后的空窗期对心态和简历都有影响。', evidenceIds: ['E7'], confidence: 'medium' },
    ],
    applicability: [{ text: '［示意］以上经验主要来自互联网行业，其他行业的参考价值有限。', evidenceIds: ['E1', 'E2'], confidence: 'low' }],
    limitations: ['［示意］样本主要来自互联网从业者，其他行业回答较少。', '［示意］摘录不是全文，个别观点可能被截断。'],
    depth,
    evidenceRefs: MOCK_EVIDENCE.map((e) => e.evidenceId),
    createdAt: '2026-11-14T06:00:20Z',
  };
}

export const MOCK_ANSWER_CHUNKS = [
  '［示意］RAG（检索增强生成）是在回答前先从资料库里检索相关片段，',
  '再把片段和问题一起交给模型生成答案；',
  '微调则是用你的数据继续训练模型本身。\n\n',
  '简单说：知识经常变化、需要给出处时更适合 RAG；',
  '需要模型掌握固定的格式、语气或专门技能时更适合微调。',
  '两者也可以结合使用。',
];

export const MOCK_SOURCES: SourceCard[] = [
  { title: '［示意］RAG 评测方法综述', url: 'https://www.zhihu.com/question/500100/answer/900100', authorName: '示例答主丙', voteUpCount: 128, excerpt: '［示意］从召回率和答案忠实度两个维度评估……', capturedAt: T0 },
  { title: '［示意］微调和 RAG 怎么选？', url: 'https://www.zhihu.com/question/500101/answer/900101', authorName: null, voteUpCount: 56, excerpt: null, capturedAt: T0 },
  { title: '［示意］企业知识库落地踩坑记录', url: 'https://www.zhihu.com/question/500102/answer/900102', authorName: '示例答主丁', voteUpCount: null, excerpt: '［示意］文档切分粒度比模型选择更影响效果……', capturedAt: T0 },
];

export const MOCK_ANGLES = (question: string) => [
  { angleId: 'a1', query: `${question.slice(0, 18)} 经验` },
  { angleId: 'a2', query: `${question.slice(0, 18)} 后悔` },
  { angleId: 'a3', query: `${question.slice(0, 18)} 风险` },
];
