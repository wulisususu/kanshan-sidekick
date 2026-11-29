/**
 * 心事剧场分寸红线（V5.0 第三章「安全与隐私必测项」）：逻辑在 apps/xieyao-stage/src/heart，桌面端与网页原型共用。
 */
import { describe, expect, it } from 'vitest';
import {
  HOTLINES, ISLAND_GREETING, MAX_LAMPS, MOODS, SIT_LINES, addLamp, canGreet, clearSkyAt, detectCrisis, easeWeather, extractFollowup, isLampList, isLateNight,
  lampLabel, laterText, nextTarget, noFollowupLine, openingLine, searchQuery, storyText, tidyText, votesLine, weatherFor, withIslandGreeting,
} from '../../../../xieyao-stage/src/heart/logic';
import { sampleStories } from '../../../../xieyao-stage/src/heart/samples';

const at = (h: number, m = 0) => new Date(2026, 10, 29, h, m);

describe('危机安全护栏', () => {
  it('高危表达本地命中（含空格 / 英文）', () => {
    for (const t of ['真的不想活了', '我想死', '活着没意思', '想 自 杀', '准备好了遗书', '想割腕', 'I want to kill myself', '想结束自己的生命', '想从楼上跳楼']) {
      expect(detectCrisis(t), t).toBe(true);
    }
  });
  it('日常疲惫 / 玩笑用语不误拦', () => {
    for (const t of ['累死了但还好', '加班好烦', '考研又没过', '今天有点难过', '', null, '笑死我了']) expect(detectCrisis(t as string), String(t)).toBe(false);
  });
  it('三条人工核实热线写死在代码里、不可改', () => {
    expect(HOTLINES.map((l) => l.tel)).toEqual(['12356', '400-161-9995', '010-82951332']);
    expect(HOTLINES.map((l) => l.name)).toEqual(['全国统一心理援助热线', '希望 24 热线', '北京心理危机研究与干预中心']);
    expect(Object.isFrozen(HOTLINES)).toBe(true);
    expect(() => { (HOTLINES[0] as { tel: string }).tel = '000'; }).toThrow();
  });
});

describe('天色跟真实本地时间走', () => {
  it('深夜 23:00 谢幕放晴是星空，不是晚霞', () => {
    expect(clearSkyAt(at(23))).toBe('night');
    expect(clearSkyAt(at(20))).toBe('night');
    expect(clearSkyAt(at(5, 59))).toBe('night');
    expect(clearSkyAt(at(6))).toBe('dusk');
    expect(clearSkyAt(at(18, 30))).toBe('dusk');
    expect(clearSkyAt(at(19, 59))).toBe('dusk');
  });
  it('天气态度：应景 / 反着来 / 看山替我定；平静放晴也按时间', () => {
    expect(weatherFor('tired', 'fit', at(21))).toBe('drizzle');
    expect(weatherFor('annoyed', 'auto', at(21))).toBe('storm');
    expect(weatherFor('calm', 'fit', at(23))).toBe('night');
    expect(weatherFor('calm', 'fit', at(17))).toBe('dusk');
    expect(weatherFor('down', 'flip', at(21))).toBe('storm');
    expect(weatherFor('annoyed', 'flip', at(17))).toBe('drizzle');
    expect(weatherFor('annoyed', 'flip', at(23))).toBe('night');
  });
  it('选「我更像 TA」只把暴雨缓成细雨，不强行放晴', () => {
    expect(easeWeather('storm')).toBe('drizzle');
    expect(easeWeather('drizzle')).toBe('drizzle');
  });
  it('深夜分寸是 01:00–04:59', () => {
    expect(isLateNight(at(0, 59))).toBe(false);
    expect(isLateNight(at(1))).toBe(true);
    expect(isLateNight(at(4, 59))).toBe(true);
    expect(isLateNight(at(5))).toBe(false);
    expect(openingLine('tired', 2, at(2))).toContain('夜深了');
  });
});

describe('诚实的「后来呢」', () => {
  it('回答里写过的后续才算，原话原样', () => {
    const r = extractFollowup('那年我在出租屋里熬了一整个冬天，每天都觉得撑不下去。更新：现在搬到了有阳光的房子，养了一只猫。');
    expect(r.followup).toBe('更新：现在搬到了有阳光的房子，养了一只猫。');
    expect(r.story).toBe('那年我在出租屋里熬了一整个冬天，每天都觉得撑不下去。');
  });
  it('没有后续就是 null，说明里不编结局', () => {
    expect(extractFollowup('我只是想说，那天晚上我一个人在江边坐到了天亮，什么都没想。').followup).toBeNull();
    const line = noFollowupLine({ voteUpCount: 3412, createTime: null, editTime: null });
    expect(line).toContain('TA 后来没再更新');
    expect(line).toContain('3,412 个人按过赞同');
    for (const fake of ['后来过得很好', '走出来了', '一切都好', '幸福', '治愈']) expect(line).not.toContain(fake);
    expect(noFollowupLine({ voteUpCount: null, createTime: null, editTime: null })).toContain('不替 TA 编一个结局');
    expect(noFollowupLine({ voteUpCount: 5, createTime: '2020-01-01T00:00:00Z', editTime: '2023-01-01T00:00:00Z' })).toContain('改过这条回答，但没写之后的事');
  });
  it('第 2 幕卡片只放当时的经历，后续留到第 3 幕「后来呢」，两幕不重复', () => {
    const real = { excerpt: '那年我在出租屋里熬了一整个冬天，每天都觉得撑不下去。更新：现在搬到了有阳光的房子，养了一只猫。', followup: '更新：现在搬到了有阳光的房子，养了一只猫。' };
    expect(storyText(real)).toBe('那年我在出租屋里熬了一整个冬天，每天都觉得撑不下去。');
    expect(storyText(real)).not.toContain('更新');
    expect(laterText(real)).toBe('更新：现在搬到了有阳光的房子，养了一只猫。');
    // 示意剧本：经历和后续本来就分开放
    const sample = sampleStories('tired')[0]!;
    expect(storyText(sample)).toBe(sample.excerpt);
    expect(laterText(sample)).toBe(sample.followup);
    // 没有后续：第 3 幕拿到 null，界面走「TA 后来没再更新」
    expect(laterText({ excerpt: '我只是想说，那天晚上我一个人在江边坐到了天亮，什么都没想。', followup: null })).toBeNull();
  });
  it('赞同数读作「N 人在这条回答下按过赞同」，不说「和你一样」', () => {
    expect(votesLine(3412)).toBe('3,412 人在这条回答下按过赞同');
    expect(votesLine(0)).toBeNull();
    expect(votesLine(null)).toBeNull();
  });
});

describe('补充句与帮我理一理', () => {
  it('补充句只拼进这一次检索的问题，截短到 60 字', () => {
    expect(searchQuery('down', ' 考研\n又没过 ')).toContain('（考研 又没过）');
    expect(searchQuery('down', 'x'.repeat(200)).length).toBeLessThan(120);
  });
  it('只整理标点、分段和明显错字，不加词', () => {
    expect(tidyText('今天也算熬过来了,明天再说吧.因该会好一点')).toBe('今天也算熬过来了，明天再说吧。应该会好一点。');
    expect(tidyText('好累！！！真的。。。')).toBe('好累！真的……');
    const raw = '我想留一句话\n\n\n给明天的自己';
    expect(tidyText(raw)).toBe('我想留一句话\n\n给明天的自己。');
  });
});

describe('岛的记忆灯', () => {
  it('同一天只更新颜色，最多 7 盏（保留最近的）', () => {
    let list = addLamp([], '2026-11-29', 'drizzle');
    list = addLamp(list, '2026-11-29', 'night');
    expect(list).toEqual([{ day: '2026-11-29', weather: 'night' }]);
    for (let d = 1; d <= 10; d++) list = addLamp(list, `2026-12-${String(d).padStart(2, '0')}`, 'dusk');
    expect(list).toHaveLength(MAX_LAMPS);
    expect(list[0].day).toBe('2026-12-04');
    expect(list[6].day).toBe('2026-12-10');
    expect(isLampList(list)).toBe(true);
  });
  it('悬停只有日期和天气，没有连续 / 天数 / 打卡字样', () => {
    const label = lampLabel({ day: '2026-11-29', weather: 'drizzle' });
    expect(label).toBe('11 月 29 日 · 细雨夜的一盏灯');
    for (const w of ['drizzle', 'storm', 'dusk', 'night'] as const) {
      expect(lampLabel({ day: '2026-11-29', weather: w })).not.toMatch(/连续|签到|打卡|第\s*\d+\s*天|天数|排行/);
    }
  });
});

describe('示意剧本与听雨亭文案', () => {
  it('6 种心情都有 2–3 扇标［示意］的窗，没有原文链接；有后续与无后续两种都有', () => {
    let withF = 0, without = 0;
    for (const m of MOODS) {
      const list = sampleStories(m.id);
      expect(list.length).toBeGreaterThanOrEqual(2);
      expect(list.length).toBeLessThanOrEqual(3);
      for (const s of list) {
        expect(s.sample).toBe(true);
        expect(s.url).toBe('');
        expect(s.questionUrl).toMatch(/^https:\/\/www\.zhihu\.com\/search\?/);
        expect(s.voteUpCount).toBeGreaterThan(0);
        expect(detectCrisis(s.excerpt)).toBe(false);
        if (s.followup) withF++; else without++;
      }
    }
    expect(withF).toBeGreaterThan(3);
    expect(without).toBeGreaterThan(3);
  });
  it('听雨亭固定文案池 8–10 句，不说教', () => {
    expect(SIT_LINES.length).toBeGreaterThanOrEqual(8);
    expect(SIT_LINES.length).toBeLessThanOrEqual(10);
    for (const l of SIT_LINES) expect(l).not.toMatch(/你应该|你要|必须|症/);
  });
});

describe('写给下一个同路人', () => {
  it('「谢邀，人在岛上」只在平静 / 想透口气时可选，默认不加，难过局绝不出现', () => {
    expect(MOODS.filter((m) => canGreet(m.id)).map((m) => m.id)).toEqual(['calm', 'breathe']);
    expect(withIslandGreeting('今晚的风很好', 'calm', true)).toBe(`${ISLAND_GREETING}\n\n今晚的风很好`);
    expect(withIslandGreeting('今晚的风很好', 'calm', false)).toBe('今晚的风很好');
    for (const m of ['tired', 'annoyed', 'down', 'torn'] as const) expect(withIslandGreeting('我也是这样过来的', m, true)).toBe('我也是这样过来的');
    expect(withIslandGreeting('   ', 'breathe', true)).toBe('   ');
  });
  it('真实回答有问题页时，如实告诉用户将打开哪个知乎问题', () => {
    const t = nextTarget({ sample: false, questionUrl: 'https://www.zhihu.com/question/104', url: 'https://www.zhihu.com/question/104/answer/4', questionTitle: '特别累的时候怎么办？' });
    expect(t.url).toBe('https://www.zhihu.com/question/104');
    expect(t.line).toContain('将打开知乎原问题：《特别累的时候怎么办？》');
    const s = nextTarget(sampleStories('calm')[0]!);
    expect(s.line).not.toContain('原问题：《');
    expect(s.url).toContain('zhihu.com/search');
    expect(nextTarget(null).url).toBe('');
  });
});
