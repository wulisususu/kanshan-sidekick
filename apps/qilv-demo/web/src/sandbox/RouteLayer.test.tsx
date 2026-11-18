import {describe, expect, it, vi} from 'vitest';
import {fireEvent, render, screen} from '@testing-library/react';
import {RouteLayer} from './RouteLayer';
import {Traveler} from './Traveler';
import {buildRoute} from './routes';

const route = buildRoute({x: 0.42, y: 0.46}, {x: 0.52, y: 0.58}, 0.2);

describe('RouteLayer 发光流动轨迹', () => {
  it('渲染每条路线的 SVG 路径', () => {
    render(<RouteLayer routes={[{id: 'nj-hz', route, label: '南京 → 杭州'}]} />);
    const path = screen.getByTestId('route-nj-hz');
    expect(path.getAttribute('d')).toBe(route.d);
  });

  it('路径是弯的，不是直线（d 里有 Q 控制点）', () => {
    render(<RouteLayer routes={[{id: 'nj-hz', route, label: '南京 → 杭州'}]} />);
    expect(screen.getByTestId('route-nj-hz').getAttribute('d')).toContain('Q');
  });

  it('发光流动靠 stroke-dasharray，不依赖任何素材', () => {
    const {container} = render(<RouteLayer routes={[{id: 'nj-hz', route, label: '南京 → 杭州'}]} />);
    const flow = container.querySelector('[data-testid="route-flow-nj-hz"]');
    expect(flow).toBeTruthy();
    expect(flow!.getAttribute('stroke-dasharray')).toBeTruthy();
  });

  it('多条路线各自独立渲染', () => {
    const r2 = buildRoute({x: 0.52, y: 0.58}, {x: 0.64, y: 0.44}, -0.1);
    render(
      <RouteLayer
        routes={[
          {id: 'a', route, label: 'A'},
          {id: 'b', route: r2, label: 'B'},
        ]}
      />,
    );
    expect(screen.getByTestId('route-a').getAttribute('d')).not.toBe(screen.getByTestId('route-b').getAttribute('d'));
  });

  it('active 路线被标记（用于高亮当前行程）', () => {
    render(<RouteLayer routes={[{id: 'a', route, label: 'A'}, {id: 'b', route, label: 'B'}]} activeId="b" />);
    expect(screen.getByTestId('route-a').getAttribute('data-active')).toBeNull();
    expect(screen.getByTestId('route-b').getAttribute('data-active')).toBe('true');
  });

  it('空路线列表不报错', () => {
    expect(() => render(<RouteLayer routes={[]} />)).not.toThrow();
  });

  it('路线有无障碍标签', () => {
    render(<RouteLayer routes={[{id: 'nj-hz', route, label: '南京 → 杭州'}]} />);
    expect(screen.getByTestId('route-nj-hz').getAttribute('aria-label')).toBe('南京 → 杭州');
  });
});

describe('Traveler 沿路线移动', () => {
  it('按进度定位在路线上（t=0 在起点）', () => {
    render(<Traveler route={route} progress={0} />);
    const el = screen.getByTestId('traveler');
    expect(el.style.left).toBe(`${route.from.x * 100}%`);
    expect(el.style.top).toBe(`${route.from.y * 100}%`);
  });

  it('t=1 在终点', () => {
    render(<Traveler route={route} progress={1} />);
    const el = screen.getByTestId('traveler');
    expect(parseFloat(el.style.left)).toBeCloseTo(route.to.x * 100, 3);
    expect(parseFloat(el.style.top)).toBeCloseTo(route.to.y * 100, 3);
  });

  it('t=0.5 落在弯道上，而不是两端连线的中点', () => {
    render(<Traveler route={route} progress={0.5} />);
    const el = screen.getByTestId('traveler');
    const straightMidY = ((route.from.y + route.to.y) / 2) * 100;
    expect(Math.abs(parseFloat(el.style.top) - straightMidY)).toBeGreaterThan(0.3);
  });

  it('进度越界被夹紧，不会跑出路线', () => {
    const {rerender} = render(<Traveler route={route} progress={-3} />);
    expect(parseFloat(screen.getByTestId('traveler').style.left)).toBeCloseTo(route.from.x * 100, 3);
    rerender(<Traveler route={route} progress={7} />);
    expect(parseFloat(screen.getByTestId('traveler').style.left)).toBeCloseTo(route.to.x * 100, 3);
  });
});

describe('Traveler 三级素材降级', () => {
  it('一级：walk.gif 可用时就用它', () => {
    render(<Traveler route={route} progress={0.3} />);
    const img = screen.getByTestId('traveler').querySelector('img');
    expect(img?.getAttribute('src')).toBe('/pet/walk.gif');
  });

  it('二级：walk.gif 失败回退 wander.gif', () => {
    render(<Traveler route={route} progress={0.3} />);
    const img = screen.getByTestId('traveler').querySelector('img')!;
    fireEvent.error(img);
    expect(screen.getByTestId('traveler').querySelector('img')?.getAttribute('src')).toBe('/pet/wander.gif');
  });

  it('三级：两个 GIF 都失败时渲染可见的中性占位角色，不是只剩阴影', () => {
    render(<Traveler route={route} progress={0.3} />);
    const first = screen.getByTestId('traveler').querySelector('img')!;
    fireEvent.error(first);
    const second = screen.getByTestId('traveler').querySelector('img')!;
    fireEvent.error(second);

    expect(screen.getByTestId('traveler').querySelector('img')).toBeNull();
    const ph = screen.getByTestId('pet-placeholder');
    expect(ph.getAttribute('data-pet-placeholder')).toBe('true');
    expect(ph.querySelector('[data-part="body"]')).toBeTruthy();
  });

  it('降级到占位后仍然沿路线定位', () => {
    render(<Traveler route={route} progress={1} />);
    const imgA = screen.getByTestId('traveler').querySelector('img')!;
    fireEvent.error(imgA);
    const imgB = screen.getByTestId('traveler').querySelector('img')!;
    fireEvent.error(imgB);
    const el = screen.getByTestId('traveler');
    expect(parseFloat(el.style.left)).toBeCloseTo(route.to.x * 100, 3);
  });

  it('到达终点时回调一次', () => {
    const onArrive = vi.fn();
    const {rerender} = render(<Traveler route={route} progress={0.9} onArrive={onArrive} />);
    expect(onArrive).not.toHaveBeenCalled();
    rerender(<Traveler route={route} progress={1} onArrive={onArrive} />);
    expect(onArrive).toHaveBeenCalledTimes(1);
    // 重复渲染同一进度不会再触发
    rerender(<Traveler route={route} progress={1} onArrive={onArrive} />);
    expect(onArrive).toHaveBeenCalledTimes(1);
  });
});
