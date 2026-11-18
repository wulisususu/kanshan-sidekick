import {describe, expect, it, vi} from 'vitest';
import {fireEvent, render, screen, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {Sandbox} from './Sandbox';
import {catalog, createCatalog} from '../catalog';
import {withTestville} from '../catalog/testFixtures';

// 城市热点数据来自统一目录（contracts/qilv/catalog.json → catalog.generated.ts）
const city = (id: string) => catalog.cityById(id)!;

const hotspot = (name: string) => screen.getByRole('button', {name: new RegExp(name)});
/** 触发所有图片的 onError，模拟素材缺失（当前仓库就是这个状态） */
const breakAllImages = (container: HTMLElement) => {
  container.querySelectorAll('img').forEach((img) => fireEvent.error(img));
};

describe('Sandbox 低代码扩展（I2）', () => {
  it('虚拟城市只加在目录数据里：热点、地标降级、可进入、新路线都自动出现', async () => {
    const tv = createCatalog(withTestville());
    const onEnterCity = vi.fn();
    const {container} = render(<Sandbox onEnterCity={onEnterCity} catalog={tv} />);
    breakAllImages(container);
    await userEvent.click(hotspot('测试城'));
    expect(onEnterCity).toHaveBeenCalledWith('testville');
    expect(screen.getByTestId('motif-testville').getAttribute('data-motif')).toBe('lantern');
    expect(container.querySelectorAll('.route-layer .route-track').length).toBe(tv.routes.length);
  });
});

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

  it('杭州 F4 已开放：信息齐全且可进入西湖章节', async () => {
    const onEnterCity = vi.fn();
    render(<Sandbox onEnterCity={onEnterCity} />);
    const hz = hotspot('杭州');
    await userEvent.hover(hz);
    const card = screen.getByTestId('city-info');
    expect(within(card).getByText('杭州')).toBeTruthy();
    expect(within(card).getByText(city('hangzhou').tagline)).toBeTruthy();
    expect(within(card).getByText(city('hangzhou').intro)).toBeTruthy();
    expect(hz.getAttribute('data-active')).toBe('true');
    // F4 建好 HZ-XH 后，杭州由 preview 改为 open
    expect(city('hangzhou').status).toBe('open');
    await userEvent.click(hz);
    expect(onEnterCity).toHaveBeenCalledWith('hangzhou');
  });

  it('杭州按 Enter 同样能进入', async () => {
    const onEnterCity = vi.fn();
    render(<Sandbox onEnterCity={onEnterCity} />);
    hotspot('杭州').focus();
    await userEvent.keyboard('{Enter}');
    expect(onEnterCity).toHaveBeenCalledWith('hangzhou');
  });

  it('preview 机制仍然有效：该态的城市不可进入且提示章节制作中', async () => {
    // 杭州已开放，但 preview 这条规则本身必须继续守住，
    // 否则下一个「地标先上、章节未建」的城市会直接撞进不存在的舞台。
    const onEnterCity = vi.fn();
    render(<Sandbox onEnterCity={onEnterCity} cities={[{...city('hangzhou'), status: 'preview', chapters: []}]} />);
    const hz = hotspot('杭州');
    expect(hz.textContent).toContain('章节制作中');
    await userEvent.click(hz);
    expect(onEnterCity).not.toHaveBeenCalled();
    hz.focus();
    await userEvent.keyboard('{Enter}');
    expect(onEnterCity).not.toHaveBeenCalled();
  });

  it('点了不可进入的城市后立即卸载：复位定时器被清掉，卸载后不再更新状态', () => {
    vi.useFakeTimers();
    try {
      const {unmount} = render(<Sandbox onEnterCity={vi.fn()} />);
      fireEvent.click(hotspot('上海'));
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      unmount();
      expect(vi.getTimerCount(), '卸载后不应留下 800ms 复位定时器').toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('只有 open 的城市会触发进入', async () => {
    const onEnterCity = vi.fn();
    render(<Sandbox onEnterCity={onEnterCity} />);
    for (const c of catalog.cities) {
      await userEvent.click(hotspot(c.name));
    }
    const openIds = catalog.cities.filter((c) => c.status === 'open').map((c) => c.id);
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
