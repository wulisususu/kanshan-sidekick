import {describe, expect, it} from 'vitest';
import contentJson from './content.json';

type AnyLine = {id: string; kind: string; sources?: string[]};
type AnyScene = {
  name: string;
  image: string;
  petPlacement?: Record<string, unknown>;
  lines: AnyLine[];
  followups: {q: string; a: AnyLine}[];
  choices: {label: string; to: string; transition: string}[];
};
type AnyChapter = {id: string; city: string; title: string; start: string; next?: string};

const content = contentJson as unknown as {
  chapters: AnyChapter[];
  kinds: Record<string, {label: string; tone: string}>;
  sources: Record<string, unknown>;
  scenes: Record<string, AnyScene>;
};

describe('content.json 结构不变式', () => {
  it('包含红山与秦淮两章', () => {
    expect(content.chapters.map((c) => c.id)).toEqual(['NJ-HS', 'NJ-QH']);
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
