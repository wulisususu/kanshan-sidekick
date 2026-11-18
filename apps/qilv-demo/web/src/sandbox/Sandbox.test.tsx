import {describe, expect, it, vi} from 'vitest';
import {fireEvent, render, screen, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {Sandbox} from './Sandbox';
import sandboxJson from './sandbox.json';

const config = sandboxJson as unknown as {
  cities: {id: string; name: string; x: number; y: number; status: string; tagline: string; intro: string}[];
};
const city = (id: string) => config.cities.find((c) => c.id === id)!;

const hotspot = (name: string) => screen.getByRole('button', {name: new RegExp(name)});
/** 触发所有图片的 onError，模拟素材缺失（当前仓库就是这个状态） */
const breakAllImages = (container: HTMLElement) => {
  container.querySelectorAll('img').forEach((img) => fireEvent.error(img));
};

describe('Sandbox 城市热点', () => {
  it('渲染南京、杭州、上海三个城市热点', () => {
    render(<Sandbox onEnterCity={vi.fn()} />);
    expect(hotspot('南京')).toBeTruthy();
    expect(hotspot('杭州')).toBeTruthy();
    expect(hotspot('上海')).toBeTruthy();
  });

  it('热点按配置的归一化坐标定位，南京在杭州左上方', () => {
    render(<Sandbox onEnterCity={vi.fn()} />);
    const nj = hotspot('南京');
    const hz = hotspot('杭州');
    expect(nj.style.left).toBe(`${city('nanjing').x * 100}%`);
    expect(nj.style.top).toBe(`${city('nanjing').y * 100}%`);
    expect(hz.style.left).toBe(`${city('hangzhou').x * 100}%`);
    // 相对方位：南京在杭州的左上方
    expect(parseFloat(nj.style.left)).toBeLessThan(parseFloat(hz.style.left));
    expect(parseFloat(nj.style.top)).toBeLessThan(parseFloat(hz.style.top));
  });

  it('点南京进入城市', async () => {
    const onEnterCity = vi.fn();
    render(<Sandbox onEnterCity={onEnterCity} />);
    await userEvent.click(hotspot('南京'));
    expect(onEnterCity).toHaveBeenCalledWith('nanjing');
  });

  it('悬停南京显示城市名、tagline 与简介', async () => {
    render(<Sandbox onEnterCity={vi.fn()} />);
    await userEvent.hover(hotspot('南京'));
    const card = screen.getByTestId('city-info');
    expect(within(card).getByText('南京')).toBeTruthy();
    expect(within(card).getByText(city('nanjing').tagline)).toBeTruthy();
    expect(within(card).getByText(city('nanjing').intro)).toBeTruthy();
  });

  it('键盘可达：聚焦南京后按 Enter 进入', async () => {
    const onEnterCity = vi.fn();
    render(<Sandbox onEnterCity={onEnterCity} />);
    hotspot('南京').focus();
    await userEvent.keyboard('{Enter}');
    expect(onEnterCity).toHaveBeenCalledWith('nanjing');
  });

  it('方向键在热点之间移动焦点（按 x 坐标相邻）', async () => {
    render(<Sandbox onEnterCity={vi.fn()} />);
    hotspot('南京').focus();
    await userEvent.keyboard('{ArrowRight}');
    // 南京 x=0.42 右边相邻的是杭州 x=0.52
    expect(document.activeElement).toBe(hotspot('杭州'));
    await userEvent.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(hotspot('南京'));
  });
});

describe('Sandbox 城市状态三态', () => {
  it('上海 coming-soon：aria-disabled、显示即将开放、点击不进入', async () => {
    const onEnterCity = vi.fn();
    render(<Sandbox onEnterCity={onEnterCity} />);
    const sh = hotspot('上海');
    expect(sh.getAttribute('aria-disabled')).toBe('true');
    expect(sh.textContent).toContain('即将开放');
    await userEvent.click(sh);
    expect(onEnterCity).not.toHaveBeenCalled();
  });

  it('杭州 preview：地标与简介都在，悬停有反馈，但点击不进入舞台', async () => {
    const onEnterCity = vi.fn();
    render(<Sandbox onEnterCity={onEnterCity} />);
    const hz = hotspot('杭州');
    // 可看：名字、tagline、简介齐全
    await userEvent.hover(hz);
    const card = screen.getByTestId('city-info');
    expect(within(card).getByText('杭州')).toBeTruthy();
    expect(within(card).getByText(city('hangzhou').tagline)).toBeTruthy();
    expect(within(card).getByText(city('hangzhou').intro)).toBeTruthy();
    // 可看的证据：悬停时该热点被标记为活跃（用于放大发光）
    expect(hz.getAttribute('data-active')).toBe('true');
    // 不可玩：HZ-XH 舞台尚不存在，点击绝不能进入
    await userEvent.click(hz);
    expect(onEnterCity).not.toHaveBeenCalled();
    expect(hz.textContent).toContain('章节制作中');
  });

  it('杭州 preview：按 Enter 也不进入舞台', async () => {
    const onEnterCity = vi.fn();
    render(<Sandbox onEnterCity={onEnterCity} />);
    hotspot('杭州').focus();
    await userEvent.keyboard('{Enter}');
    expect(onEnterCity).not.toHaveBeenCalled();
  });

  it('只有 open 的城市会触发进入', async () => {
    const onEnterCity = vi.fn();
    render(<Sandbox onEnterCity={onEnterCity} />);
    for (const c of config.cities) {
      await userEvent.click(hotspot(c.name));
    }
    const openIds = config.cities.filter((c) => c.status === 'open').map((c) => c.id);
    expect(onEnterCity.mock.calls.map((a) => a[0])).toEqual(openIds);
  });
});

describe('Sandbox 素材缺失降级', () => {
  it('底图加载失败时渲染 CSS 占位画卷，热点仍可点击', async () => {
    const onEnterCity = vi.fn();
    const {container} = render(<Sandbox onEnterCity={onEnterCity} />);
    breakAllImages(container);
    expect(screen.getByTestId('sandbox-base-placeholder')).toBeTruthy();
    await userEvent.click(hotspot('南京'));
    expect(onEnterCity).toHaveBeenCalledWith('nanjing');
  });

  it('地标图加载失败时按 placeholderMotif 渲染占位徽记', () => {
    const {container} = render(<Sandbox onEnterCity={vi.fn()} />);
    breakAllImages(container);
    expect(screen.getByTestId('motif-nanjing').getAttribute('data-motif')).toBe('lantern');
    expect(screen.getByTestId('motif-hangzhou').getAttribute('data-motif')).toBe('ripple');
    expect(screen.getByTestId('motif-shanghai').getAttribute('data-motif')).toBe('tower');
  });

  it('pet GIF 缺失时沙盘仍有可见的中性角色占位（不得只剩阴影）', () => {
    const {container} = render(<Sandbox onEnterCity={vi.fn()} />);
    // 旅行者是三级降级：walk.gif → wander.gif → 中性占位，
    // 所以要把两级 GIF 都打失败才会落到占位
    breakAllImages(container);
    breakAllImages(container);
    const ph = screen.getByTestId('pet-placeholder');
    expect(ph.getAttribute('data-pet-placeholder')).toBe('true');
    // 必须是可见的角色本体，而不是仅有阴影
    expect(ph.querySelector('[data-part="body"]')).toBeTruthy();
    // 必须与正式素材明确区分
    expect(ph.getAttribute('aria-label')).toContain('临时占位');
  });

  it('素材齐全时不渲染任何占位元素', () => {
    render(<Sandbox onEnterCity={vi.fn()} />);
    expect(screen.queryByTestId('sandbox-base-placeholder')).toBeNull();
    expect(screen.queryByTestId('motif-nanjing')).toBeNull();
  });
});
