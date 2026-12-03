import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { MockApiClient } from '../../../tests/fixtures/mock-client';
import { isAttemptId, isBindOpenUrl, isFavlistId, isOffset, panelOpen } from '../validate';

describe('绑定入口地址校验（主进程只打开这一种地址）', () => {
  it('只接受 https（或本机回环 http）、固定路径、只带一次性 k', () => {
    const k = 'a'.repeat(43);
    expect(isBindOpenUrl(`https://kanshan.example.com/api/v1/zhihu/oauth/begin?k=${k}`)).toBe(true);
    expect(isBindOpenUrl(`https://kanshan.example.com/proxy/api/v1/zhihu/oauth/begin?k=${k}`)).toBe(true);
    expect(isBindOpenUrl(`http://127.0.0.1:8788/api/v1/zhihu/oauth/begin?k=${k}`)).toBe(true);
    for (const bad of [
      `http://kanshan.example.com/api/v1/zhihu/oauth/begin?k=${k}`,
      `https://openapi.zhihu.com/authorize?k=${k}`,
      `https://kanshan.example.com/api/v1/zhihu/oauth/begin?k=${k}&redirect=https://evil.com`,
      `https://kanshan.example.com/api/v1/zhihu/oauth/begin?k=short`,
      `https://u:p@kanshan.example.com/api/v1/zhihu/oauth/begin?k=${k}`,
      `file:///api/v1/zhihu/oauth/begin?k=${k}`,
      `javascript:alert(1)//api/v1/zhihu/oauth/begin?k=${k}`,
      42,
    ]) {
      expect(isBindOpenUrl(bad), String(bad)).toBe(false);
    }
  });

  it('确认 / 分页参数校验', () => {
    expect(isAttemptId('zat_abcdefgh12345678')).toBe(true);
    expect(isAttemptId('zat_../../')).toBe(false);
    expect(isFavlistId('1234567890123456789')).toBe(true);
    expect(isFavlistId('12a')).toBe(false);
    expect(isOffset(null)).toBe(true);
    expect(isOffset('40')).toBe(true);
    expect(isOffset('-1')).toBe(false);
    expect(panelOpen({ route: 'favorites' })).toMatchObject({ route: 'favorites' });
  });
});

describe('演示模式的知乎账号与收藏', () => {
  const spec = parse(readFileSync(resolve('../../contracts/openapi.yaml'), 'utf8'));
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats(ajv);
  ajv.addSchema(spec, 'contract');
  const check = (schema: string, value: unknown) => {
    const v = ajv.compile({ $ref: `contract#/components/schemas/${schema}` });
    expect(v(value), `${schema}: ${JSON.stringify(v.errors)}`).toBe(true);
  };

  it('发起 → 待确认 → 确认 → 浏览示意收藏；全部符合契约且标为 mock', async () => {
    const c = new MockApiClient({ scenario: () => null, timeScale: 0 });
    const s = await c.ensureSession();
    expect(s.ok && s.data.features.oauth).toBe(true);
    const a0 = await c.zhihuAccount();
    expect(a0.ok && a0.data.status).toBe('unbound');
    const notYet = await c.zhihuFavlists();
    expect(!notYet.ok && notYet.error.code).toBe('ZHIHU_NOT_BOUND');

    const bind = await c.zhihuBind();
    if (!bind.ok) throw new Error('bind failed');
    check('ZhihuBindStart', bind.data);
    expect(isBindOpenUrl(bind.data.openUrl)).toBe(true);
    const waiting = await c.zhihuAccount();
    if (!waiting.ok) throw new Error();
    check('ZhihuAccountData', waiting.data);
    expect(waiting.data).toMatchObject({ status: 'awaiting_confirm', account: { name: '［示意］演示账号' } });

    const ok = await c.zhihuConfirm(bind.data.attemptId, true);
    if (!ok.ok) throw new Error();
    check('ZhihuAccountData', ok.data);
    expect(ok.data.status).toBe('bound');

    const lists = await c.zhihuFavlists();
    if (!lists.ok) throw new Error();
    check('ZhihuFavlistsData', lists.data);
    expect(lists.meta.dataMode).toBe('mock');
    const items = await c.zhihuFavlistItems(lists.data.items[0]!.favlistId, null);
    if (!items.ok) throw new Error();
    check('ZhihuFavItemsData', items.data);
    expect(items.data.items.every((i) => i.title.startsWith('［示意］'))).toBe(true);
    const recent = await c.zhihuRecent();
    if (!recent.ok) throw new Error();
    check('ZhihuFavItemsData', recent.data);

    const off = await c.zhihuUnbind();
    expect(off.ok && off.data.status).toBe('unbound');
  });

  it('共享示意数据都带［示意］标记', () => {
    const fx = JSON.parse(readFileSync(resolve('../../contracts/mock/fixtures/zhihu-favorites.json'), 'utf8'));
    expect(fx.meta.dataMode).toBe('mock');
    expect(fx.account.name.startsWith('［示意］')).toBe(true);
    for (const f of fx.favlists) {
      expect(f.title.startsWith('［示意］')).toBe(true);
      check('ZhihuFavlist', f);
    }
    for (const i of fx.items) {
      expect(i.title.startsWith('［示意］')).toBe(true);
      check('ZhihuFavItem', i);
    }
  });
});
