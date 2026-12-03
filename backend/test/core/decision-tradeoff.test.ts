/**
 * 分岔剧场「时长 vs 费用」取舍计算（core/decision/tradeoff.ts）：纯函数，只读用户问题原文。
 */
import { describe, expect, it } from 'vitest';
import { analyzeCommuteTradeoff, tradeoffLead, tradeoffNote, type CommuteCalculation } from '../../src/core/decision/tradeoff.js';

const MAIN = '我现在单程通勤 70 分钟。搬到公司附近，每月要多花 800 元，但单程能缩到 20 分钟。我每周去公司 4 天，打算至少住一年。值得搬吗？过来人最容易低估哪些成本？';

function calc(q: string): CommuteCalculation {
  const r = analyzeCommuteTradeoff(q);
  expect(r.status, JSON.stringify(r)).toBe('calculated');
  return r as CommuteCalculation;
}

describe('通勤与费用取舍：计算', () => {
  it('主案例：单程差值乘二，按每周 4 天 × 52 / 12 折算月均，中间值保留精度，展示时四舍五入', () => {
    const r = calc(MAIN);
    expect(r.savedMinutesPerDay).toBe(100);
    expect(r.officeDaysPerMonth).toBeCloseTo((4 * 52) / 12, 10);
    expect(r.savedHoursPerMonth).toBeCloseTo(28.888888, 5);
    expect(r.extraCostPerMonth).toBe(800);
    expect(r.pricePerHour).toBeCloseTo(27.692307, 5);
    expect(r.direction).toBe('payForTime');
    expect(r.display).toEqual({ savedMinutesPerDay: 100, savedHoursPerMonth: '29', extraCostPerMonth: 800, pricePerHour: '28' });
    expect(r.basis.join('\n')).toMatch(/单程 70 分钟.*20 分钟/);
    expect(r.basis.join('\n')).toMatch(/每周到岗 4 天.*52 周/);
    // 只给了每月差价：搬家费、交通费差额都还没算进去
    expect(r.notCounted).toEqual(expect.arrayContaining([expect.stringMatching(/搬家费/), expect.stringMatching(/交通费/)]));
  });

  it('主案例的总结句：以「按你的输入」开头，先给门槛再给条件判断', () => {
    const lead = tradeoffLead(analyzeCommuteTradeoff(MAIN))!;
    expect(lead.startsWith('按你的输入')).toBe(true);
    expect(lead).toContain('每天往返省 100 分钟');
    expect(lead).toContain('每周到岗 4 天、每年 52 周');
    expect(lead).toContain('约 29 小时');
    expect(lead).toContain('约 28 元/小时');
    expect(lead).toMatch(/若你愿意为省下的一小时付.*偏向搬/);
    expect(lead).toMatch(/搬家费.*交通费.*没算/);
    expect(tradeoffNote(analyzeCommuteTradeoff(MAIN))).toMatch(/只按你在问题里写的数字/);
  });

  it('每天往返 100 → 40 分钟、每月到岗 16 天、每月多花 640 元：16 小时、40 元每小时（不写“约”）', () => {
    const r = calc('通勤太累了，每日往返 100 分钟降至 40 分钟，每月到岗 16 天，每月多花 640 元租房，划算吗？');
    expect(r.savedMinutesPerDay).toBe(60);
    expect(r.officeDaysPerMonth).toBe(16);
    expect(r.savedHoursPerMonth).toBe(16);
    expect(r.pricePerHour).toBe(40);
    expect(r.display).toMatchObject({ savedHoursPerMonth: '16', pricePerHour: '40' });
    const lead = tradeoffLead(r)!;
    expect(lead).toContain('每天往返省 60 分钟');
    expect(lead).toContain('按每月到岗 16 天');
    expect(lead).toContain('每月省下 16 小时');
    expect(lead).toContain('折合 40 元/小时');
  });

  it('同时给了每周和每月到岗天数：优先用每月', () => {
    const r = calc('单程 60 分钟，搬过去单程 30 分钟，每周去 4 天（每月到岗 15 天），每月多花 600 元，要搬吗');
    expect(r.officeDaysPerMonth).toBe(15);
    expect(r.savedHoursPerMonth).toBe(15);
    expect(r.pricePerHour).toBe(40);
  });

  it('小时与中文数字：单程一个半小时缩到半小时，每周五天，每月贵一千元', () => {
    const r = calc('现在单程一个半小时，搬家后单程缩到半小时，每周去公司五天，房租每月贵一千元，值吗？');
    expect(r.savedMinutesPerDay).toBe(120);
    expect(r.extraCostPerMonth).toBe(1000);
  });

  it('“缩短 50 分钟”这种直接给差值的说法也能算；单程差值乘二', () => {
    const r = calc('搬到公司旁边单程能缩短 50 分钟，每月多花 800 元，每周到岗 4 天，要不要搬？');
    expect(r.savedMinutesPerDay).toBe(100);
    expect(r.pricePerHour).toBeCloseTo(27.692307, 5);
  });

  it('用户另给了每月交通费差额：计入月差价，不再列为“未计入”', () => {
    const r = calc('单程 70 分钟，搬过去单程 20 分钟，每周去 4 天，房租每月多 1000 元，但每月交通费能省 200 元，值得搬吗');
    expect(r.extraCostPerMonth).toBe(800);
    expect(r.notCounted.join()).not.toMatch(/交通费/);
    expect(r.notCounted.join()).toMatch(/搬家费/);
  });

  it('每年差价折成月均', () => {
    const r = calc('单程 70 分钟，搬过去单程 20 分钟，每周去 4 天，每年要多花 9600 元，值得搬吗');
    expect(r.extraCostPerMonth).toBe(800);
  });
});

describe('通勤与费用取舍：可以直接问用户的缺项（第 4 组）', () => {
  it('缺通勤方向、到岗天数和费用周期：三个问题都引用用户原文里的数字，按影响先后排列', () => {
    const r = analyzeCommuteTradeoff('我每天通勤 1 小时，搬到公司附近能缩到 20 分钟，但要多花 800 元，值得搬吗？');
    expect(r).toEqual({ status: 'needsInput', missing: ['1 小时、20 分钟是单程还是往返？', '每周或每月去公司几天？', '800 元是每月还是每年？'] });
    const lead = tradeoffLead(r)!;
    expect(lead).toBe('还差这些条件才能算清：①1 小时、20 分钟是单程还是往返？②每周或每月去公司几天？③800 元是每月还是每年？补齐后看山会按你的数字重新算每省一小时通勤要花多少钱，再给条件式结论。');
  });

  it('用户在原句里补齐后重新计算：单程 60 → 20 分钟、每周到岗 4 天、每月多花 800 元 ≈ 23 小时 / 35 元每小时', () => {
    const r = calc('我单程通勤 60 分钟，搬到公司附近单程降到 20 分钟，每周到岗 4 天，每月多花 800 元，值得搬吗？');
    expect(r.savedMinutesPerDay).toBe(80);
    expect(r.savedHoursPerMonth).toBeCloseTo((80 * 52 * 4) / 12 / 60, 8);
    expect(r.display).toMatchObject({ savedHoursPerMonth: '23', pricePerHour: '35' });
    expect(tradeoffLead(r)).toContain('每月省下约 23 小时；每月多花 800 元，折合约 35 元/小时');
  });

  it('修改时旧值还残留、和新值冲突：引出“A 还是 B”的澄清，而不是挑一个算', () => {
    const r = analyzeCommuteTradeoff('我单程通勤 60 分钟，搬到公司附近单程降到 20 分钟，每周去公司 4 天，每月多花 800 元。补充：每周去公司 3 天。值得搬吗？');
    expect(r).toEqual({ status: 'needsInput', missing: ['每周去公司 4 天还是 3 天？'] });
    const r2 = analyzeCommuteTradeoff('现在单程 70 分钟，现在单程 60 分钟，搬过去单程 20 分钟，每周到岗 4 天，每月多花 800 元，值吗？');
    expect(r2).toEqual({ status: 'needsInput', missing: ['现在单程通勤是 70 分钟还是 60 分钟？'] });
  });
});

describe('通勤与费用取舍：边界', () => {
  it('缺少到岗频率：返回具体待确认项，不猜', () => {
    const r = analyzeCommuteTradeoff('我现在单程通勤 70 分钟，搬到公司附近每月多花 800 元，单程能缩到 20 分钟，值得搬吗？');
    expect(r.status).toBe('needsInput');
    if (r.status !== 'needsInput') return;
    expect(r.missing).toEqual(['每周或每月去公司几天？']);
    const lead = tradeoffLead(r)!;
    expect(lead.startsWith('还差这些条件才能算清：①每周或每月去公司几天？')).toBe(true);
    expect(lead).not.toMatch(/\d+ 小时|偏向/);
  });

  it('到岗频率说法冲突：列为待确认项', () => {
    const r = analyzeCommuteTradeoff('单程 70 分钟，搬过去单程 20 分钟，每月多花 800 元。每周去公司 4 天，不过下个季度可能每周去公司 2 天，值吗？');
    expect(r.status).toBe('needsInput');
    if (r.status === 'needsInput') expect(r.missing).toEqual(['每周去公司 4 天还是 2 天？']);
  });

  it('不知道是单程还是往返：列为待确认项', () => {
    const r = analyzeCommuteTradeoff('每天通勤 70 分钟，搬过去只要 20 分钟，每月多花 800 元，每周去 4 天，值吗？');
    expect(r.status).toBe('needsInput');
    if (r.status === 'needsInput') expect(r.missing).toEqual(['70 分钟、20 分钟是单程还是往返？']);
  });

  it('缺多项时全部列出', () => {
    const r = analyzeCommuteTradeoff('通勤太远了，想搬到公司附近租房，每月多花 800 元，值吗？');
    expect(r.status).toBe('needsInput');
    if (r.status === 'needsInput') {
      expect(r.missing).toEqual(['现在和搬过去后，单程通勤各要多久？', '每周或每月去公司几天？']);
    }
  });

  it('节约时长为零：不除零，价格为 null，说明差价是纯支出', () => {
    const r = calc('现在单程 40 分钟，搬家后单程也是 40 分钟，每月多花 500 元，每周到岗 5 天，值得搬吗？');
    expect(r.savedMinutesPerDay).toBe(0);
    expect(r.savedHoursPerMonth).toBe(0);
    expect(r.pricePerHour).toBeNull();
    expect(r.direction).toBe('noTimeSaved');
    expect(tradeoffLead(r)).toMatch(/省不下.*纯支出/);
  });

  it('租金更低且耗时更短：明确两项都改善，没有取舍', () => {
    const r = calc('现在单程 60 分钟，搬家后单程缩到 30 分钟，每月房租还能省 300 元，每周去公司 5 天，有什么坑吗？');
    expect(r.direction).toBe('bothBetter');
    expect(r.extraCostPerMonth).toBe(-300);
    expect(r.pricePerHour).toBeNull();
    expect(tradeoffLead(r)).toMatch(/两项都改善/);
  });

  it('更便宜但通勤更长：换算成“每多通勤一小时省多少钱”', () => {
    const r = calc('现在单程 20 分钟，想搬到郊区，搬家后单程 50 分钟，每月房租能省 1040 元，每周去公司 4 天，值吗？');
    expect(r.direction).toBe('sellTime');
    expect(r.savedMinutesPerDay).toBe(-60);
    expect(r.pricePerHour).toBeCloseTo(1040 / ((60 * 52 * 4) / 12 / 60), 6);
    expect(tradeoffLead(r)).toMatch(/每多通勤一小时省(约)? 60 元/);
  });

  it('普通开放问题、不涉及通勤取舍：notApplicable，不产出总结句', () => {
    for (const q of ['第一份工作去大厂还是创业公司？', '通勤时间长的人都是怎么调整心态的？', '每天通勤 70 分钟，怎么利用路上的时间学习？', '租房最容易踩哪些坑？']) {
      expect(analyzeCommuteTradeoff(q).status, q).toBe('notApplicable');
      expect(tradeoffLead(analyzeCommuteTradeoff(q))).toBeNull();
    }
  });

  it('相同输入得到相同结果', () => {
    expect(analyzeCommuteTradeoff(MAIN)).toEqual(analyzeCommuteTradeoff(MAIN));
    expect(tradeoffLead(analyzeCommuteTradeoff(MAIN))).toBe(tradeoffLead(analyzeCommuteTradeoff(MAIN)));
  });
});
