import {describe, expect, it} from 'vitest';
import {fireEvent, render, screen} from '@testing-library/react';
import {App} from '../App';
import contentJson from '../content.json';

const content = contentJson as unknown as {
  chapters: {id: string; city: string; start: string}[];
  scenes: Record<string, {name: string; image: string}>;
};

/**
 * F4-3：素材缺失降级。
 * 杭州 4 张背景图（hz-*.jpg）目前不在仓库，这条路径就是演示时的真实路径，
 * 必须保证不白屏、能看出是哪一站、并且照常能往下走。
 */
const enterHangzhou = async () => {
  render(<App />);
  // 沙盘 → 杭州 → 章节选择
  fireEvent.click(document.querySelector('[data-city="hangzhou"]')!);
  await new Promise((r) => setTimeout(r, 900));
  const card = [...document.querySelectorAll('.chapter-card')].find((b) => b.textContent?.includes('西湖'));
  fireEvent.click(card!);
};

const bgImg = () => document.querySelector('img.bg') as HTMLImageElement | null;

describe('背景图缺失降级', () => {
  it('杭州场景的背景图字段指向尚未交付的 hz-*.jpg', () => {
    const hz = Object.values(content.scenes).filter((s) => s.image.startsWith('hz-'));
    expect(hz.length).toBeGreaterThanOrEqual(4);
  });

  it('背景图加载失败时渲染占位层，不白屏', async () => {
    await enterHangzhou();
    const img = bgImg();
    expect(img, '应先尝试加载真实背景图').toBeTruthy();
    fireEvent.error(img!);

    const ph = screen.getByTestId('bg-placeholder');
    expect(ph).toBeTruthy();
    // 占位层必须说明这是哪一站，否则用户不知道自己在哪
    expect(ph.textContent).toContain(content.scenes['hz-bridge'].name);
    // 并且明确标注素材未交付，不冒充成品
    expect(ph.textContent).toContain('示意图');
  });

  it('降级后台词与选项照常可用（不卡死）', async () => {
    await enterHangzhou();
    fireEvent.error(bgImg()!);
    // 气泡仍在，说明讲解流程没被背景图拖垮
    expect(document.querySelector('.bubble')).toBeTruthy();
    expect(screen.getByTestId('bg-placeholder')).toBeTruthy();
  });

  it('背景图正常时不渲染占位层', async () => {
    render(<App />);
    fireEvent.click(document.querySelector('[data-city="nanjing"]')!);
    await new Promise((r) => setTimeout(r, 900));
    fireEvent.click([...document.querySelectorAll('.chapter-card')].find((b) => b.textContent?.includes('红山'))!);
    expect(screen.queryByTestId('bg-placeholder')).toBeNull();
  });

  it('切换场景后占位状态会重置，不会把失败标记带到下一站', async () => {
    await enterHangzhou();
    fireEvent.error(bgImg()!);
    expect(screen.getByTestId('bg-placeholder')).toBeTruthy();
    // 回沙盘再进南京，南京的图是存在的，不应继续显示占位
    fireEvent.click(document.querySelector('.brand-back')!);
    fireEvent.click(document.querySelector('[data-city="nanjing"]')!);
    await new Promise((r) => setTimeout(r, 900));
    fireEvent.click([...document.querySelectorAll('.chapter-card')].find((b) => b.textContent?.includes('红山'))!);
    expect(screen.queryByTestId('bg-placeholder')).toBeNull();
  });
});

describe('章节选择页按城市过滤', () => {  const openCity = async (cityId: string) => {
    render(<App />);
    fireEvent.click(document.querySelector(`[data-city="${cityId}"]`)!);
    await new Promise((r) => setTimeout(r, 900));
  };
  const cardTexts = () => [...document.querySelectorAll('.chapter-card')].map((b) => b.textContent ?? '');

  it('进杭州只列杭州的章节，不混进南京的', async () => {
    await openCity('hangzhou');
    const texts = cardTexts();
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.some((t) => t.includes('西湖'))).toBe(true);
    expect(texts.some((t) => t.includes('红山')), '杭州页不应出现红山').toBe(false);
    expect(texts.some((t) => t.includes('秦淮')), '杭州页不应出现秦淮').toBe(false);
  });

  it('进南京只列南京的章节', async () => {
    await openCity('nanjing');
    const texts = cardTexts();
    expect(texts.some((t) => t.includes('红山'))).toBe(true);
    expect(texts.some((t) => t.includes('秦淮'))).toBe(true);
    expect(texts.some((t) => t.includes('西湖')), '南京页不应出现西湖').toBe(false);
  });

  it('标题跟随所选城市，不写死南京', async () => {
    await openCity('hangzhou');
    const card = document.querySelector('.intro-card')!;
    expect(card.textContent).toContain('杭州');
    expect(card.textContent, '不应仍写着南京').not.toContain('逛南京');
  });
});

describe('明信片图缺失降级', () => {
  it('明信片图加载失败时不留碎图，改为文字占位', async () => {
    // jsdom 里 video 的 onEnded 不会触发（setup 把 play() 直接 resolve 了），
    // 过场会卡住。打开 reduced-motion 让它走既有的淡入降级路径，
    // 这同时也是真实用户开启"减少动态效果"时的路径。
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;

    try {
      render(<App />);
      fireEvent.click(document.querySelector('[data-city="hangzhou"]')!);
      await new Promise((r) => setTimeout(r, 900));
      fireEvent.click([...document.querySelectorAll('.chapter-card')].find((b) => b.textContent?.includes('西湖'))!);
      await new Promise((r) => setTimeout(r, 300));

      const deadline = Date.now() + 25000;
      while (!document.querySelector('.ending') && Date.now() < deadline) {
        const go = document.querySelector('.go') as HTMLElement | null;
        if (go) {
          go.click();
          await new Promise((r) => setTimeout(r, 1300));
          continue;
        }
        const skip = [...document.querySelectorAll('.bubble .link')].find((b) => b.textContent?.includes('跳过这句')) as HTMLElement | undefined;
        skip?.click();
        await new Promise((r) => setTimeout(r, 120));
      }

      const ending = document.querySelector('.ending');
      expect(ending, '应走到明信片').toBeTruthy();

      const img = ending!.querySelector('.postcard img') as HTMLImageElement | null;
      expect(img, '明信片应先尝试加载配图').toBeTruthy();
      fireEvent.error(img!);

      // 失败后不能留下 <img> 碎图，必须换成可读的文字占位
      expect(ending!.querySelector('.postcard img'), '不应残留碎图').toBeNull();
      const ph = screen.getByTestId('postcard-placeholder');
      expect(ph.textContent).toContain('示意图');
    } finally {
      window.matchMedia = original;
    }
  }, 40000);
});

