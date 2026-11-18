import {describe, expect, it} from 'vitest';
import contentJson from './content.json';

type AnyLine = {id: string; kind: string; sources?: string[]};
type AnyScene = {
  chapter: string;
  name: string;
  image: string;
  petPlacement?: Record<string, unknown>;
  lines: AnyLine[];
  followups: {q: string; a: AnyLine}[];
  choices: {label: string; to: string; transition: string}[];
};
type AnyChapter = {
  id: string;
  city: string;
  title: string;
  start: string;
  next?: string;
  postcard?: {image: string; msg: string};
};

const content = contentJson as unknown as {
  chapters: AnyChapter[];
  kinds: Record<string, {label: string; tone: string}>;
  sources: Record<string, unknown>;
  scenes: Record<string, AnyScene>;
};

describe('content.json 结构不变式', () => {
  it('包含红山、秦淮与西湖三章', () => {
    expect(content.chapters.map((c) => c.id)).toEqual(['NJ-HS', 'NJ-QH', 'HZ-XH']);
  });

  it('每章 start 指向真实场景', () => {
    for (const ch of content.chapters) {
      expect(content.scenes[ch.start], `章节 ${ch.id} 的 start=${ch.start}`).toBeDefined();
    }
  });

  it('每章 next 指向真实章节', () => {
    const ids = new Set(content.chapters.map((c) => c.id));
    for (const ch of content.chapters) {
      if (ch.next) expect(ids.has(ch.next), `章节 ${ch.id} 的 next=${ch.next}`).toBe(true);
    }
  });

  it('每个 choice.to 指向真实场景', () => {
    for (const [id, scene] of Object.entries(content.scenes)) {
      for (const c of scene.choices) {
        expect(content.scenes[c.to], `场景 ${id} -> ${c.to}`).toBeDefined();
      }
    }
  });

  it('每条台词的 kind 与 sources 都能解析', () => {
    for (const [id, scene] of Object.entries(content.scenes)) {
      const lines = [...scene.lines, ...scene.followups.map((f) => f.a)];
      for (const line of lines) {
        expect(content.kinds[line.kind], `${id}/${line.id} 的 kind=${line.kind}`).toBeDefined();
        for (const s of line.sources ?? []) {
          expect(content.sources[s], `${id}/${line.id} 的 source=${s}`).toBeDefined();
        }
      }
    }
  });

  it('每章从 start 出发都能走到无出口场景（不存在死路）', () => {
    for (const ch of content.chapters) {
      const seen = new Set<string>();
      const queue = [ch.start];
      let reachedTerminal = false;
      while (queue.length) {
        const id = queue.shift()!;
        if (seen.has(id)) continue;
        seen.add(id);
        const scene = content.scenes[id];
        if (!scene.choices.length) reachedTerminal = true;
        else queue.push(...scene.choices.map((c) => c.to));
      }
      expect(reachedTerminal, `章节 ${ch.id} 应能走到结尾场景`).toBe(true);
    }
  });

  it('petPlacement 只使用已支持的字段，值为合法 CSS 长度/数值', () => {
    const allowed = new Set(['bottom', 'inset', 'width', 'shadowBottom', 'shadowWidth', 'shadowHeight', 'shadowOpacity']);
    // 拼错字段名会静默失效（CSS 变量没人读），所以这里必须卡死白名单
    for (const [id, scene] of Object.entries(content.scenes)) {
      if (!scene.petPlacement) continue;
      for (const [key, value] of Object.entries(scene.petPlacement)) {
        expect(allowed.has(key), `场景 ${id} 的 petPlacement.${key} 不是支持的字段`).toBe(true);
        expect(typeof value, `场景 ${id} 的 petPlacement.${key} 应为字符串`).toBe('string');
        expect(String(value), `场景 ${id} 的 petPlacement.${key}=${value}`).toMatch(/^-?\d+(\.\d+)?(%|px|cqw|cqh|em|rem|vw|vh)?$/);
      }
    }
  });
});

describe('杭州西湖章节（F4）', () => {
  const HZ = 'HZ-XH';
  const hzChapter = () => content.chapters.find((c) => c.id === HZ);
  const hzScenes = () => Object.entries(content.scenes).filter(([, s]) => s.chapter === HZ);

  it('包含 HZ-XH 章节，城市为杭州', () => {
    const ch = hzChapter();
    expect(ch, '应存在 HZ-XH 章节').toBeDefined();
    expect(ch!.city).toBe('杭州');
    expect(content.scenes[ch!.start], `start=${ch!.start} 应指向真实场景`).toBeDefined();
  });

  it('杭州场景不少于 4 个', () => {
    expect(hzScenes().length).toBeGreaterThanOrEqual(4);
  });

  it('杭州每个 choice.to 指向真实场景，且都在本章内', () => {
    for (const [id, scene] of hzScenes()) {
      for (const c of scene.choices) {
        const target = content.scenes[c.to];
        expect(target, `场景 ${id} -> ${c.to}`).toBeDefined();
        expect(target.chapter, `${id} -> ${c.to} 不应跨章`).toBe(HZ);
      }
    }
  });

  it('杭州有一处 A/B 分支（至少一个场景给出两个去向）', () => {
    expect(hzScenes().some(([, s]) => s.choices.length >= 2)).toBe(true);
  });

  it('从杭州 start 出发可达结尾场景（遍历无死路）', () => {
    const ch = hzChapter()!;
    const seen = new Set<string>();
    const queue = [ch.start];
    let reachedTerminal = false;
    while (queue.length) {
      const id = queue.shift()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const scene = content.scenes[id];
      if (!scene.choices.length) reachedTerminal = true;
      else queue.push(...scene.choices.map((c) => c.to));
    }
    expect(reachedTerminal, '杭州章应能走到结尾场景').toBe(true);
    // 每个杭州场景都应可达，不留孤儿
    for (const [id] of hzScenes()) {
      expect(seen.has(id), `场景 ${id} 从 start 不可达`).toBe(true);
    }
  });

  it('杭州每条台词的 kind 与 sources 都能解析', () => {
    for (const [id, scene] of hzScenes()) {
      const lines = [...scene.lines, ...scene.followups.map((f) => f.a)];
      for (const line of lines) {
        expect(content.kinds[line.kind], `${id}/${line.id} 的 kind=${line.kind}`).toBeDefined();
        for (const s of line.sources ?? []) {
          expect(content.sources[s], `${id}/${line.id} 的 source=${s}`).toBeDefined();
        }
      }
    }
  });

  it('事实性台词必须带来源，串场与资料不足的除外', () => {
    const needSource = new Set(['official', 'media', 'guide', 'poem']);
    for (const [id, scene] of hzScenes()) {
      const lines = [...scene.lines, ...scene.followups.map((f) => f.a)];
      for (const line of lines) {
        if (!needSource.has(line.kind)) continue;
        expect(line.sources?.length, `${id}/${line.id} 是 ${line.kind}，必须带来源`).toBeGreaterThan(0);
      }
    }
  });

  it('明信片图与过场 id 均已登记', () => {
    const ch = hzChapter()!;
    expect(ch.postcard?.image).toMatch(/^hz-.*\.jpg$/);
    for (const [id, scene] of hzScenes()) {
      expect(scene.image, `${id} 应有背景图字段`).toMatch(/^hz-.*\.jpg$/);
      for (const c of scene.choices) {
        expect(c.transition, `${id} -> ${c.to} 应登记过场 id`).toMatch(/^T-HZ-/);
      }
    }
  });
});
