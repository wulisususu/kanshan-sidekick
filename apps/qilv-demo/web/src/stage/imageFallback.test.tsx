import {describe, expect, it} from 'vitest';
import {fireEvent, render, screen} from '@testing-library/react';
import {App} from '../App';
import {SafeImg} from './SafeImg';

/**
 * F7：舞台上除主背景 / 明信片之外的每一张 <img> 也要有缺图兜底。
 * 基线截图里 A/B 选择卡、章节卡、开场角色在缺图时都露出了浏览器碎图图标。
 */

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

const openCity = async (cityId: string) => {
  render(<App />);
  fireEvent.click(document.querySelector(`[data-city="${cityId}"]`)!);
  await tick(900);
};

/** 跳过台词直到出现选择卡 */
const skipToChoices = async () => {
  const deadline = Date.now() + 15000;
  while (!document.querySelector('.go') && Date.now() < deadline) {
    const skip = [...document.querySelectorAll('.bubble .link')].find((b) => /跳过这句|继续/.test(b.textContent ?? '')) as
      | HTMLElement
      | undefined;
    skip?.click();
    await tick(120);
  }
};

describe('SafeImg', () => {
  it('加载成功前后都渲染 <img>', () => {
    render(<SafeImg src="/bg/x.jpg" alt="" fallback={<span data-testid="fb" />} />);
    expect(document.querySelector('img')).toBeTruthy();
    expect(screen.queryByTestId('fb')).toBeNull();
  });

  it('加载失败后移除 <img>，换成兜底内容', () => {
    render(<SafeImg src="/bg/x.jpg" alt="" fallback={<span data-testid="fb" />} />);
    fireEvent.error(document.querySelector('img')!);
    expect(document.querySelector('img'), '不应残留碎图').toBeNull();
    expect(screen.getByTestId('fb')).toBeTruthy();
  });

  it('没给兜底时失败后什么都不渲染', () => {
    const {container} = render(<SafeImg src="/bg/x.jpg" alt="" />);
    fireEvent.error(container.querySelector('img')!);
    expect(container.innerHTML).toBe('');
  });

  it('换了 src 会重新尝试加载，不把上一张的失败带过来', () => {
    const {rerender} = render(<SafeImg src="/bg/a.jpg" alt="" fallback={<span data-testid="fb" />} />);
    fireEvent.error(document.querySelector('img')!);
    rerender(<SafeImg src="/bg/b.jpg" alt="" fallback={<span data-testid="fb" />} />);
    expect(document.querySelector('img')?.getAttribute('src')).toBe('/bg/b.jpg');
  });
});

describe('舞台缩略图与角色的缺图兜底', () => {
  it('章节卡缩略图缺失 → 不留碎图，章节文字仍可见', async () => {
    await openCity('hangzhou');
    const card = [...document.querySelectorAll('.chapter-card')].find((b) => b.textContent?.includes('西湖'))!;
    fireEvent.error(card.querySelector('img')!);
    expect(card.querySelector('img'), '不应残留碎图').toBeNull();
    expect(card.querySelector('[data-testid="thumb-fallback"]')).toBeTruthy();
    expect(card.textContent).toContain('西湖');
  });

  it('开场角色 GIF 缺失 → 换成中性占位角色，不露 alt 文字', async () => {
    await openCity('hangzhou');
    const intro = document.querySelector('.intro')!;
    const pet = intro.querySelector('img.intro-pet');
    expect(pet, '应先尝试加载开场角色').toBeTruthy();
    fireEvent.error(pet!);
    expect(intro.querySelector('img.intro-pet'), '不应残留碎图').toBeNull();
    expect(intro.querySelector('[data-testid="pet-placeholder"]')).toBeTruthy();
  });

  it('A/B 选择卡缩略图缺失 → 不留碎图，选项文字仍可点', async () => {
    await openCity('hangzhou');
    fireEvent.click([...document.querySelectorAll('.chapter-card')].find((b) => b.textContent?.includes('西湖'))!);
    await skipToChoices();
    const gos = [...document.querySelectorAll('.go')];
    expect(gos.length, '断桥应有 A/B 两个去向').toBe(2);
    for (const g of gos) fireEvent.error(g.querySelector('img')!);
    for (const g of gos) {
      expect(g.querySelector('img'), '不应残留碎图').toBeNull();
      expect(g.querySelector('[data-testid="thumb-fallback"]')).toBeTruthy();
      expect(g.textContent).toMatch(/苏堤|湖心/);
    }
  }, 30000);
});
