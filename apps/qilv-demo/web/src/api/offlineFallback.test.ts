import {describe, expect, it} from 'vitest';
import {OFFLINE_NOTICE, offlineNarration, shouldFallbackOffline, toQilvKind} from './offlineFallback';
import {QilvApiError} from './types';

describe('离线脚本与契约同形', () => {
  it('能取出杭州断桥的讲解', () => {
    const r = offlineNarration('hz-bridge');
    expect(r.lines.length).toBeGreaterThanOrEqual(4);
    expect(r.lines.map((l) => l.index)).toEqual(r.lines.map((_, i) => i));
    expect(r.status).toBe('succeeded');
  });

  it('台词的 kind 都是契约枚举值', () => {
    const allowed = new Set(['fact', 'story', 'link', 'staged']);
    for (const sceneId of ['hz-bridge', 'hz-leifeng', 'monkey', 'qh-gate']) {
      for (const l of offlineNarration(sceneId).lines) {
        expect(allowed.has(l.kind), `${sceneId}/${l.index} kind=${l.kind}`).toBe(true);
      }
    }
  });

  it('sourceIds 都能在 sources 里解析', () => {
    const r = offlineNarration('hz-leifeng');
    for (const l of r.lines) {
      for (const id of l.sourceIds) {
        expect(r.sources[id], `来源 ${id} 应可解析`).toBeDefined();
      }
    }
  });

  it('资料不足的台词映射为 staged 且不带来源（契约纪律）', () => {
    expect(toQilvKind('unknown')).toBe('staged');
    // 雷峰塔的追问正是"口径有分歧"那条；场景台词里也不应出现带来源的 staged
    for (const sceneId of ['hz-bridge', 'hz-causeway', 'hz-ponds', 'hz-leifeng']) {
      for (const l of offlineNarration(sceneId).lines) {
        if (l.kind === 'staged') expect(l.sourceIds).toEqual([]);
      }
    }
  });

  it('官方与媒体口径映射为 fact', () => {
    expect(toQilvKind('official')).toBe('fact');
    expect(toQilvKind('media')).toBe('fact');
  });

  it('未知 kind 保守落到 staged，而不是冒充事实', () => {
    expect(toQilvKind('something-new')).toBe('staged');
  });

  it('离线结果带显式标识，不冒充实时检索', () => {
    const r = offlineNarration('hz-bridge');
    expect(r.offline).toBe(true);
    expect(r.notice).toBe(OFFLINE_NOTICE);
    expect(r.notice).toContain('非实时检索');
  });

  it('不存在的场景返回空而不是抛错', () => {
    const r = offlineNarration('no-such-scene');
    expect(r.lines).toEqual([]);
  });
});

describe('何时切离线', () => {
  it.each([
    ['UNAUTHORIZED', 401],
    ['QUOTA_EXHAUSTED', 429],
    ['FEATURE_DISABLED', 403],
    ['UPSTREAM_UNAVAILABLE', 503],
  ])('%s 应切离线', (code, status) => {
    expect(shouldFallbackOffline(new QilvApiError(code, status))).toBe(true);
  });

  it('网络层异常（无错误码）也切离线，别把演示卡住', () => {
    expect(shouldFallbackOffline(new Error('network down'))).toBe(true);
  });

  it('后端未部署时的 404 也切离线（真实演示环境就是这个状态）', () => {
    expect(shouldFallbackOffline(new QilvApiError('HTTP_404', 404))).toBe(true);
  });

  it('任何 5xx 都切离线', () => {
    expect(shouldFallbackOffline(new QilvApiError('HTTP_502', 502))).toBe(true);
    expect(shouldFallbackOffline(new QilvApiError('INTERNAL_ERROR', 500))).toBe(true);
  });

  it('400 参数错误不切离线——那是调用方自己的问题，应当暴露出来', () => {
    expect(shouldFallbackOffline(new QilvApiError('BAD_REQUEST', 400))).toBe(false);
  });

  it('游标过期不切离线——它应该去拉任务快照', () => {
    expect(shouldFallbackOffline(new QilvApiError('EVENT_CURSOR_EXPIRED', 409))).toBe(false);
  });

  it('旅程已到达不切离线——这是正常业务状态', () => {
    expect(shouldFallbackOffline(new QilvApiError('QILV_JOURNEY_ARRIVED', 409))).toBe(false);
  });
});
