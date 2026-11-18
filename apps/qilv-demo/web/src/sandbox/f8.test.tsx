import {describe, expect, it, vi} from 'vitest';
import {fireEvent, render, screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {App} from '../App';
import {Sandbox} from './Sandbox';
import {tourProgress} from './tour';
import {catalog} from '../catalog';
import {createStageState, stageReducer, type StageState} from '../stage/machine';
import contentJson from '../content.json';

const content = contentJson as unknown as {
  chapters: {id: string; city: string; start: string; title: string}[];
  scenes: Record<string, {image: string}>;
};

const run = (state: StageState, ...actions: Parameters<typeof stageReducer>[1][]) =>
  actions.reduce((s, a) => stageReducer(s, a), state);
const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ───────── B4：从沙盘进城后，章节页的面包屑与背景跟随该城市 ─────────
describe('进城后舞台跟随所选城市（B4）', () => {
  it('ZOOM_DONE 进杭州：章节与场景切到杭州第一章', () => {
    const s = run(createStageState(), {type: 'ENTER_CITY', cityId: 'hangzhou'}, {type: 'ZOOM_DONE'});
    const first = catalog.chaptersOf('hangzhou')[0];
    const ch = content.chapters.find((c) => c.id === first)!;
    expect(s.phase).toBe('intro');
    expect(s.chapterId).toBe(first);
    expect(s.sceneId).toBe(ch.start);
    expect(s.path).toEqual([ch.start]);
    expect(s.lineIndex).toBe(0);
  });

  it('当前章节本来就属于该城市时保持不变（回城不丢“上次在看哪章”）', () => {
    const second = catalog.chaptersOf('nanjing')[1];
    const s = run(
      createStageState(),
      {type: 'START_CHAPTER', chapterId: second},
      {type: 'BACK_TO_SANDBOX'},
      {type: 'ENTER_CITY', cityId: 'nanjing'},
      {type: 'ZOOM_DONE'},
    );
    expect(s.chapterId).toBe(second);
  });

  it('杭州章节页：面包屑写杭州、不再出现南京的章节名，背景是杭州的图', async () => {
    render(<App />);
    fireEvent.click(document.querySelector('[data-city="hangzhou"]')!);
    await tick(900);
    const brand = document.querySelector('.brand')!.textContent ?? '';
    expect(brand).toContain('杭州');
    expect(brand).not.toContain('南京');
    expect(brand).not.toContain('红山');
    // 章节页还没出发，不应显示“已走过的站”
    expect(document.querySelectorAll('.trail li').length).toBe(0);
    const bg = document.querySelector('.stage img.bg') as HTMLImageElement | null;
    expect(bg?.getAttribute('src')).toMatch(/\/bg\/hz-/);
  });

  it('离开沙盘后顶栏有明确的“回旅行画卷”入口', async () => {
    render(<App />);
    fireEvent.click(document.querySelector('[data-city="hangzhou"]')!);
    await tick(900);
    const back = document.querySelector('.brand-back') as HTMLButtonElement;
    expect(back.textContent).toContain('旅行画卷');
    fireEvent.click(back);
    expect(document.querySelector('.sandbox-host')).toBeTruthy();
  });
});

// ───────── 首屏引导：能进哪、点了会怎样、怎么开始旅程 ─────────
describe('沙盘首屏引导', () => {
  it('图例说明可游玩与即将开放两种状态', () => {
    render(<App />);
    const legend = screen.getByTestId('sandbox-legend');
    expect(legend.textContent).toContain('可游玩');
    expect(legend.textContent).toContain('即将开放');
  });

  it('悬停可游玩城市：信息卡告诉用户点了会进入哪些章节', async () => {
    render(<Sandbox onEnterCity={vi.fn()} />);
    await userEvent.hover(screen.getByRole('button', {name: /杭州/}));
    const cta = screen.getByTestId('city-info-cta');
    expect(cta.textContent).toContain('点击进入');
    for (const id of catalog.chaptersOf('hangzhou')) {
      expect(cta.textContent).toContain(content.chapters.find((c) => c.id === id)!.title);
    }
  });

  it('悬停即将开放城市：没有进入提示', async () => {
    render(<Sandbox onEnterCity={vi.fn()} />);
    await userEvent.hover(screen.getByRole('button', {name: /上海/}));
    expect(screen.getByTestId('city-info')).toBeTruthy();
    expect(screen.queryByTestId('city-info-cta')).toBeNull();
  });

  it('“规划一段旅程”旁说明它是做什么的', () => {
    render(<App />);
    const start = document.querySelector('.journey-start')!;
    expect(start.textContent).toContain('规划一段旅程');
    expect(start.textContent).toMatch(/城|路上/);
  });
});

// ───────── 旅行者节奏：两端停一停，中段平滑，不是匀速折返 ─────────
describe('tourProgress', () => {
  it('周期起点与中点分别停在路线两端', () => {
    expect(tourProgress(0)).toBe(0);
    expect(tourProgress(0.5)).toBe(1);
  });

  it('两端各有一段停留（看起来像“到站歇一下”）', () => {
    expect(tourProgress(0.03)).toBe(0);
    expect(tourProgress(0.97)).toBe(0);
    expect(tourProgress(0.48)).toBe(1);
    expect(tourProgress(0.52)).toBe(1);
  });

  it('去程单调递增、回程单调递减，且始终在 0–1', () => {
    let prev = -1;
    for (let p = 0; p <= 0.5; p += 0.01) {
      const v = tourProgress(p);
      expect(v).toBeGreaterThanOrEqual(prev);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      prev = v;
    }
    for (let p = 0.5; p <= 1; p += 0.01) {
      const v = tourProgress(p);
      expect(v).toBeLessThanOrEqual(prev + 1e-9);
      prev = v;
    }
  });

  it('起步和到站是缓的（缓入缓出），中段比两头快', () => {
    const start = tourProgress(0.12) - tourProgress(0.1);
    const mid = tourProgress(0.26) - tourProgress(0.24);
    expect(mid).toBeGreaterThan(start);
  });

  it('超出 0–1 的相位按周期取模', () => {
    expect(tourProgress(1.25)).toBeCloseTo(tourProgress(0.25));
  });
});
