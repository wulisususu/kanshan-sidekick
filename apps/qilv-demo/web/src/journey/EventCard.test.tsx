import {describe, expect, it, vi} from 'vitest';
import {fireEvent, render, screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {EventCard} from './EventCard';
import type {QilvEventData} from '../api/types';

const base: QilvEventData = {
  eventId: 'ev_1',
  theme: 'condition',
  narrative: [{text: '路边忽然下起雨。', kind: 'story', sourceIds: ['https://www.zhihu.com/answer/1']}],
  options: [
    {optionId: 'opt_a', label: '找地方躲雨'},
    {optionId: 'opt_b', label: '冒雨继续'},
  ],
  sources: [
    {title: '骑行杭州见闻', url: 'https://www.zhihu.com/answer/1', authorName: null, voteUpCount: null, excerpt: null, capturedAt: null},
  ],
};

const noop = () => {};
const renderCard = (over: Partial<QilvEventData> = {}, props: Partial<Parameters<typeof EventCard>[0]> = {}) =>
  render(
    <EventCard
      event={{...base, ...over}}
      onChoose={props.onChoose ?? noop}
      onReplyText={props.onReplyText ?? noop}
      onSkip={props.onSkip ?? noop}
      onFastForward={props.onFastForward ?? noop}
      offlineNotice={props.offlineNotice}
      busy={props.busy}
    />,
  );

describe('EventCard 叙事与溯源', () => {
  it('逐句渲染叙事', () => {
    renderCard({
      narrative: [
        {text: '第一句。', kind: 'story', sourceIds: []},
        {text: '第二句。', kind: 'fact', sourceIds: []},
      ],
    });
    expect(screen.getByText('第一句。')).toBeTruthy();
    expect(screen.getByText('第二句。')).toBeTruthy();
  });

  it('有来源的句子挂出可点开的来源角标', () => {
    renderCard();
    const link = screen.getByRole('link', {name: /骑行杭州见闻/});
    expect(link.getAttribute('href')).toBe('https://www.zhihu.com/answer/1');
  });

  it('sourceId 按来源 url 解析；找不到对应来源卡时不渲染任何链接，标明“来源缺失”（I1-3）', () => {
    renderCard({narrative: [{text: '据说这里有座桥。', kind: 'story', sourceIds: ['https://www.zhihu.com/answer/404']}]});
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByTestId('source-missing').textContent).toContain('来源缺失');
  });

  it('旧式下标引用（s0）不会被误解析成第一张来源卡', () => {
    renderCard({narrative: [{text: '一句话。', kind: 'story', sourceIds: ['s0']}]});
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('staged 句子显示「情境演绎」且不显示来源角标', () => {
    renderCard({
      narrative: [{text: '天忽然暗下来。', kind: 'staged', sourceIds: []}],
    });
    expect(screen.getByTestId('staged-badge').textContent).toBe('情境演绎');
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('混合叙事里只有 staged 那句带角标', () => {
    renderCard({
      narrative: [
        {text: '天忽然暗下来。', kind: 'staged', sourceIds: []},
        {text: '有人说这段路雨天打滑。', kind: 'story', sourceIds: ['https://www.zhihu.com/answer/1']},
      ],
    });
    expect(screen.getAllByTestId('staged-badge')).toHaveLength(1);
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('显示事件主题', () => {
    renderCard({theme: 'food'});
    expect(screen.getByText('美食')).toBeTruthy();
  });
});

describe('EventCard 回应方式', () => {
  it('有选项时渲染选项按钮并回传 optionId', async () => {
    const onChoose = vi.fn();
    renderCard({}, {onChoose});
    await userEvent.click(screen.getByRole('button', {name: '找地方躲雨'}));
    expect(onChoose).toHaveBeenCalledWith('opt_a');
  });

  it('options 为空时自动切换为自由文字输入', async () => {
    const onReplyText = vi.fn();
    renderCard({options: []}, {onReplyText});
    const input = screen.getByLabelText('自由回应');
    await userEvent.type(input, '我想先歇会儿');
    await userEvent.click(screen.getByRole('button', {name: '回应'}));
    expect(onReplyText).toHaveBeenCalledWith('我想先歇会儿');
  });

  it('自由输入按 Enter 也能提交', async () => {
    const onReplyText = vi.fn();
    renderCard({options: []}, {onReplyText});
    const input = screen.getByLabelText('自由回应');
    await userEvent.type(input, '继续走{Enter}');
    expect(onReplyText).toHaveBeenCalledWith('继续走');
  });

  it('空白输入不会提交', async () => {
    const onReplyText = vi.fn();
    renderCard({options: []}, {onReplyText});
    await userEvent.type(screen.getByLabelText('自由回应'), '   ');
    fireEvent.keyDown(screen.getByLabelText('自由回应'), {key: 'Enter'});
    expect(onReplyText).not.toHaveBeenCalled();
  });

  it('busy 时所有操作禁用，防止连点重复提交', () => {
    renderCard({}, {busy: true});
    for (const b of screen.getAllByRole('button')) {
      expect((b as HTMLButtonElement).disabled).toBe(true);
    }
  });
});

describe('EventCard 跳过与快进', () => {
  it('跳过这段', async () => {
    const onSkip = vi.fn();
    renderCard({}, {onSkip});
    await userEvent.click(screen.getByRole('button', {name: '跳过这段'}));
    expect(onSkip).toHaveBeenCalled();
  });

  it('快进到达', async () => {
    const onFastForward = vi.fn();
    renderCard({}, {onFastForward});
    await userEvent.click(screen.getByRole('button', {name: '快进到达'}));
    expect(onFastForward).toHaveBeenCalled();
  });
});

describe('EventCard 离线标识', () => {
  it('离线脚本驱动时显式标注', () => {
    renderCard({}, {offlineNotice: '离线演示脚本（来源已人工核对，非实时检索）'});
    expect(screen.getByTestId('event-offline').textContent).toContain('非实时检索');
  });

  it('在线时不显示离线标识', () => {
    renderCard();
    expect(screen.queryByTestId('event-offline')).toBeNull();
  });
});
