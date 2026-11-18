import {describe, expect, it, vi} from 'vitest';
import {render, screen, waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {JourneyPanel} from './JourneyPanel';
import {QilvApiClient} from '../api/QilvApiClient';
import {createMockTransport, type ScenarioKind} from '../api/mockTransport';
import {QilvApiError, type QilvEventData} from '../api/types';
import type {QilvTransport} from '../api/transport';

const client = (kind: ScenarioKind) => new QilvApiClient(createMockTransport({kind}), {token: 'tk'});

const offlineEvent: QilvEventData = {
  eventId: 'off_1',
  theme: 'scenery',
  narrative: [{text: '离线脚本里的一段路。', kind: 'staged', sourceIds: []}],
  options: [{optionId: 'a', label: '继续'}, {optionId: 'b', label: '歇会儿'}],
  sources: [],
};

const renderPanel = (c: QilvApiClient, over: Partial<Parameters<typeof JourneyPanel>[0]> = {}) =>
  render(
    <JourneyPanel
      client={c}
      onClose={over.onClose ?? (() => {})}
      offlineEvents={over.offlineEvents ?? [offlineEvent]}
      offlineNotice={over.offlineNotice ?? '离线演示脚本（非实时检索）'}
    />,
  );

const depart = async () => {
  await userEvent.click(screen.getByRole('button', {name: '出发'}));
};

describe('JourneyPanel 规划', () => {
  it('默认给出起终点与交通方式输入', () => {
    renderPanel(client('plan-null-estimate'));
    expect((screen.getByLabelText('起点') as HTMLInputElement).value).toBe('南京');
    expect((screen.getByLabelText('终点') as HTMLInputElement).value).toBe('杭州');
    expect(screen.getByLabelText('交通方式')).toBeTruthy();
  });

  it('交通方式是自由文本且限制 20 字（契约约束）', () => {
    renderPanel(client('plan-null-estimate'));
    expect((screen.getByLabelText('交通方式') as HTMLInputElement).maxLength).toBe(20);
  });

  it('出发后进入 onRoad 并画出路线', async () => {
    const {container} = renderPanel(client('plan-null-estimate'));
    await depart();
    await waitFor(() => expect(screen.getByTestId('journey-panel').dataset.phase).toBe('onRoad'));
    // 路线复用 F3B 的 RouteLayer，不重复实现
    expect(container.querySelector('.route-layer')).toBeTruthy();
    expect(container.querySelector('[data-testid="traveler"]')).toBeTruthy();
  });

  it('估算为 null 时界面不出现任何里程数字（D6）', async () => {
    renderPanel(client('plan-null-estimate'));
    await depart();
    await waitFor(() => expect(screen.getByTestId('journey-no-estimate')).toBeTruthy());
    expect(screen.queryByTestId('journey-estimate')).toBeNull();
    expect(screen.getByTestId('journey-no-estimate').textContent).toContain('示意路线');
  });

  it('有估算时才显示里程与天数', async () => {
    renderPanel(client('plan-with-estimate'));
    await depart();
    await waitFor(() => expect(screen.getByTestId('journey-estimate')).toBeTruthy());
    expect(screen.getByTestId('journey-estimate').textContent).toContain('248');
  });

  it('连点出发不会重复规划', async () => {
    const transport = createMockTransport({kind: 'plan-null-estimate'});
    const c = new QilvApiClient(transport, {token: 'tk'});
    renderPanel(c);
    const btn = screen.getByRole('button', {name: '出发'});
    await userEvent.click(btn);
    await userEvent.click(btn).catch(() => {});
    await waitFor(() => expect(screen.getByTestId('journey-panel').dataset.phase).toBe('onRoad'));
    expect(transport.calls.filter((x) => x.path?.endsWith('/journey/plan'))).toHaveLength(1);
  });
});

describe('JourneyPanel 事件与回应', () => {
  it('请求事件后渲染事件卡', async () => {
    renderPanel(client('event-ok'));
    await depart();
    await waitFor(() => expect(screen.getByRole('button', {name: '看看路上发生了什么'})).toBeTruthy());
    await userEvent.click(screen.getByRole('button', {name: '看看路上发生了什么'}));
    await waitFor(() => expect(screen.getByTestId('event-card')).toBeTruthy());
  });

  it('staged 叙事显示情境演绎角标', async () => {
    renderPanel(client('event-staged'));
    await depart();
    await waitFor(() => expect(screen.getByRole('button', {name: '看看路上发生了什么'})).toBeTruthy());
    await userEvent.click(screen.getByRole('button', {name: '看看路上发生了什么'}));
    await waitFor(() => expect(screen.getByTestId('staged-badge')).toBeTruthy());
  });

  it('快进到达进入 arrived 并给出统计', async () => {
    renderPanel(client('plan-null-estimate'));
    await depart();
    await waitFor(() => expect(screen.getByRole('button', {name: '快进到达'})).toBeTruthy());
    await userEvent.click(screen.getByRole('button', {name: '快进到达'}));
    await waitFor(() => expect(screen.getByTestId('journey-arrived')).toBeTruthy());
  });
});

describe('JourneyPanel 离线降级', () => {
  /** 规划直接 401 的传输层：应当切到离线脚本而不是卡死 */
  const failing: QilvTransport = {
    post: async () => {
      throw new QilvApiError('UNAUTHORIZED', 401);
    },
    get: async () => {
      throw new QilvApiError('UNAUTHORIZED', 401);
    },
    openStream: () => () => {},
  };

  it('API 不可用时仍能出发并走示意路线', async () => {
    renderPanel(new QilvApiClient(failing, {token: 'bad'}));
    await depart();
    await waitFor(() => expect(screen.getByTestId('journey-panel').dataset.phase).toBe('onRoad'));
    // 离线一律无估算
    expect(screen.getByTestId('journey-no-estimate')).toBeTruthy();
  });

  it('离线事件卡带显式标识，不冒充实时检索', async () => {
    renderPanel(new QilvApiClient(failing, {token: 'bad'}));
    await depart();
    await waitFor(() => expect(screen.getByRole('button', {name: '看看路上发生了什么'})).toBeTruthy());
    await userEvent.click(screen.getByRole('button', {name: '看看路上发生了什么'}));
    await waitFor(() => expect(screen.getByTestId('event-card')).toBeTruthy());
    expect(screen.getByTestId('event-offline').textContent).toContain('非实时检索');
  });

  it('离线也能回应并推进到下一段', async () => {
    renderPanel(new QilvApiClient(failing, {token: 'bad'}));
    await depart();
    await waitFor(() => expect(screen.getByRole('button', {name: '看看路上发生了什么'})).toBeTruthy());
    await userEvent.click(screen.getByRole('button', {name: '看看路上发生了什么'}));
    await waitFor(() => expect(screen.getByTestId('event-card')).toBeTruthy());
    await userEvent.click(screen.getByRole('button', {name: '继续'}));
    await waitFor(() => expect(screen.queryByTestId('event-card')).toBeNull());
    expect(screen.getByRole('button', {name: '看看路上发生了什么'})).toBeTruthy();
  });
});

describe('JourneyPanel 返回', () => {
  it('回画卷触发 onClose', async () => {
    const onClose = vi.fn();
    renderPanel(client('plan-null-estimate'), {onClose});
    await userEvent.click(screen.getByRole('button', {name: '回画卷'}));
    expect(onClose).toHaveBeenCalled();
  });
});
