import {describe, expect, it} from 'vitest';
import {OFFLINE_NOTICE, offerOfflineFor, offlineNarration, shouldFallbackOffline, toQilvKind} from './offlineFallback';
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
    expect(r.lines.some((l) => l.sourceIds.length > 0), '该场景应有带来源的台词').toBe(true);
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

describe('离线来源与在线同构：按来源 url 索引（I1-3）', () => {
  it('sources 的键就是来源卡的 url，sourceIds 引用的也是 url', () => {
    for (const sceneId of ['monkey', 'qh-gate', 'hz-bridge', 'hz-leifeng']) {
      const r = offlineNarration(sceneId);
      for (const [key, card] of Object.entries(r.sources)) expect(key).toBe(card.url);
      for (const l of r.lines) for (const id of l.sourceIds) expect(id).toMatch(/^https?:\/\//);
    }
  });

  it('离线来源不伪造作者与赞同数', () => {
    for (const card of Object.values(offlineNarration('monkey').sources)) {
      expect(card.voteUpCount).toBeNull();
      expect(card.authorName).toBeNull();
    }
  });
});

describe('何时自动切离线：只在连不上后端时（I1-4）', () => {
  it('网络层异常 / NETWORK_ERROR → 自动切离线', () => {
    expect(shouldFallbackOffline(new Error('network down'))).toBe(true);
    expect(shouldFallbackOffline(new QilvApiError('NETWORK_ERROR', 0))).toBe(true);
  });

  it('不是后端给出的响应（代理错误页 502/504、静态服务器 404）→ 自动切离线', () => {
    expect(shouldFallbackOffline(new QilvApiError('HTTP_502', 502))).toBe(true);
    expect(shouldFallbackOffline(new QilvApiError('HTTP_504', 504))).toBe(true);
    expect(shouldFallbackOffline(new QilvApiError('HTTP_404', 404))).toBe(true);
  });

  it('后端在线但没有奇旅接口（404 VALIDATION_ERROR「接口不存在」）→ 视为后端未部署，自动切离线', () => {
    expect(shouldFallbackOffline(new QilvApiError('VALIDATION_ERROR', 404, '接口不存在', {fromServer: true}))).toBe(true);
  });

  it.each([
    ['QUOTA_EXHAUSTED', 429],
    ['FEATURE_DISABLED', 403],
    ['UPSTREAM_UNAVAILABLE', 503],
    ['INTERNAL_ERROR', 500],
    ['AUTH_REQUIRED', 401],
    ['ACCESS_CODE_REQUIRED', 403],
  ])('后端业务错误 %s 不得自动切离线（不能把真实失败显示成成功的离线旅程）', (code, status) => {
    expect(shouldFallbackOffline(new QilvApiError(code, status, undefined, {fromServer: true}))).toBe(false);
  });

  it.each(['QUOTA_EXHAUSTED', 'FEATURE_DISABLED', 'UPSTREAM_UNAVAILABLE', 'ACCESS_CODE_REQUIRED', 'AUTH_REQUIRED'])(
    '%s：可以“提供”离线演示，由用户自己选择',
    (code) => {
      expect(offerOfflineFor(new QilvApiError(code, 403, undefined, {fromServer: true}))).toBe(true);
    },
  );

  it('参数错误、未知城市、游标过期、已到达：既不自动切也不提供离线', () => {
    for (const [code, status] of [
      ['VALIDATION_ERROR', 400],
      ['QILV_UNKNOWN_CITY', 404],
      ['EVENT_CURSOR_EXPIRED', 409],
      ['QILV_JOURNEY_ARRIVED', 409],
    ] as const) {
      const e = new QilvApiError(code, status, undefined, {fromServer: true});
      expect(shouldFallbackOffline(e), code).toBe(false);
      expect(offerOfflineFor(e), code).toBe(false);
    }
  });
});
