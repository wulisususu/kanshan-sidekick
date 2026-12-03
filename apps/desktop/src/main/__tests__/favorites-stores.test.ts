import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DirectError, PersonalZhihuDirectClient } from '../favorites/direct-client';
import { LocalFavoritesStore } from '../favorites/local-store';
import { PersonalZhihuKeyStore } from '../favorites/personal-key-store';

/** 测试用的假密钥（不是任何真实凭证）。 */
const SECRET = 'test-personal-secret-0123456789abcdef';
const xor = (s: string) => Buffer.from(s, 'utf8').map((b) => b ^ 0x5a);
const cipher = (available = true) => ({
  available: () => available,
  encrypt: (s: string) => Buffer.from(xor(s)),
  decrypt: (b: Buffer) => Buffer.from(b.map((x) => x ^ 0x5a)).toString('utf8'),
});
const tmp = () => mkdtempSync(join(tmpdir(), 'kanshan-fav-'));

describe('PersonalZhihuKeyStore：个人 Access Secret 只在主进程', () => {
  it('加密落盘、能读回；文件里没有原文；状态只给末 4 位掩码', () => {
    const dir = tmp();
    const s = new PersonalZhihuKeyStore(dir, cipher());
    expect(s.save(SECRET, '2026-12-03T08:00:00Z')).toBe('encrypted');
    expect(readFileSync(join(dir, 'zhihu-personal-key.bin')).toString('utf8')).not.toContain(SECRET);
    const again = new PersonalZhihuKeyStore(dir, cipher());
    expect(again.reveal()).toBe(SECRET);
    const st = again.status();
    expect(st).toEqual({ configured: true, storage: 'encrypted', maskedHint: '••••cdef', verifiedAt: '2026-12-03T08:00:00Z', lastError: null });
    expect(JSON.stringify(st)).not.toContain(SECRET.slice(0, 12));
  });

  it('安全存储不可用：只留在内存、不写任何文件，并如实报告 session', () => {
    const dir = tmp();
    const s = new PersonalZhihuKeyStore(dir, cipher(false));
    expect(s.save(SECRET, 'now')).toBe('session');
    expect(readdirSync(dir)).toEqual([]);
    expect(s.status().storage).toBe('session');
    expect(new PersonalZhihuKeyStore(dir, cipher(false)).reveal()).toBeNull();
  });

  it('清除立即生效：删除加密文件和内存副本；格式不对拒绝且错误里没有密钥', () => {
    const dir = tmp();
    const s = new PersonalZhihuKeyStore(dir, cipher());
    s.save(SECRET, 'now');
    s.clear();
    expect(s.reveal()).toBeNull();
    expect(readdirSync(dir)).toEqual([]);
    expect(s.status()).toMatchObject({ configured: false, storage: 'none', maskedHint: null });
    try {
      s.save('short key', 'now');
      throw new Error('should throw');
    } catch (err) {
      expect(String(err)).not.toContain('short key');
    }
  });
});

type Call = { url: string; headers: Record<string, string> };
function fakeFetch(body: string | ((url: string) => string), status = 200) {
  const calls: Call[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, headers: init?.headers as Record<string, string> });
    return new Response(typeof body === 'function' ? body(url) : body, { status });
  };
  return { fetch, calls };
}

describe('PersonalZhihuDirectClient：与 Zhihu CLI 同源的本机直连', () => {
  const client = (f: ReturnType<typeof fakeFetch>, secret: string | null = SECRET) =>
    new PersonalZhihuDirectClient({ secret: () => secret, fetch: f.fetch, now: () => 1_765_000_000_000 });

  it('只带 Bearer + 秒级时间戳 + Content-Type，绝不带 X-OAuth-Token', async () => {
    const f = fakeFetch('{"Code":0,"Data":{"Items":[]}}');
    await client(f).recent(30);
    expect(f.calls[0].url).toBe('https://developer.zhihu.com/api/v1/user/collections?Limit=30');
    expect(f.calls[0].headers).toMatchObject({ Authorization: `Bearer ${SECRET}`, 'X-Request-Timestamp': '1765000000', 'Content-Type': 'application/json' });
    expect(Object.keys(f.calls[0].headers).map((k) => k.toLowerCase())).not.toContain('x-oauth-token');
  });

  it('64 位 UrlToken / NextOffset 无损解析', async () => {
    const f = fakeFetch((url) =>
      url.includes('favlists')
        ? '{"Code":0,"Data":{"Items":[{"UrlToken":9223372036854775807,"Title":"旅行","Url":"https://www.zhihu.com/collection/1","IsPublic":true}]}}'
        : '{"Code":0,"Data":{"Items":[{"Title":"南京","Url":"https://www.zhihu.com/question/1","LikeCount":12,"CommentCount":3,"Favlists":[{"UrlToken":9007199254740993,"Title":"旅行"}]}],"Paging":{"IsEnd":false,"NextOffset":9007199254740995,"Totals":40}}}',
    );
    const c = client(f);
    expect((await c.favlists())[0].favlistId).toBe('9223372036854775807');
    const page = await c.favlistItems('9223372036854775807', null);
    expect(page).toMatchObject({ isEnd: false, nextOffset: '9007199254740995', total: 40 });
    expect(page.items[0].favlists[0].favlistId).toBe('9007199254740993');
    expect(f.calls[1].url).toContain('FavlistUrlToken=9223372036854775807&Offset=0');
  });

  it.each<[string, string, number, DirectError['code']]>([
    ['20001 鉴权失败', '{"Code":20001,"Message":"bad secret"}', 200, 'AUTH'],
    ['30001 限流', '{"Code":30001}', 200, 'RATE_LIMITED'],
    ['30002 配额', '{"Code":"30002"}', 200, 'QUOTA'],
    ['HTTP 401 非 JSON', 'unauthorized', 401, 'AUTH'],
    ['坏 JSON', '<html>', 200, 'INVALID'],
  ])('%s → %s，错误文本不含密钥与上游原文', async (_n, body, status, code) => {
    const f = fakeFetch(body, status);
    const err = await client(f).recent().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DirectError);
    expect((err as DirectError).code).toBe(code);
    expect(String((err as Error).message)).not.toContain(SECRET);
    expect(String((err as Error).message)).not.toContain('bad secret');
  });

  it('还有下一页却没有合法 NextOffset 是协议错误，不猜偏移', async () => {
    const f = fakeFetch('{"Code":0,"Data":{"Items":[],"Paging":{"IsEnd":false}}}');
    await expect(client(f).favlistItems('1', null)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('保存前验证：近期收藏取 1 条，空列表也算通过；没配置时不发请求', async () => {
    const f = fakeFetch('{"Code":0,"Data":{"Items":null}}');
    await expect(client(f, null).verify(SECRET)).resolves.toBeUndefined();
    expect(f.calls[0].url).toContain('/api/v1/user/collections?Limit=1');
    const none = fakeFetch('{}');
    await expect(client(none, null).recent()).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    expect(none.calls).toHaveLength(0);
  });

  it('知乎搜索：只留知乎链接、去 utm、去标题后缀与标签', async () => {
    const f = fakeFetch(
      JSON.stringify({
        Code: 0,
        Data: {
          Items: [
            { Title: '<em>南京</em>小众路线 - 知乎', Url: 'https://www.zhihu.com/question/2/answer/3?utm_source=x', ContentText: '避开人潮', AuthorName: '答主', VoteUpCount: 88 },
            { Title: '外站', Url: 'https://example.com/a' },
          ],
        },
      }),
    );
    const items = await client(f).search('南京 小众', 3);
    expect(items).toEqual([{ title: '南京小众路线', url: 'https://www.zhihu.com/question/2/answer/3', authorName: '答主', voteUpCount: 88, excerpt: '避开人潮' }]);
    expect(f.calls[0].url).toContain('/api/v1/content/zhihu_search?Query=');
  });
});

describe('LocalFavoritesStore：看山本地收藏', () => {
  it('新增、按规范化 URL 去重（重复收藏挪到最前）、删除', () => {
    const dir = tmp();
    let t = 1_000;
    const s = new LocalFavoritesStore(dir, cipher(), () => (t += 1000));
    expect(s.add({ title: '南京攻略', url: 'https://zhihu.com/question/1?utm=x' })).toMatchObject({ ok: true, persistent: true });
    s.add({ title: '装修', url: 'https://www.zhihu.com/question/2' });
    const again = s.add({ title: '南京攻略（新标题）', url: 'https://www.zhihu.com/question/1/', summary: '补上摘要' });
    expect(again.ok).toBe(true);
    expect(s.list().map((i) => i.title)).toEqual(['南京攻略（新标题）', '装修']);
    expect(s.list()[0].summary).toBe('补上摘要');
    expect(readFileSync(join(dir, 'local-favorites.bin')).toString('utf8')).not.toContain('南京');
    expect(new LocalFavoritesStore(dir, cipher()).list()).toHaveLength(2);
    expect(s.remove(s.list()[1].localId!)).toBe(true);
    expect(s.remove('https://www.zhihu.com/question/1')).toBe(true);
    expect(s.list()).toEqual([]);
  });

  it('主题收藏（只有标题）也能记；非知乎链接拒绝', () => {
    const s = new LocalFavoritesStore(tmp(), cipher());
    expect(s.add({ title: '想研究一下 AI 编程', url: '' })).toMatchObject({ ok: true });
    expect(s.add({ title: '外站', url: 'https://example.com/x' })).toEqual({ ok: false, message: '只能收藏知乎官方 https 链接' });
    expect(s.add({ title: '  ', url: '' }).ok).toBe(false);
  });

  it('上限 200 条，裁掉最旧的；安全存储不可用时只在内存', () => {
    const dir = tmp();
    const s = new LocalFavoritesStore(dir, cipher(false));
    for (let i = 0; i < 205; i++) s.add({ title: `第 ${i} 条`, url: `https://www.zhihu.com/question/${i}` });
    expect(s.list()).toHaveLength(200);
    expect(s.list()[0].title).toBe('第 204 条');
    expect(s.list().some((i) => i.title === '第 0 条')).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
    expect(s.persistent()).toBe(false);
  });

  it('迁移「稍后看」里的知乎链接，不重复迁移', () => {
    const s = new LocalFavoritesStore(tmp(), cipher());
    const cards = [{ title: 'A', url: 'https://www.zhihu.com/question/7' }, { title: '外站', url: 'https://x.com' }, { title: 'B', url: 'https://www.zhihu.com/question/8' }];
    expect(s.importLater(cards)).toBe(2);
    expect(s.importLater(cards)).toBe(0);
    expect(s.list().map((i) => i.title)).toEqual(['A', 'B']);
  });
});
