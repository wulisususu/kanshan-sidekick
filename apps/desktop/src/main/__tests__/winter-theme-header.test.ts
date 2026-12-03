/**
 * 初雪主题回归（与 shared/__tests__/winter-theme.test.ts 同一组）：深夜蓝顶栏里的文字按钮对比度。
 * 读样式表源码需要 Node 类型，所以放在主进程测试目录。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// ---------- 初雪顶栏文字按钮对比度（Windows 实测：「收藏 / 最近 / 新问题」几乎看不见） ----------

const cssOf = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const THEME_CSS = cssOf('../../renderer/src/design-system/theme.css');
const TOKENS_CSS = cssOf('../../renderer/src/design-system/tokens.css');
const PANEL_CSS = cssOf('../../renderer/src/panel/panel.css');

/** 取包含某个选择器的规则里某个属性的值（简单解析：规则不跨大括号嵌套）。 */
function declOf(css: string, selector: string, prop: string): string | null {
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = m[1].split(',').map((s) => s.replace(/\/\*[\s\S]*?\*\//g, '').trim());
    if (!selectors.includes(selector)) continue;
    const d = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`).exec(m[2]);
    if (d) return d[1].trim();
  }
  return null;
}

type Rgb = [number, number, number];
const hex = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
/** 解析 #rrggbb / rgba(...)，带透明度时叠在底色上。 */
function colorOn(value: string, base: Rgb): Rgb {
  if (value.startsWith('#')) return hex(value === '#fff' ? '#ffffff' : value);
  const m = /rgba?\(([^)]+)\)/.exec(value);
  if (!m) throw new Error(`无法解析颜色 ${value}`);
  const [r, g, b, a = 1] = m[1].split(',').map((x) => Number(x.trim()));
  return [r, g, b].map((c, i) => Math.round(c * a + base[i] * (1 - a))) as Rgb;
}
const lum = ([r, g, b]: Rgb) => {
  const f = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const contrast = (a: Rgb, b: Rgb) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

describe('初雪主题：深夜蓝顶栏里的文字按钮清晰可读', () => {
  const night = hex(/--theme-night:\s*(#[0-9a-f]{6})/i.exec(TOKENS_CSS)![1]);
  const W = ":root[data-theme='winter'] .page__header";

  it('常态、悬停、键盘聚焦、按下都是浅色字，对比度 ≥ 4.5:1（WCAG AA）', () => {
    const normal = declOf(THEME_CSS, `${W} .btn--text`, 'color');
    expect(normal).toBe('rgba(255, 255, 255, 0.88)');
    expect(contrast(colorOn(normal!, night), night)).toBeGreaterThan(4.5);
    for (const state of [':hover', ':focus-visible', ':active']) {
      const bg = colorOn(declOf(THEME_CSS, `${W} .btn--text${state}`, 'background')!, night);
      const fg = colorOn(declOf(THEME_CSS, `${W} .btn--text${state}`, 'color')!, bg);
      expect(fg).toEqual([255, 255, 255]);
      expect(contrast(fg, bg)).toBeGreaterThan(4.5);
    }
  });

  it('禁用态透明底、半透明白字（看得出不可点，但不消失）；链接按钮用浅冰蓝', () => {
    expect(declOf(THEME_CSS, `${W} .btn--text:disabled`, 'background')).toBe('transparent');
    const disabled = colorOn(declOf(THEME_CSS, `${W} .btn--text:disabled`, 'color')!, night);
    expect(contrast(disabled, night)).toBeGreaterThan(2.5);
    expect(contrast(colorOn(declOf(THEME_CSS, `${W} .btn--link`, 'color')!, night), night)).toBeGreaterThan(4.5);
  });

  it('默认主题 / 小岛：顶栏文字按钮跟着顶栏变量走（白顶栏墨色字、纸色顶栏深色字），不会出现白字压白底', () => {
    expect(declOf(PANEL_CSS, '.page__header .btn--text', 'color')).toBe('var(--header-ink-2)');
    expect(declOf(PANEL_CSS, '.page__header .btn--text:hover', 'color')).toBe('var(--header-ink)');
    expect(declOf(PANEL_CSS, '.page__header .btn--text:disabled', 'background')).toBe('transparent');
  });
});
