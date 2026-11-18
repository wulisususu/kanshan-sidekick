import {describe, expect, it, vi} from 'vitest';
import {render, screen, waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {JourneyPanel} from './JourneyPanel';
import {JourneyController, memoryJourneyStorage} from './controller';
import {QilvApiClient} from '../api/QilvApiClient';
import {createMockTransport, type ScenarioKind} from '../api/mockTransport';
import {QilvApiError, type QilvEventData} from '../api/types';
import type {QilvTransport} from '../api/transport';

const offlineEvent: QilvEventData = {
  eventId: 'off_1',
  theme: 'scenery',
  narrative: [{text: '离线脚本里的一段路。', kind: 'staged', sourceIds: []}],
  options: [{optionId: 'a', label: '继续'}, {optionId: 'b', label: '歇会儿'}],
  sources: [],
};

const controllerFor = (transport: QilvTransport) =>
  new JourneyController({client: new QilvApiClient(transport, {reconnectDelayMs: 0}), offlineEvents: [offlineEvent], storage: memoryJourneyStorage()});
const controller = (kind: ScenarioKind) => controllerFor(createMockTransport({kind}));

const renderPanel = (c: JourneyController, over: {onClose?: () => void} = {}) =>
  render(<JourneyPanel controller={c} onClose={over.onClose ?? (() => {})} offlineNotice="离线演示脚本（非实时检索）" />);

const depart = async () => {
  await userEvent.click(screen.getByRole('button', {name: '出发'}));
};
const phase = () => screen.getByTestId('journey-panel').dataset.phase;

/** 所有请求都抛同一个错误的传输层 */
const failing = (err: unknown): QilvTransport => ({
  post: async () => {
    throw err;
  },
  get: async () => {
    throw err;
  },
  openStream: () => () => {},
});
const unreachable = () => failing(new QilvApiError('NETWORK_ERROR', 0));

describe('JourneyPanel 规划', () => {
  it('默认给出起终点与交通方式输入', () => {
    renderPanel(controller('plan-null-estimate'));
    expect((screen.getByLabelText('起点') as HTMLInputElement).value).toBe('南京');
    expect((screen.getByLabelText('终点') as HTMLInputElement).value).toBe('杭州');
    expect(screen.getByLabelText('交通方式')).toBeTruthy();
  });

  it('交通方式是自由文本且限制 20 字（契约约束）', () => {
    renderPanel(controller('plan-null-estimate'));
    expect((screen.getByLabelText('交通方式') as HTMLInputElement).maxLength).toBe(20);
  });

  it('出发后进入 onRoad 并画出路线', async () => {
    const {container} = renderPanel(controller('plan-null-estimate'));
    await depart();
    await waitFor(() => expect(phase()).toBe('onRoad'));
    expect(container.querySelector('.route-layer')).toBeTruthy();
    expect(container.querySelector('[data-testid="traveler"]')).toBeTruthy();
  });

  it('估算为 null 时界面不出现任何里程数字（D6）', async () => {
    renderPanel(controller('plan-null-estimate'));
    await depart();
    await waitFor(() => expect(screen.getByTestId('journey-no-estimate')).toBeTruthy());
    expect(screen.queryByTestId('journey-estimate')).toBeNull();
    expect(screen.getByTestId('journey-no-estimate').textContent).toContain('示意路线');
  });

  it('有估算时才显示里程与天数', async () => {
    renderPanel(controller('plan-with-estimate'));
    await depart();
    await waitFor(() => expect(screen.getByTestId('journey-estimate')).toBeTruthy());
    expect(screen.getByTestId('journey-estimate').textContent).toContain('248');
  });

  it('连点出发不会重复规划', async () => {
    const transport = createMockTransport({kind: 'plan-null-estimate'});
    renderPanel(controllerFor(transport));
    const btn = screen.getByRole('button', {name: '出发'});
    await userEvent.click(btn);
    await userEvent.click(btn).catch(() => {});
    await waitFor(() => expect(phase()).toBe('onRoad'));
    expect(transport.calls.filter((x) => x.path?.endsWith('/journey/plan'))).toHaveLength(1);
  });
});

describe('JourneyPanel 事件与回应', () => {
  it('请求事件后渲染事件卡', async () => {
    renderPanel(controller('event-ok'));
    await depart();
    await userEvent.click(await screen.findByRole('button', {name: '看看路上发生了什么'}));
    await waitFor(() => expect(screen.getByTestId('event-card')).toBeTruthy());
  });

  it('staged 叙事显示情境演绎角标', async () => {
    renderPanel(controller('event-staged'));
    await depart();
    await userEvent.click(await screen.findByRole('button', {name: '看看路上发生了什么'}));
    await waitFor(() => expect(screen.getByTestId('staged-badge')).toBeTruthy());
  });

  it('快进到达进入 arrived 并给出统计', async () => {
    renderPanel(controller('plan-null-estimate'));
    await depart();
    await userEvent.click(await screen.findByRole('button', {name: '快进到达'}));
    await waitFor(() => expect(screen.getByTestId('journey-arrived')).toBeTruthy());
  });

  it('回应失败：事件卡保留，显示可重试的错误（不当作跳过）', async () => {
    const base = createMockTransport({kind: 'event-ok'});
    const t: QilvTransport = {
      ...base,
      post: async (path, body, opts) => {
        if (path.endsWith('/journey/reply')) throw new QilvApiError('NETWORK_ERROR', 0);
        return base.post(path, body, opts);
      },
    };
    renderPanel(controllerFor(t));
    await depart();
    await userEvent.click(await screen.findByRole('button', {name: '看看路上发生了什么'}));
    await userEvent.click(await screen.findByRole('button', {name: '找地方躲雨'}));
    await waitFor(() => expect(screen.getByTestId('journey-reply-error')).toBeTruthy());
    expect(screen.getByTestId('event-card')).toBeTruthy();
  });
});

describe('JourneyPanel 关闭后恢复（I1-4）', () => {
  it('卸载面板再重新挂载：旅程与当前事件都还在', async () => {
    const c = controller('event-ok');
    const first = renderPanel(c);
    await depart();
    await userEvent.click(await screen.findByRole('button', {name: '看看路上发生了什么'}));
    await screen.findByTestId('event-card');
    first.unmount();
    renderPanel(c);
    expect(phase()).toBe('onRoad');
    expect(screen.getByTestId('event-card')).toBeTruthy();
  });
});

describe('JourneyPanel 数据来源与离线', () => {
  it('后端不可达：自动走离线示意路线，并显示离线标识', async () => {
    renderPanel(controllerFor(unreachable()));
    await depart();
    await waitFor(() => expect(phase()).toBe('onRoad'));
    expect(screen.getByTestId('journey-no-estimate')).toBeTruthy();
    expect(screen.getByTestId('journey-source-badge').textContent).toContain('离线');
  });

  it('离线事件卡带显式标识，不冒充实时检索', async () => {
    renderPanel(controllerFor(unreachable()));
    await depart();
    await userEvent.click(await screen.findByRole('button', {name: '看看路上发生了什么'}));
    await waitFor(() => expect(screen.getByTestId('event-card')).toBeTruthy());
    expect(screen.getByTestId('event-offline').textContent).toContain('非实时检索');
  });

  it('离线也能回应并推进到下一段', async () => {
    renderPanel(controllerFor(unreachable()));
    await depart();
    await userEvent.click(await screen.findByRole('button', {name: '看看路上发生了什么'}));
    await userEvent.click(await screen.findByRole('button', {name: '继续'}));
    await waitFor(() => expect(screen.queryByTestId('event-card')).toBeNull());
    expect(screen.getByRole('button', {name: '看看路上发生了什么'})).toBeTruthy();
  });

  it('后端业务错误（额度用尽）：显示真实错误，不自动离线；用户可主动选择离线演示', async () => {
    renderPanel(controllerFor(failing(new QilvApiError('QUOTA_EXHAUSTED', 429, '今日额度已用完', {fromServer: true}))));
    await depart();
    await waitFor(() => expect(screen.getByText('今日额度已用完')).toBeTruthy());
    expect(phase()).toBe('idle');
    await userEvent.click(screen.getByRole('button', {name: '用离线演示继续'}));
    await waitFor(() => expect(phase()).toBe('onRoad'));
    expect(screen.getByTestId('journey-source-badge').textContent).toContain('离线');
  });
});

describe('JourneyPanel 返回', () => {
  it('回画卷触发 onClose', async () => {
    const onClose = vi.fn();
    renderPanel(controller('plan-null-estimate'), {onClose});
    await userEvent.click(screen.getByRole('button', {name: '回画卷'}));
    expect(onClose).toHaveBeenCalled();
  });
});
