/**
 * 分岔剧场「时长 vs 费用」取舍计算（首期：通勤缩短、租房变贵）。
 *
 * 只读本次用户问题原文（ctx.input.question），不读检索角度、知乎摘录或模型输出：
 * 知乎回答里出现的金额和时长是别人的经历，不能当成用户的数据。纯函数、无模型调用，相同输入得到相同结果。
 *
 * 结果三种：
 *   - calculated：通勤时间（现在 / 之后或差值、单程或往返）、到岗频率、每月差价都清楚，给出时间价格；
 *   - needsInput：问的是这类取舍，但缺关键信息或说法冲突，列出具体要补的项；
 *   - notApplicable：普通开放问题（不涉及通勤与费用取舍），按原样走证据报告。
 *
 * 换算：单程差值 × 2 = 每天往返；月均到岗天数优先用用户写明的“每月 N 天”，否则“每周 N 天 × 52 ÷ 12”。
 * 中间值保留全部精度，只在展示时四舍五入。用户没写的（预算、当地租金、搬家费、交通费差额、通勤是否稳定）一律当未知。
 */

export type TradeoffDirection =
  /** 多花钱、省时间：每省一小时要付多少钱。 */
  | 'payForTime'
  /** 省钱、多花时间：每多通勤一小时省多少钱。 */
  | 'sellTime'
  | 'bothBetter'
  | 'bothWorse'
  /** 时间没变化：不算每小时价格（避免除零）。 */
  | 'noTimeSaved'
  /** 钱没变化、时间有变化。 */
  | 'noCostChange';

export interface CommuteCalculation {
  status: 'calculated';
  /** 每天往返节约的分钟数（负数 = 每天多花在路上）。 */
  savedMinutesPerDay: number;
  /** 月均到岗天数。 */
  officeDaysPerMonth: number;
  /** 每月节约的小时数（负数 = 多花）。 */
  savedHoursPerMonth: number;
  /** 每月多付的钱（负数 = 每月省下）。 */
  extraCostPerMonth: number;
  /** |每月差价| ÷ |每月节约小时|；时间没变化或两项同向时为 null。 */
  pricePerHour: number | null;
  direction: TradeoffDirection;
  /** 频率说法（“每周到岗 4 天、每年 52 周” / “每月到岗 16 天”）。 */
  frequencyText: string;
  /** 通勤更短那一边的叫法：问题在问搬家时是“搬”。 */
  shorterOption: string;
  /** 换算依据（给人看的句子）。 */
  basis: string[];
  /** 没算进去的成本（用户没给数字的部分）。 */
  notCounted: string[];
  /** 展示值（四舍五入后）。 */
  display: { savedMinutesPerDay: number; savedHoursPerMonth: string; extraCostPerMonth: number; pricePerHour: string | null };
}

/** missing：按影响先后排列、可以直接问用户的问题（引用用户原文里的数字），冲突时问“A 还是 B”。 */
export type TradeoffResult = CommuteCalculation | { status: 'needsInput'; missing: string[] } | { status: 'notApplicable' };

// ---------- 数字 ----------

const CN_NUM = '零一二两三四五六七八九十百千万';
const NUM = `(\\d+(?:\\.\\d+)?|[${CN_NUM}]+)`;
const CN_DIGIT: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_UNIT: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

function cnToNumber(s: string): number {
  let total = 0;
  let section = 0;
  let num = 0;
  for (const ch of s) {
    if (ch in CN_DIGIT) num = CN_DIGIT[ch]!;
    else if (ch in CN_UNIT) {
      section += (num || 1) * CN_UNIT[ch]!;
      num = 0;
    } else if (ch === '万') {
      total += (section + num) * 10_000;
      section = 0;
      num = 0;
    }
  }
  return total + section + num;
}

const toNumber = (s: string) => (/^\d/.test(s) ? Number(s) : cnToNumber(s));

// ---------- 文本定位 ----------

const CLAUSE_BREAK = /[，,。；;！？!?\n（）()]/;

interface Located {
  index: number;
  end: number;
  /** 本分句里数字前面的文字。 */
  prefix: string;
  /** 本分句里数字后面的文字（最多 8 字）。 */
  suffix: string;
}

function locate(q: string, index: number, end: number): Located {
  let start = index;
  while (start > 0 && !CLAUSE_BREAK.test(q[start - 1]!)) start--;
  let stop = end;
  while (stop < q.length && !CLAUSE_BREAK.test(q[stop]!)) stop++;
  return { index, end, prefix: q.slice(start, index), suffix: q.slice(end, Math.min(stop, end + 8)) };
}

/** 去掉数字前面无关紧要的虚词（“能”“只要”“大概”…），方便看紧挨着的动词。 */
const stripFiller = (s: string) => s.replace(/[\s约大概差不多只仅就能可以了要需用左右都也还会将得]+$/u, '');

/** 在文本里找最后一次出现的关键词，返回位置（没有返回 -1）。 */
function lastIndexOf(text: string, re: RegExp): number {
  const g = new RegExp(re.source, 'gu');
  let last = -1;
  for (const m of text.matchAll(g)) last = m.index!;
  return last;
}

const MOVE = /搬过去|搬家后|搬家以后|搬了以后|搬完|搬到|搬后|新家|新房|新住处/;
const NOW = /现在|目前|当前|原来|如今/;

// ---------- 通勤时间 ----------

type Trip = 'oneWay' | 'roundTrip';
type Role = 'before' | 'after' | 'delta';

interface Duration extends Located {
  minutes: number;
  role: Role;
  /** delta 的方向：+1 = 省下，-1 = 多花。 */
  sign: 1 | -1;
  trip: Trip | null;
  /** 用户原文里的写法（“1 小时”“70 分钟”），追问时原样引用。 */
  text: string;
}

const DURATION_RE = new RegExp(
  [
    `${NUM}\\s*个?\\s*(半)?\\s*(?:小时|钟头)(?:\\s*零?\\s*${NUM}\\s*分(?:钟)?)?`,
    `${NUM}\\s*(?:分钟|min(?:s|utes)?\\b)`,
    `半\\s*个?\\s*(?:小时|钟头)`,
  ].join('|'),
  'gu',
);

const ONE_WAY = /单程|单趟|单向|一趟/;
const ROUND_TRIP = /往返|来回|一来一回|双程|(?:每天|每日|一天)(?:通勤)?(?:总共|一共|合计|加起来)/;
const AFTER_END = /(?:缩短到|缩短至|缩到|缩至|降低到|降到|降至|减少到|减到|减至|变成|变为|改成|到|至|成)$/u;
const LESS_END = /(?:省下|省掉|省出|节省|节约|省|少|缩短|减少)$/u;
const MORE_END = /(?:多出|多|增加|延长|变长)$/u;

function tripOf(text: string): Trip | null {
  const one = lastIndexOf(text, ONE_WAY);
  const round = lastIndexOf(text, ROUND_TRIP);
  if (one < 0 && round < 0) return null;
  return one > round ? 'oneWay' : 'roundTrip';
}

function findDurations(q: string): Duration[] {
  const out: Duration[] = [];
  for (const m of q.matchAll(DURATION_RE)) {
    let minutes: number;
    if (m[1] !== undefined) minutes = (toNumber(m[1]) + (m[2] ? 0.5 : 0)) * 60 + (m[3] ? toNumber(m[3]) : 0);
    else if (m[4] !== undefined) minutes = toNumber(m[4]);
    else minutes = 30;
    if (!Number.isFinite(minutes)) continue;
    const loc = locate(q, m.index!, m.index! + m[0].length);
    const tail = stripFiller(loc.prefix);
    let role: Role = 'before';
    let sign: 1 | -1 = 1;
    if (AFTER_END.test(tail)) role = 'after';
    else if (LESS_END.test(tail)) role = 'delta';
    else if (MORE_END.test(tail)) {
      role = 'delta';
      sign = -1;
    } else if (MOVE.test(loc.prefix) && !NOW.test(loc.prefix)) role = 'after';
    out.push({ ...loc, minutes, role, sign, trip: tripOf(loc.prefix) ?? tripOf(loc.suffix.slice(0, 6)), text: m[0].replace(/\s+/g, ' ').trim() });
  }
  // 没写单程 / 往返的时长：沿用前一个时长的说法；第一个也没写时，全文只出现一种说法才用它。
  const global = ONE_WAY.test(q) !== ROUND_TRIP.test(q) ? (ONE_WAY.test(q) ? 'oneWay' : 'roundTrip') : null;
  let prev: Trip | null = null;
  for (const d of out) {
    d.trip ??= prev ?? global;
    prev = d.trip;
  }
  return out;
}

// ---------- 钱 ----------

type Period = 'month' | 'year' | 'day' | 'once';
type MoneyCategory = 'rent' | 'transport' | 'once';

interface Money extends Located {
  amount: number;
  role: Role;
  sign: 1 | -1;
  period: Period | null;
  category: MoneyCategory;
}

const MONEY_RE = new RegExp(`${NUM}\\s*(万|千|k|K)?\\s*多?\\s*(?:元|块钱|块|rmb|RMB)|[¥￥]\\s*(\\d+(?:\\.\\d+)?)`, 'gu');
const MONEY_AFTER_END = /(?:涨到|降到|变成|变为|到|至)$/u;
const MONEY_MORE = /多花|多付|多出|多交|多给|贵了|贵|增加|涨了|涨|多/;
const MONEY_LESS = /省下|省掉|省|节省|节约|便宜了|便宜|少花|少付|少交|少|降了|降|减少/;
const TRANSPORT = /交通|地铁|公交|打车|油费|停车|车费|通勤费|路费/;
const ONE_TIME = /搬家费|押金|中介|一次性|装修|买家具/;

function periodOf(text: string): Period | null {
  if (ONE_TIME.test(text)) return 'once';
  if (/每月|每个月|一个月|月租|\/月|月均|一月|每月份/.test(text)) return 'month';
  if (/每年|一年|年租|\/年/.test(text)) return 'year';
  if (/每天|每日|一天/.test(text)) return 'day';
  return null;
}

function findMoney(q: string): Money[] {
  const out: Money[] = [];
  for (const m of q.matchAll(MONEY_RE)) {
    const raw = m[1] ?? m[3]!;
    const mult = m[2] === '万' ? 10_000 : m[2] ? 1000 : 1;
    const amount = toNumber(raw) * mult;
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const loc = locate(q, m.index!, m.index! + m[0].length);
    const tail = stripFiller(loc.prefix);
    let role: Role = 'before';
    let sign: 1 | -1 = 1;
    if (MONEY_AFTER_END.test(tail)) role = 'after';
    else {
      const more = lastIndexOf(loc.prefix, MONEY_MORE);
      const less = lastIndexOf(loc.prefix, MONEY_LESS);
      if (more >= 0 || less >= 0) {
        role = 'delta';
        sign = more > less ? 1 : -1;
      } else if (MOVE.test(loc.prefix) && !NOW.test(loc.prefix)) role = 'after';
    }
    const ctx = loc.prefix + loc.suffix;
    const period = periodOf(ctx);
    const category: MoneyCategory = period === 'once' ? 'once' : TRANSPORT.test(loc.prefix) ? 'transport' : 'rent';
    out.push({ ...loc, amount, role, sign, period, category });
  }
  return out;
}

// ---------- 到岗频率 ----------

const OFFICE = /去公司|到岗|坐班|进公司|去单位|到公司|通勤|上班|办公室/;
const NOT_DIGIT = `[^，,。；;！？!?\\d${CN_NUM}]`;
const WEEKLY_RE = new RegExp(`(?:每周|每星期|一周|一星期|每礼拜|一礼拜)(${NOT_DIGIT}{0,8}?)${NUM}\\s*(?:天|次|日)`, 'gu');
const MONTHLY_RE = new RegExp(`(?:每月|每个月|一个月)(${NOT_DIGIT}{0,8}?)${NUM}\\s*(?:天|次|日)`, 'gu');
const EVERY_WORKDAY = /每个工作日|工作日每天|工作日都|天天(?:去公司|坐班|到岗)|每天都(?:去公司|坐班|到岗)/;

type Frequency = { kind: 'week' | 'month'; days: number };

/** 返回频率；说法冲突时返回冲突描述；没写返回 null。 */
function findFrequency(q: string): Frequency | { conflict: string } | null {
  const pick = (re: RegExp, max: number): number[] | null => {
    const all: { days: number; office: boolean }[] = [];
    for (const m of q.matchAll(re)) {
      const days = toNumber(m[2]!);
      all.push({ days, office: OFFICE.test(m[1]!) });
    }
    if (!all.length) return null;
    let values = [...new Set(all.map((x) => x.days))];
    // “每周工作 5 天，其中去公司 3 天”：多种说法时只看明确说去公司 / 到岗的那些
    if (values.length > 1) {
      const office = [...new Set(all.filter((x) => x.office).map((x) => x.days))];
      if (office.length) values = office;
    }
    return values.filter((d) => d >= 1 && d <= max).length === values.length ? values : [NaN];
  };
  const monthly = pick(MONTHLY_RE, 31);
  const weekly = pick(WEEKLY_RE, 7);
  // 用户明确给出每月到岗天数时优先用它
  for (const [values, kind, unit] of [
    [monthly, 'month', '每月'],
    [weekly, 'week', '每周'],
  ] as const) {
    if (!values) continue;
    if (values.some((v) => Number.isNaN(v))) return { conflict: `${unit}实际去公司几天？（问题里的天数超出了${unit === '每周' ? '一周' : '一个月'}）` };
    if (values.length > 1) return { conflict: `${unit}去公司 ${values.map((v) => `${v} 天`).join('还是 ')}？` };
    return { kind, days: values[0]! };
  }
  if (EVERY_WORKDAY.test(q)) return { kind: 'week', days: 5 };
  return null;
}

// ---------- 适用范围 ----------

const COMMUTE = /通勤|单程|往返|来回|上班路上|路上|上班|到公司|去公司/;
const HOUSING = /搬|租|房/;

// ---------- 主函数 ----------

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10));
const near = (a: number, b: number) => Math.abs(a - b) < 0.5;

export function analyzeCommuteTradeoff(question: string): TradeoffResult {
  const q = question.normalize('NFKC');
  if (!COMMUTE.test(q)) return { status: 'notApplicable' };
  const durations = findDurations(q);
  const money = findMoney(q);
  if (!durations.length && !money.length) return { status: 'notApplicable' };
  if (!money.length && !HOUSING.test(q)) return { status: 'notApplicable' };

  const missing: string[] = [];

  // 通勤时间 → 每天往返节约分钟
  const roundTrip = (d: Duration) => (d.trip === 'oneWay' ? d.minutes * 2 : d.minutes);
  const values = (role: Role) => [...new Set(durations.filter((d) => d.role === role).map((d) => roundTrip(d) * (role === 'delta' ? d.sign : 1)))];
  let savedMinutes: number | null = null;
  let timeBasis = '';
  if (!durations.length) missing.push('现在和搬过去后，单程通勤各要多久？');
  else if (durations.some((d) => d.trip === null)) {
    const texts = [...new Set(durations.filter((d) => d.trip === null).map((d) => d.text))];
    missing.push(`${texts.join('、')}是单程还是往返？`);
  }
  else {
    const before = values('before');
    const after = values('after');
    const delta = values('delta');
    const one = durations[0]!.trip === 'oneWay' && durations.every((d) => d.trip === 'oneWay');
    const show = (m: number) => `${fmt(one ? m / 2 : m)} 分钟`;
    const label = one ? '单程' : '每天往返';
    const which = (vals: number[]) => vals.map(show).join('还是 ');
    if (before.length > 1) missing.push(`现在${label}通勤是 ${which(before)}？`);
    else if (after.length > 1) missing.push(`搬过去后${label}通勤是 ${which(after)}？`);
    else if (delta.length > 1) missing.push(`${label}通勤能缩短 ${which(delta)}？`);
    else if (before.length && after.length) {
      savedMinutes = before[0]! - after[0]!;
      if (delta.length && !near(delta[0]!, savedMinutes)) {
        missing.push(`${label}通勤能缩短多少？（前后相差 ${show(savedMinutes)}，和写的缩短 ${show(delta[0]!)}对不上）`);
        savedMinutes = null;
      } else timeBasis = `${label} ${show(before[0]!)}变为 ${show(after[0]!)}`;
    } else if (delta.length) {
      savedMinutes = delta[0]!;
      timeBasis = `${label}${savedMinutes >= 0 ? '缩短' : '增加'} ${show(Math.abs(savedMinutes))}`;
    } else missing.push(before.length ? `搬过去后${label}通勤要多久？` : `现在${label}通勤要多久？`);
    if (savedMinutes !== null && one) timeBasis += '，单程差值乘二';
  }

  // 到岗频率 → 月均到岗天数
  const freq = findFrequency(q);
  let daysPerMonth: number | null = null;
  let freqText = '';
  let freqBasis = '';
  if (!freq) missing.push('每周或每月去公司几天？');
  else if ('conflict' in freq) missing.push(freq.conflict);
  else if (freq.kind === 'month') {
    daysPerMonth = freq.days;
    freqText = `每月到岗 ${freq.days} 天`;
    freqBasis = `按每月到岗 ${freq.days} 天计`;
  } else {
    daysPerMonth = (freq.days * 52) / 12;
    freqText = `每周到岗 ${freq.days} 天、每年 52 周`;
    freqBasis = `每周到岗 ${freq.days} 天 × 52 周 ÷ 12 ≈ 每月 ${fmt(daysPerMonth)} 天`;
  }

  // 钱 → 每月差价
  const perMonth = (m: Money): number | null => {
    if (m.period === 'month') return m.amount;
    if (m.period === 'year') return m.amount / 12;
    if (m.period === 'day') return daysPerMonth === null ? null : m.amount * daysPerMonth;
    return null;
  };
  let extra: number | null = 0;
  const moneyBasis: string[] = [];
  const recurring = money.filter((m) => m.category !== 'once');
  if (!recurring.length) {
    missing.push('每月要多花（或能省下）多少钱？');
    extra = null;
  } else {
    const undated = recurring.find((m) => m.period === null);
    if (undated) {
      missing.push(`${fmt(undated.amount)} 元是每月还是每年？`);
      extra = null;
    } else {
      for (const cat of ['rent', 'transport'] as const) {
        const items = recurring.filter((m) => m.category === cat);
        if (!items.length) continue;
        const name = cat === 'transport' ? '交通费' : '房租等费用';
        const vals = (role: Role) => [...new Set(items.filter((m) => m.role === role).map((m) => perMonth(m)! * (role === 'delta' ? m.sign : 1)))];
        if (items.some((m) => perMonth(m) === null)) {
          extra = null; // 按天计的钱需要到岗天数，上面已列为待确认项
          continue;
        }
        const delta = vals('delta');
        const before = vals('before');
        const after = vals('after');
        let diff: number | null = null;
        if (delta.length === 1) diff = delta[0]!;
        else if (delta.length > 1) missing.push(`每月${name}差 ${delta.map((v) => `${fmt(Math.abs(v))} 元`).join('还是 ')}？`);
        else if (before.length === 1 && after.length === 1) diff = after[0]! - before[0]!;
        else missing.push(`每月${name}现在和搬过去后各要多少？`);
        if (diff === null) extra = null;
        else {
          if (extra !== null) extra += diff;
          moneyBasis.push(`每月${name}${diff >= 0 ? '多' : '省'} ${fmt(Math.abs(diff))} 元`);
        }
      }
    }
  }

  if (missing.length || savedMinutes === null || daysPerMonth === null || extra === null) {
    return { status: 'needsInput', missing: missing.length ? missing : ['现在和搬过去后的通勤时间、每月差价各是多少？'] };
  }

  const savedHours = (savedMinutes * daysPerMonth) / 60;
  let direction: TradeoffDirection;
  if (savedMinutes === 0) direction = 'noTimeSaved';
  else if (extra === 0) direction = 'noCostChange';
  else if (savedMinutes > 0 && extra > 0) direction = 'payForTime';
  else if (savedMinutes < 0 && extra < 0) direction = 'sellTime';
  else if (savedMinutes > 0) direction = 'bothBetter';
  else direction = 'bothWorse';
  const pricePerHour = direction === 'payForTime' || direction === 'sellTime' ? Math.abs(extra) / Math.abs(savedHours) : null;

  const notCounted: string[] = [];
  const once = money.filter((m) => m.category === 'once');
  if (!once.length) notCounted.push('搬家费、押金等一次性开销');
  if (!recurring.some((m) => m.category === 'transport')) notCounted.push('交通费差额');
  const basis = [`${timeBasis}，每天往返${savedMinutes >= 0 ? '省' : '多'} ${fmt(Math.abs(savedMinutes))} 分钟`, freqBasis, ...moneyBasis];
  if (once.length) basis.push(`另有一次性 ${once.map((m) => `${fmt(m.amount)} 元`).join('、')}，没摊进每小时价格`);

  const roundHours = (h: number) => (Math.abs(h) >= 10 ? String(Math.round(h)) : String(Math.round(h * 10) / 10));
  return {
    status: 'calculated',
    frequencyText: freqText,
    shorterOption: /搬|租房/.test(q) ? '搬' : '通勤更短的那边',
    savedMinutesPerDay: savedMinutes,
    officeDaysPerMonth: daysPerMonth,
    savedHoursPerMonth: savedHours,
    extraCostPerMonth: extra,
    pricePerHour,
    direction,
    basis,
    notCounted,
    display: {
      savedMinutesPerDay: Math.round(savedMinutes),
      savedHoursPerMonth: roundHours(savedHours),
      extraCostPerMonth: Math.round(extra),
      pricePerHour: pricePerHour === null ? null : String(Math.round(pricePerHour)),
    },
  };
}

// ---------- 总结句 ----------

const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥'];

/** 数值是否被四舍五入过（是就写“约”）。 */
const approx = (exact: number, shown: string) => `${Math.abs(exact - Number(shown)) > 1e-9 ? '约' : ''} ${shown}`;

/**
 * 看山总结开头的计算句（以“按你的输入”开头）。notApplicable 返回 null。
 * 只陈述按用户数字算出的门槛和“在什么条件下更偏向哪边”，不替用户下结论。
 */
export function tradeoffLead(r: TradeoffResult): string | null {
  if (r.status === 'notApplicable') return null;
  if (r.status === 'needsInput') return `还差这些条件才能算清：${r.missing.map((m, i) => `${CIRCLED[i] ?? `${i + 1}.`}${m}`).join('')}补齐后看山会按你的数字重新算每省一小时通勤要花多少钱，再给条件式结论。`;
  const d = r.display;
  const minutes = Math.abs(d.savedMinutesPerDay);
  const hoursAbs = d.savedHoursPerMonth.replace(/^-/, '');
  const hours = `${approx(Math.abs(r.savedHoursPerMonth), hoursAbs)} 小时`;
  const cost = Math.abs(d.extraCostPerMonth);
  const price = d.pricePerHour === null || r.pricePerHour === null ? '' : `${approx(r.pricePerHour, d.pricePerHour)} 元`;
  const end = (s: string) => (r.notCounted.length ? `${s}；${r.notCounted.join('、')}还没算进去。` : `${s}。`);
  const head = `按你的输入：每天往返${d.savedMinutesPerDay >= 0 ? '省' : '多花'} ${minutes} 分钟，按${r.frequencyText}折算，每月${d.savedMinutesPerDay >= 0 ? '省下' : '多花'}${hours}`;
  switch (r.direction) {
    case 'payForTime':
      return end(`${head}；每月多花 ${cost} 元，折合${price}/小时。若你愿意为省下的一小时付这个价格，且差价在预算内，单看房租和通勤就偏向${r.shorterOption}`);
    case 'sellTime':
      return end(`${head}；每月省 ${cost} 元，折合每多通勤一小时省${price}。若这笔钱抵得上多花在路上的一小时，单看房租和通勤就偏向省钱的那边，否则偏向通勤短的那边`);
    case 'bothBetter':
      return end(`${head}，同时每月还少花 ${cost} 元，时间和钱两项都改善，单看这两项没有取舍`);
    case 'bothWorse':
      return end(`${head}，同时每月还多花 ${cost} 元，时间和钱两项都变差，单看这两项不划算`);
    case 'noTimeSaved':
      return end(`按你的输入：两边每天往返的通勤时间一样，单看时间省不下来，每月多${d.extraCostPerMonth >= 0 ? '花' : '省'} ${cost} 元是纯${d.extraCostPerMonth >= 0 ? '支出' : '节省'}`);
    case 'noCostChange':
      return end(`${head}，每月花费不变，单看这两项${d.savedMinutesPerDay >= 0 ? '偏向通勤短的那边' : '偏向现在'}`);
  }
}

/** 写进报告局限的说明：计算只用了用户自己写的数字。notApplicable 返回 null。 */
export function tradeoffNote(r: TradeoffResult): string | null {
  if (r.status === 'notApplicable') return null;
  if (r.status === 'needsInput') return `问题里还缺 ${r.missing.length} 项算清取舍的关键信息，这次没有替你下结论；知乎回答里的金额和时长是别人的情况，没有拿来顶替。`;
  const counted = r.notCounted.length ? `，没算${r.notCounted.join('、')}` : '';
  return `总结开头的时间价格只按你在问题里写的数字计算（${r.basis.join('；')}）${counted}；预算、当地租金、通勤是否稳定等问题里没写的情况需要你自己代入。`;
}
