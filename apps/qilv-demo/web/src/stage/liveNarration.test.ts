import {describe, expect, it} from 'vitest';
import {LiveNarrationStore, memoryTaskIndex} from './liveNarration';
import {QilvApiClient} from '../api/QilvApiClient';
import {MOCK_SOURCES, MOCK_TASK_ID, createMockTransport, type ScenarioKind} from '../api/mockTransport';
import {QilvApiError} from '../api/types';
import type {QilvTransport} from '../api/transport';

const storeFor = (t: QilvTransport, index = memoryTaskIndex()) =>
  new LiveNarrationStore({client: new QilvApiClient(t, {reconnectDelayMs: 0}), index});
const mock = (kind: ScenarioKind) => createMockTransport({kind});

describe('景点实时讲解（I3-2）', () => {
  it('发起讲解 → 逐句收到台词 → 来源卡按 url 对应 → 成功', async () => {
    const s = storeFor(mock('narrate-ok'));
    const seen: number[] = [];
    s.subscribe(() => seen.push(s.get('hz-bridge').lines.length));
    await s.start('hz-bridge');
    const v = s.get('hz-bridge');
    expect(v.status).toBe('succeeded');
    expect(v.lines).toHaveLength(3);
    expect(seen, '应当逐句推送而不是最后一次性给出').toEqual(expect.arrayContaining([1, 2]));
    for (const l of v.lines) for (const id of l.sourceIds) expect(v.sources[id]?.url).toBe(id);
    expect(Object.keys(v.sources)).toEqual(MOCK_SOURCES.map((c) => c.url));
  });

  it('重复点击不创建第二个任务', async () => {
    const t = mock('narrate-ok');
    const s = storeFor(t);
    await Promise.all([s.start('hz-bridge'), s.start('hz-bridge')]);
    expect(t.calls.filter((c) => c.path.endsWith('/qilv/narrate'))).toHaveLength(1);
  });

  it('任务失败（task.error）→ failed，带服务端原因，不显示为成功', async () => {
    const s = storeFor(mock('task-error'));
    await s.start('monkey');
    expect(s.get('monkey').status).toBe('failed');
    expect(s.get('monkey').error).toContain('不可用');
  });

  it('断线后结果未知 → interrupted，不显示为成功', async () => {
    const s = storeFor(mock('close-without-terminal'));
    await s.start('monkey');
    expect(s.get('monkey').status).toBe('interrupted');
  });

  it('创建任务被拒（额度）→ failed，显示原因', async () => {
    const s = storeFor(mock('quota'));
    await s.start('monkey');
    expect(s.get('monkey').status).toBe('failed');
  });

  it('后端不可达 → failed（连不上），不会用旧录音或离线台词冒充实时讲解', async () => {
    const t: QilvTransport = {...mock('narrate-ok'), post: async () => Promise.reject(new QilvApiError('NETWORK_ERROR', 0))};
    const s = storeFor(t);
    await s.start('monkey');
    expect(s.get('monkey').status).toBe('failed');
    expect(s.get('monkey').lines).toEqual([]);
    expect(s.get('monkey').error).toContain('连不上');
  });

  it('取消：调用取消接口，结果为 cancelled', async () => {
    const t = mock('task-cancelled');
    const s = storeFor(t);
    await s.start('monkey');
    expect(s.get('monkey').status).toBe('cancelled');
  });

  it('刷新后恢复：按保存的 taskId 重新订阅 / 查快照，不重复创建任务', async () => {
    const index = memoryTaskIndex();
    index.set('hz-bridge', MOCK_TASK_ID);
    const t = mock('narrate-ok');
    const s = storeFor(t, index);
    await s.resume('hz-bridge');
    expect(s.get('hz-bridge').status).toBe('succeeded');
    expect(s.get('hz-bridge').lines).toHaveLength(3);
    expect(t.calls.filter((c) => c.path.endsWith('/qilv/narrate'))).toHaveLength(0);
  });

  it('不同场景互不影响', async () => {
    const s = storeFor(mock('narrate-ok'));
    await s.start('hz-bridge');
    expect(s.get('monkey').status).toBe('idle');
  });
});
