import { describe, expect, it } from 'vitest';
import { parseInline, parseMarkdown } from '../markdown';

describe('parseMarkdown', () => {
  it('标题、段落、列表各成一块，不留 # 和 ** 符号', () => {
    const blocks = parseMarkdown('## 先说结论\n**能省**，但主要省在住和吃。\n\n### 钱怎么花\n- **交通**：最大头\n- 住宿：便宜\n\n1. 先查直达\n2、一个地方住满');
    expect(blocks.map((b) => b.t)).toEqual(['h', 'p', 'h', 'ul', 'ol']);
    expect(blocks[0]).toEqual({ t: 'h', level: 2, c: [{ t: 'text', v: '先说结论' }] });
    expect(blocks[1]).toEqual({ t: 'p', lines: [[{ t: 'b', c: [{ t: 'text', v: '能省' }] }, { t: 'text', v: '，但主要省在住和吃。' }]] });
    expect(blocks[2]).toMatchObject({ t: 'h', level: 3 });
    expect(blocks[3]).toMatchObject({ t: 'ul', items: [[{ t: 'b' }, { t: 'text', v: '：最大头' }], [{ t: 'text', v: '住宿：便宜' }]] });
    expect(blocks[4]).toMatchObject({ t: 'ol', start: 1 });
    expect(JSON.stringify(blocks)).not.toMatch(/[#*]/);
  });

  it('没有空格的标题也认；话题标签不当标题', () => {
    expect(parseMarkdown('###小标题')[0]).toMatchObject({ t: 'h', level: 3 });
    expect(parseMarkdown('#反向旅游#')[0]).toMatchObject({ t: 'p' });
  });

  it('同一段里的换行保留成多行', () => {
    expect(parseMarkdown('第一行\n第二行')).toEqual([{ t: 'p', lines: [[{ t: 'text', v: '第一行' }], [{ t: 'text', v: '第二行' }]] }]);
  });

  it('引用、分隔线、代码块和表格', () => {
    const blocks = parseMarkdown('> 引用一句\n\n---\n\n```\nconst a = 1;\n```\n\n| 项目 | 花费 |\n| --- | --- |\n| 交通 | 800 |');
    expect(blocks.map((b) => b.t)).toEqual(['quote', 'hr', 'code', 'table']);
    expect(blocks[2]).toEqual({ t: 'code', v: 'const a = 1;' });
    expect(blocks[3]).toMatchObject({ t: 'table', head: [[{ v: '项目' }], [{ v: '花费' }]], rows: [[[{ v: '交通' }], [{ v: '800' }]]] });
  });

  it('流式中没闭合的代码块照样显示内容', () => {
    expect(parseMarkdown('```\nlet x')).toEqual([{ t: 'code', v: 'let x' }]);
  });
});

describe('parseInline', () => {
  it('加粗、斜体、行内代码', () => {
    expect(parseInline('a **b** *c* `d`')).toEqual([
      { t: 'text', v: 'a ' },
      { t: 'b', c: [{ t: 'text', v: 'b' }] },
      { t: 'text', v: ' ' },
      { t: 'i', c: [{ t: 'text', v: 'c' }] },
      { t: 'text', v: ' ' },
      { t: 'code', v: 'd' },
    ]);
  });

  it('流式中没闭合的 ** 不露出来', () => {
    expect(parseInline('先看**有没有直达')).toEqual([{ t: 'text', v: '先看有没有直达' }]);
  });

  it('链接只留文字', () => {
    expect(parseInline('见[这篇回答](https://www.zhihu.com/question/1)和![图](x.png)')).toEqual([{ t: 'text', v: '见这篇回答和图' }]);
  });

  it('HTML 只当文字', () => {
    expect(parseInline('<script>alert(1)</script>')).toEqual([{ t: 'text', v: '<script>alert(1)</script>' }]);
  });

  it('乘号这类孤立星号保留', () => {
    expect(parseInline('3 * 4 = 12')).toEqual([{ t: 'text', v: '3 * 4 = 12' }]);
  });
});
