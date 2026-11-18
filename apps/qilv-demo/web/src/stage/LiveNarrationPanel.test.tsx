import {describe, expect, it} from 'vitest';
import {render, screen, waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {LiveNarrationPanel} from './LiveNarrationPanel';
import {LiveNarrationStore} from './liveNarration';
import {QilvApiClient} from '../api/QilvApiClient';
import {MOCK_SOURCES, createMockTransport, type ScenarioKind} from '../api/mockTransport';

const store = (kind: ScenarioKind) => new LiveNarrationStore({client: new QilvApiClient(createMockTransport({kind}), {reconnectDelayMs: 0})});

describe('LiveNarrationPanel', () => {
  it('点击后逐句显示实时讲解，句子带类型标签与可点开的来源，只有文字没有配音', async () => {
    render(<LiveNarrationPanel store={store('narrate-ok')} sceneId="hz-bridge" supported serviceLabel="Mock 后端（［示意］数据）" />);
    await userEvent.click(screen.getByRole('button', {name: '让看山查查知乎'}));
    await waitFor(() => expect(screen.getByTestId('live-status').dataset.status).toBe('succeeded'));
    const lines = screen.getAllByTestId('live-line');
    expect(lines).toHaveLength(3);
    expect(lines[1].textContent).toContain('官方口径');
    expect(lines[2].textContent).toContain('网友经历');
    const link = screen.getAllByRole('link', {name: /断桥残雪介绍/})[0];
    expect(link.getAttribute('href')).toBe(MOCK_SOURCES[0].url);
    expect(screen.getByTestId('live-badge').textContent).toContain('Mock');
    expect(screen.getByText(/文字讲解，没有配音/)).toBeTruthy();
    expect(document.querySelector('audio')).toBeNull();
  });

  it('作者缺失显示为匿名用户，赞同数缺失不显示数字', async () => {
    render(<LiveNarrationPanel store={store('narrate-ok')} sceneId="hz-bridge" supported />);
    await userEvent.click(screen.getByRole('button', {name: '让看山查查知乎'}));
    await waitFor(() => expect(screen.getAllByTestId('live-source')).toHaveLength(2));
    expect(screen.getAllByTestId('live-source')[0].textContent).toContain('匿名用户');
    expect(screen.getAllByTestId('live-source')[0].textContent).not.toMatch(/\d+ 赞同/);
  });

  it('失败如实显示并可重试', async () => {
    render(<LiveNarrationPanel store={store('task-error')} sceneId="monkey" supported />);
    await userEvent.click(screen.getByRole('button', {name: '让看山查查知乎'}));
    await waitFor(() => expect(screen.getByTestId('live-status').dataset.status).toBe('failed'));
    expect(screen.getByRole('alert').textContent).toContain('不可用');
    expect(screen.getByRole('button', {name: '重新查一次'})).toBeTruthy();
  });

  it('目录里声明不支持实时讲解的场景：不提供按钮', () => {
    render(<LiveNarrationPanel store={store('narrate-ok')} sceneId="x" supported={false} />);
    expect(screen.queryByRole('button', {name: '让看山查查知乎'})).toBeNull();
    expect(screen.getByText(/暂不支持实时讲解/)).toBeTruthy();
  });
});
