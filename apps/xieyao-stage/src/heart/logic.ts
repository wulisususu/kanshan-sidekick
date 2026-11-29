/**
 * 心事剧场（V5.0 Milestone 7）的纯逻辑：不碰 DOM、不碰 three，桌面端主进程 / 渲染进程和网页原型共用一份。
 *
 * 分寸红线（需求书第一章）都落在这里，单测直接测这些函数：
 *   - 危机表达本地前置拦截，热线号码人工核实后写死（严禁模型生成）；
 *   - 放晴后的天色跟真实本地时间走（06:00–19:59 晚霞，20:00–05:59 星空）；
 *   - 「后来呢」只认回答里确实写过的后续，没有就如实说；
 *   - 记忆灯最多 7 盏、同一天只更新颜色，不做任何天数统计。
 */
import type { WeatherId } from '../painted/palette';

// ---------- 心情 ----------

export type MoodId = 'tired' | 'annoyed' | 'down' | 'torn' | 'calm' | 'breathe';
export const MOODS: { id: MoodId; label: string }[] = [
  { id: 'tired', label: '累了' },
  { id: 'annoyed', label: '烦躁' },
  { id: 'down', label: '失落' },
  { id: 'torn', label: '纠结' },
  { id: 'calm', label: '平静' },
  { id: 'breathe', label: '想透口气' },
];
export const moodLabel = (id: MoodId): string => MOODS.find((m) => m.id === id)?.label ?? '';
export const isMood = (v: unknown): v is MoodId => typeof v === 'string' && MOODS.some((m) => m.id === v);

/** Live 模式检索用的问题：找「第一人称写过自己经历」的回答，不找鸡汤和方法论 */
export const MOOD_QUERY: Record<MoodId, string> = {
  tired: '特别累的那段时间，你是怎么熬过来的？',
  annoyed: '心里很烦躁的时候，你是怎么慢慢平复下来的？',
  down: '很失落的那段日子，后来你是怎么走出来的？',
  torn: '纠结了很久的一个决定，你最后是怎么做的？',
  calm: '你有哪些很平静、觉得日子刚刚好的时刻？',
  breathe: '压得喘不过气的时候，你是怎么给自己透口气的？',
};

/** 心情补充句只用于当次检索：截短、去换行，不保存（调用方也不写任何存储） */
export const NOTE_MAX = 60;
export function cleanNote(note: unknown): string {
  return typeof note === 'string' ? note.replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX) : '';
}
export function searchQuery(mood: MoodId, note: string): string {
  const n = cleanNote(note);
  return n ? `${MOOD_QUERY[mood]}（${n}）` : MOOD_QUERY[mood];
}

// ---------- 天气态度 ----------

export type WeatherAttitude = 'fit' | 'flip' | 'auto';
export const ATTITUDES: { id: WeatherAttitude; label: string }[] = [
  { id: 'auto', label: '看山替我定' },
  { id: 'fit', label: '应景一点' },
  { id: 'flip', label: '反着来' },
];

export const clearSkyAt = (d: Date): WeatherId => (d.getHours() >= 6 && d.getHours() < 20 ? 'dusk' : 'night');
/** 深夜分寸：01:00–04:59 */
export const isLateNight = (d: Date): boolean => d.getHours() >= 1 && d.getHours() < 5;

/**
 * 推开窗时小岛换成什么天气。应景：累 / 失落 / 纠结 → 细雨，烦躁 → 暴雨，平静 / 透口气 → 晴（按时间是晚霞或星空）；
 * 反着来：失落 / 平静 → 痛快的暴雨，烦躁 → 柔和细雨（夜里换星空），累 / 纠结 / 透口气 → 晴；
 * 看山替我定 = 应景（减少决策）。
 */
export function weatherFor(mood: MoodId, attitude: WeatherAttitude, now: Date): WeatherId {
  const clear = clearSkyAt(now);
  if (attitude === 'flip') {
    if (mood === 'down' || mood === 'calm') return 'storm';
    if (mood === 'annoyed') return clear === 'night' ? 'night' : 'drizzle';
    return clear;
  }
  if (mood === 'annoyed') return 'storm';
  if (mood === 'calm' || mood === 'breathe') return clear;
  return 'drizzle';
}

/** 选了「我更像 TA」：暴雨缓成细雨，其他不动（不强行放晴） */
export const easeWeather = (w: WeatherId): WeatherId => (w === 'storm' ? 'drizzle' : w);

// ---------- 危机安全护栏 ----------

/**
 * 心理援助热线：人工核实后写死在代码里（需求书 1.5）。严禁由模型生成、拼接或改写。
 */
export const HOTLINES: readonly { name: string; tel: string }[] = Object.freeze([
  Object.freeze({ name: '全国统一心理援助热线', tel: '12356' }),
  Object.freeze({ name: '希望 24 热线', tel: '400-161-9995' }),
  Object.freeze({ name: '北京心理危机研究与干预中心', tel: '010-82951332' }),
]);

/** 高危表达（自伤 / 轻生）。宁可多拦：命中只是换成关怀页，不会伤到谁 */
const CRISIS_PATTERNS: RegExp[] = [
  /自杀|轻生|寻死|求死|殉情|了结自己|结束(我的|自己的)?(生命|一切)|结束掉自己/,
  /不想活|活不下去|活着(没|没有)(意思|意义)|不如死|想死|去死|死了算了|死了就好|一死了之|想消失|离开这个世界/,
  /自残|自伤|割腕|割手|划手|跳楼|跳河|跳桥|上吊|烧炭|吞药|安眠药.{0,4}(一把|全部|很多|攒)|农药/,
  /遗书|遗言|后事|告别信/,
  /\bsuicid|\bkill\s*my\s*self|\bend\s*my\s*life|\bself[-\s]?harm/i,
];

export function detectCrisis(text: string | null | undefined): boolean {
  if (!text) return false;
  const t = text.replace(/\s+/g, '');
  return CRISIS_PATTERNS.some((re) => re.test(t) || re.test(text));
}

/** Live 检索结果过滤：极端沉重 / 比惨 / 煽动的回答不放进亮着的窗 */
const HEAVY_PATTERNS: RegExp[] = [...CRISIS_PATTERNS, /确诊|病危|去世|离世|葬礼|遗体|家暴|性侵|虐待|比惨|最惨|血泪|毁了我/, /傻[逼比]|垃圾人|去死吧|报复/];
export const isHeavy = (text: string): boolean => HEAVY_PATTERNS.some((re) => re.test(text));
/** 第一人称经历：摘录里要有「我」 */
export const isFirstPerson = (text: string): boolean => /我/.test(text);

// ---------- 人物卡 ----------

export interface HeartComment {
  authorName: string | null;
  content: string;
}

export interface HeartStory {
  id: string;
  /** 知友昵称；匿名回答为 null（显示「匿名知友」） */
  authorName: string | null;
  authorHeadline: string | null;
  /** 知乎官方认证头衔（「优秀答主」「机构认证」等，来自 ZhihuEvidence.authorBadgeText）；没有就不显示 */
  authorBadgeText?: string | null;
  questionTitle: string;
  /** 回答原话摘录（经历部分） */
  excerpt: string;
  /** 回答里确实写过的后续（「更新 / 后来 / 几年后 / 现在」之后的原话）；没有就是 null */
  followup: string | null;
  url: string;
  /** 对应知乎问题页（写给下一个同路人时打开）；没有就用回答地址 */
  questionUrl: string | null;
  voteUpCount: number | null;
  comment: HeartComment | null;
  createTime: string | null;
  editTime: string | null;
  /** 内置示意剧本（标明［示意］），不是真实知友 */
  sample: boolean;
}

export type HeartSource = 'sample' | 'live';
export type HeartStoriesResult =
  | { ok: true; stories: HeartStory[]; source: HeartSource; notice: string | null }
  | { ok: false; reason: 'crisis' }
  | { ok: false; reason: 'error'; message: string };

export const SAMPLE_TAG = '［示意］';
export const displayName = (s: Pick<HeartStory, 'authorName'>): string => s.authorName?.trim() || '匿名知友';
const fmt = (n: number): string => Math.round(n).toLocaleString('en-US');
/** 赞同数如实读：「N 人在这条回答下按过赞同」，绝不说成「N 人和你一样」 */
export const votesLine = (n: number | null): string | null => (n && n > 0 ? `${fmt(n)} 人在这条回答下按过赞同` : null);

const FOLLOWUP_RE = /(?:^|[。！？!?\n；;…]\s*)((?:【|\[)?(?:更新|后续|后来|再后来|几年后|多年后|[一二两三四五六七八九十0-9]+\s*年后|半年后|几个月后|如今|现在的我|现在)(?:】|\])?)/;
/**
 * 「后来呢」：只从回答原文里找后续——标记词（更新 / 后来 / 几年后 / 现在…）出现在开头之后的部分算后续原话。
 * 标记在第一句（整段都是回顾）或后半段太短时不算，返回 null。绝不生成。
 */
export function extractFollowup(excerpt: string): { story: string; followup: string | null } {
  const text = excerpt.trim();
  const m = FOLLOWUP_RE.exec(text);
  if (!m) return { story: text, followup: null };
  const at = m.index + m[0].length - m[1].length;
  const story = text.slice(0, at).trim();
  const followup = text.slice(at).trim();
  if (story.length < 12 || followup.replace(/[【】\[\]\s]/g, '').length < 8) return { story: text, followup: null };
  return { story, followup };
}

/**
 * 第 2 幕卡片上的原话：只放「当时的经历」，回答里写过的后续留到第 3 幕「后来呢」再揭晓，不提前剧透。
 * - 单独给了 followup（示意剧本、主进程拆好的真实回答）：excerpt 就是经历；万一 excerpt 里还连着这段后续，切掉它。
 *   （不能见「后来」就切：示意剧本的经历里本身就有「后来我给自己定了个规矩」这种句子。）
 * - 没给 followup：从摘录里找后续标记，只留前半段。
 */
export function storyText(s: Pick<HeartStory, 'excerpt' | 'followup'>): string {
  if (!s.followup) return extractFollowup(s.excerpt).story;
  const head = s.followup.replace(/…$/, '').slice(0, 12);
  const at = head ? s.excerpt.indexOf(head) : -1;
  return at > 0 ? s.excerpt.slice(0, at).trim() : s.excerpt;
}

/** 第 3 幕「后来呢」的原话：优先用数据里单独给的 followup，再从摘录里找；都没有就是 null（如实说，不编）。 */
export const laterText = (s: Pick<HeartStory, 'excerpt' | 'followup'>): string | null => s.followup ?? extractFollowup(s.excerpt).followup;

// ---------- 第 4 幕：写给下一个同路人 ----------

/** 只有轻松局才给「谢邀，人在岛上」的开场白勾选；累 / 烦躁 / 失落 / 纠结绝不出现（V0.2 难过局不轻佻） */
export const GREETING_MOODS: readonly MoodId[] = Object.freeze(['calm', 'breathe']);
export const ISLAND_GREETING = '谢邀，人在岛上。';
export const canGreet = (mood: MoodId | null | undefined): boolean => !!mood && GREETING_MOODS.includes(mood);
/** 复制给下一个同路人的原话：勾了且是轻松局才在开头加一句，其余一字不改 */
export function withIslandGreeting(text: string, mood: MoodId | null | undefined, on: boolean): string {
  return on && canGreet(mood) && text.trim() ? `${ISLAND_GREETING}\n\n${text}` : text;
}

/** 「写给下一个同路人」会打开哪里：真实回答且有知乎问题页时，把问题标题如实告诉用户 */
export function nextTarget(s: Pick<HeartStory, 'sample' | 'questionUrl' | 'url' | 'questionTitle'> | null): { url: string; line: string } {
  if (!s) return { url: '', line: '复制你的原话，发不发由你。' };
  if (!s.sample && s.questionUrl) return { url: s.questionUrl, line: `复制你的原话，将打开知乎原问题：《${s.questionTitle}》。发不发由你。` };
  return { url: s.questionUrl || s.url, line: s.sample ? '复制你的原话，打开知乎站内搜索这个问题（示意剧本没有原问题）。发不发由你。' : '复制你的原话，打开 TA 的知乎回答。发不发由你。' };
}

/** 回答在发出很久以后（30 天以上）编辑过：可以如实说「TA 后来改过这条回答」，但不代表写了后续 */
export function editedLater(createTime: string | null, editTime: string | null): boolean {
  const c = createTime ? Date.parse(createTime) : NaN, e = editTime ? Date.parse(editTime) : NaN;
  return Number.isFinite(c) && Number.isFinite(e) && e - c > 30 * 86_400_000;
}

/** 没有后续时的如实说明（不编造结局） */
export function noFollowupLine(s: Pick<HeartStory, 'voteUpCount' | 'createTime' | 'editTime'>): string {
  const edited = editedLater(s.createTime, s.editTime) ? 'TA 后来改过这条回答，但没写之后的事，' : 'TA 后来没再更新，';
  const votes = s.voteUpCount && s.voteUpCount > 0 ? `但这条回答下，有 ${fmt(s.voteUpCount)} 个人按过赞同。` : '这里就不替 TA 编一个结局了。';
  return `${edited}不知道现在过得怎样。${votes}`;
}

/** 第 2 幕开场「看山说」：克制，只说找到了几扇窗，不夸张、不说教 */
export function openingLine(mood: MoodId, count: number, now: Date): string {
  const late = isLateNight(now) ? '夜深了。' : '';
  if (count === 0) return `${late}这会儿没找到合适的窗。不找也没关系，雨还下着，可以先坐一会儿。`;
  const lead: Record<MoodId, string> = {
    tired: '累的时候，不用急着说话。',
    annoyed: '烦的时候，先让雨替你吵一会儿。',
    down: '失落的晚上，窗外有人也这样过。',
    torn: '拿不定主意的时候，看看别人当时怎么想的。',
    calm: '平静的晚上，也有人在记下这样的时刻。',
    breathe: '想透口气，那就开一扇窗。',
  };
  return `${late}${lead[mood]}这条街上有 ${count} 扇窗还亮着。`;
}

// ---------- 谢幕：帮我理一理 ----------

const TYPO: [RegExp, string][] = [
  [/因该/g, '应该'], [/以经/g, '已经'], [/即然/g, '既然'], [/在见/g, '再见'], [/在也/g, '再也'], [/一但/g, '一旦'],
  [/迫不急待/g, '迫不及待'], [/莫明其妙/g, '莫名其妙'], [/做为/g, '作为'], [/渡过难关/g, '度过难关'],
];
const CJK = '\\u3400-\\u9fff';
/**
 * 只整理标点、空白、分段和几个明显错字；不改词、不加词。返回整理后的文本（和原话一样就原样返回）。
 */
export function tidyText(raw: string): string {
  let s = raw.replace(/\r\n?/g, '\n').replace(/[ \t　]+/g, ' ').trim();
  if (!s) return s;
  const map: Record<string, string> = { ',': '，', '.': '。', '?': '？', '!': '！', ':': '：', ';': '；' };
  // 中文之间的半角标点换成全角
  // 只动空格 / 制表符，不动换行（用户自己分的段要留着）
  s = s.replace(new RegExp(`([${CJK}])[ \\t]*([,.?!:;])(?=[ \\t]*[${CJK}]|[ \\t]*$|\\n)`, 'gm'), (_m, a: string, p: string) => a + map[p]);
  s = s.replace(new RegExp(`([${CJK}，。？！：；])[ \\t]+(?=[${CJK}])`, 'g'), '$1');
  s = s.replace(/[。.]{3,}|…{2,}/g, '……').replace(/([！？])\1+/g, '$1').replace(/，{2,}/g, '，').replace(/。{2,}/g, '。');
  for (const [re, to] of TYPO) s = s.replace(re, to);
  // 分段：保留原有换行，多个空行并成一个
  s = s.split('\n').map((l) => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n');
  if (new RegExp(`[${CJK}]$`).test(s)) s += '。';
  return s;
}

// ---------- 岛的记忆灯 ----------

export interface IslandLamp {
  /** 本地日期 YYYY-MM-DD */
  day: string;
  weather: WeatherId;
}
export const MAX_LAMPS = 7;
export const localDay = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** 留一盏今晚的灯：同一天只更新颜色；最多保留最近 7 盏（按日期） */
export function addLamp(list: readonly IslandLamp[], day: string, weather: WeatherId): IslandLamp[] {
  const rest = list.filter((l) => l.day !== day);
  return [...rest, { day, weather }].sort((a, b) => a.day.localeCompare(b.day)).slice(-MAX_LAMPS);
}

const W_NIGHT: Record<WeatherId, string> = { drizzle: '细雨夜', storm: '暴雨夜', dusk: '晚霞天', night: '星星夜' };
/** 悬停时的一句话：「11 月 29 日 · 细雨夜的一盏灯」。只有日期和天气，没有天数、没有连续 */
export function lampLabel(l: IslandLamp): string {
  const [, m, d] = l.day.split('-').map(Number);
  return `${m} 月 ${d} 日 · ${W_NIGHT[l.weather] ?? '那晚'}的一盏灯`;
}
export function isLampList(v: unknown): v is IslandLamp[] {
  // 每盏灯只能是 { day, weather } 两个字段：不给「连续几天」之类的计数留位置
  return Array.isArray(v) && v.length <= MAX_LAMPS && v.every((l) => l && typeof l === 'object' && Object.keys(l).length === 2 && /^\d{4}-\d{2}-\d{2}$/.test((l as IslandLamp).day) && ['drizzle', 'storm', 'dusk', 'night'].includes((l as IslandLamp).weather));
}
/** 记忆灯的光晕颜色：细雨青蓝、暴雨暖琥珀、晚霞橘粉、深夜星金 */
export const LAMP_COLOR: Record<WeatherId, string> = { drizzle: '#8FC4E6', storm: '#FFB257', dusk: '#FF9F8C', night: '#FFE08A' };

// ---------- 听雨亭轻陪伴 ----------

/** 人工审定的固定文案池（不调模型）。一次只浮一句，缓步轮换 */
export const SIT_LINES: readonly string[] = Object.freeze([
  '雨声挺好听的。',
  '不说话也可以。',
  '今晚不用急着想明白。',
  '我就在这儿。',
  '檐下不会淋湿。',
  '慢慢来，不赶时间。',
  '听，远处的水车还在转。',
  '想坐多久都行。',
  '灯一直亮着呢。',
]);
/** 静坐 18–35 秒后才浮出第一句；之后每句之间也隔这么久 */
export const SIT_DELAY_MIN = 18;
export const SIT_DELAY_MAX = 35;
