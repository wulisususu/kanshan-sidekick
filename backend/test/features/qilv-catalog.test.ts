/**
 * 城市目录（AI-6 I2）：结构（JSON Schema）、跨字段一致性、生成文件新鲜度，
 * 以及“新增城市只改配置”——用一个只存在于测试里的虚拟城市跑通讲解与旅程。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import Ajv2020 from 'ajv/dist/2020.js';
import { afterEach, describe, expect, it } from 'vitest';
import { makeApp, newSession, waitForTask, type TestSession } from '../helpers.js';
import { FakeModel, FakeZhihu, searchItem } from '../fakes.js';
import { QILV_CATALOG_DATA } from '../../src/features/qilv/catalog.generated.js';
import { createQilvCatalog, type QilvCatalogData } from '../../src/features/qilv/catalog.js';

const ROOT = resolve(import.meta.dirname, '../../..');
const readJson = (p: string) => JSON.parse(readFileSync(resolve(ROOT, p), 'utf8')) as Record<string, any>;
const node = (script: string, ...args: string[]) => execFileSync(process.execPath, [resolve(ROOT, script), ...args], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' });

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('城市目录：结构与一致性', () => {
  it('catalog.json 通过 catalog.schema.json（Ajv 2020）', () => {
    const ajv = new (Ajv2020 as unknown as typeof Ajv2020.default)({ allErrors: true, strict: false });
    const validate = ajv.compile(readJson('contracts/qilv/catalog.schema.json'));
    const ok = validate(readJson('contracts/qilv/catalog.json'));
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  it('跨字段校验通过；生成文件与目录一致（--check）', () => {
    expect(node('scripts/qilv/validate-catalog.mjs')).toContain('校验通过');
    expect(node('scripts/qilv/sync-catalog.mjs', '--check')).toContain('一致');
  });

  it('后端注册表来自目录：前端 content.json 的 15 个场景全部登记，含杭州四景', () => {
    const content = readJson('apps/qilv-demo/web/src/content.json');
    const ids = QILV_CATALOG_DATA.scenes.map((s) => s.id).sort();
    expect(ids).toEqual(Object.keys(content.scenes).sort());
    for (const id of ['hz-bridge', 'hz-causeway', 'hz-ponds', 'hz-leifeng']) {
      const s = QILV_CATALOG_DATA.scenes.find((x) => x.id === id)!;
      expect(s.cityId).toBe('hangzhou');
      expect(s.searchKeywords.length).toBeGreaterThan(0);
    }
  });

  it('后端视图不含画卷坐标与素材路径（前后端数据分离）', () => {
    const text = JSON.stringify(QILV_CATALOG_DATA);
    expect(text).not.toContain('landmark');
    expect(text).not.toContain('"x"');
  });
});

describe('城市目录：校验器能拦住的错误', () => {
  type V = (c: unknown, content: unknown) => { errors: string[] };
  const load = async (): Promise<V> => (await import(resolve(ROOT, 'scripts/qilv/lib.mjs'))).validateCatalog as V;
  const base = () => ({ catalog: readJson('contracts/qilv/catalog.json'), content: readJson('apps/qilv-demo/web/src/content.json') });

  it.each([
    ['城市 id 重复', (c: any) => c.catalog.cities.push({ ...c.catalog.cities[0] }), '城市 id 重复'],
    ['场景 id 重复', (c: any) => c.catalog.scenes.push({ ...c.catalog.scenes[0] }), '场景 id 重复'],
    ['沙盘坐标越界', (c: any) => (c.catalog.cities[0].sandbox.x = 1.5), '0–1'],
    ['经纬度不合法', (c: any) => (c.catalog.cities[0].geo.lat = 120), '经纬度'],
    ['路线引用不存在的城市', (c: any) => c.catalog.routes.push({ from: 'nanjing', to: 'nowhere', curve: 0 }), '不存在的城市'],
    ['open 城市没有章节', (c: any) => (c.catalog.cities[1].chapters = []), '没有任何章节'],
    ['章节起点不存在', (c: any) => (c.content.chapters[0].start = 'ghost'), '起点场景'],
    ['场景归属与章节城市不一致', (c: any) => (c.catalog.scenes.find((s: any) => s.id === 'panda').cityId = 'hangzhou'), '属于 hangzhou'],
    ['选项指向不存在的场景', (c: any) => c.content.scenes.monkey.choices.push({ label: 'x', to: 'ghost', transition: 't' }), '不存在的场景 ghost'],
    ['章节无法抵达结束节点', (c: any) => (c.content.scenes.hornbill.choices = [{ label: '回去', to: 'monkey', transition: 't' }]), '无法抵达结束节点'],
    ['实时讲解没有关键词', (c: any) => (c.catalog.scenes[0].searchKeywords = []), 'searchKeywords 为空'],
    ['别名冲突', (c: any) => c.catalog.cities[1].aliases.push('nj'), '同时属于'],
    ['content 场景未登记', (c: any) => (c.catalog.scenes = c.catalog.scenes.filter((s: any) => s.id !== 'hz-ponds')), '没有登记'],
  ])('%s', async (_name, mutate, expected) => {
    const validateCatalog = await load();
    const c = base();
    mutate(c);
    const { errors } = validateCatalog(c.catalog, c.content);
    expect(errors.join('\n')).toContain(expected);
  });

  it('显式 liveNarration=false 时允许没有关键词', async () => {
    const validateCatalog = await load();
    const c = base();
    c.catalog.scenes[0].liveNarration = false;
    c.catalog.scenes[0].searchKeywords = [];
    expect(validateCatalog(c.catalog, c.content).errors).toEqual([]);
  });
});

/** 只存在于测试里的虚拟城市：目录 + 一个场景，不改任何路由 / 引擎 / 表结构 */
const testville = (): QilvCatalogData => ({
  ...QILV_CATALOG_DATA,
  cities: [...QILV_CATALOG_DATA.cities, { id: 'testville', name: '测试城', aliases: ['tv'], status: 'open', lat: 31.3, lng: 120.6 }],
  scenes: [
    ...QILV_CATALOG_DATA.scenes,
    { id: 'tv-gate', cityId: 'testville', name: '测试城门', liveNarration: true, searchKeywords: ['测试城 城门 体验'] },
    { id: 'tv-quiet', cityId: 'testville', name: '安静角落', liveNarration: false, searchKeywords: [] },
  ],
});

const post = (s: TestSession, url: string, payload: object) => app!.inject({ method: 'POST', url: `/api/v1${url}`, headers: s.auth, payload });

describe('低代码扩展：虚拟城市只靠目录接入（I2 验收）', () => {
  it('mock 服务：南京 → 测试城 规划、事件、回应、到达全部可用', async () => {
    app = await makeApp({}, { qilvCatalog: testville() });
    const s = await newSession(app);
    const plan = await post(s, '/qilv/journey/plan', { origin: '南京', destination: 'tv', transport: '骑行' });
    expect(plan.statusCode, plan.body).toBe(200);
    expect(plan.json().data.waypoints.at(-1).name).toBe('［示意］测试城');
    const journeyId = plan.json().data.journeyId;
    const ev = await post(s, '/qilv/journey/event', { journeyId, legIndex: 0 });
    expect(ev.statusCode).toBe(202);
    const snap = await waitForTask(app, s, ev.json().data.taskId, (t) => t.status === 'succeeded');
    const r = await post(s, '/qilv/journey/reply', { journeyId, eventId: snap.qilvEvent.eventId, choiceId: snap.qilvEvent.options[0].optionId });
    expect(r.statusCode).toBe(200);
    expect((await post(s, '/qilv/journey/arrive', { journeyId })).statusCode).toBe(200);
  });

  it('live 讲解：虚拟城市的场景按目录里的关键词检索，提示词带上它的城市名', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem({ url: 'https://www.zhihu.com/question/9/answer/99', contentText: '［测试替身］城门很好看。' })];
    const model = new FakeModel();
    model.json = JSON.stringify({ lines: [{ text: '城门很好看。', kind: 'story', sourceIds: ['https://www.zhihu.com/question/9/answer/99'] }] });
    const prompts: string[] = [];
    const chat = model.chatJson.bind(model);
    model.chatJson = async (o) => {
      prompts.push(JSON.stringify(o));
      return chat(o);
    };
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model, qilvCatalog: testville() });
    const s = await newSession(app);
    const res = await post(s, '/qilv/narrate', { sceneId: 'tv-gate' });
    expect(res.statusCode, res.body).toBe(202);
    await waitForTask(app, s, res.json().data.taskId, (t) => t.status === 'succeeded');
    expect(zhihu.searchQueries[0]).toBe('测试城 城门 体验');
    expect(prompts.join('')).toContain('测试城');
    expect(prompts.join('')).not.toContain('（南京）');
  });

  it('显式不支持实时讲解的场景 → 400，且不调用知乎', async () => {
    const zhihu = new FakeZhihu();
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model: new FakeModel(), qilvCatalog: testville() });
    const s = await newSession(app);
    const res = await post(s, '/qilv/narrate', { sceneId: 'tv-quiet' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details).toEqual([{ field: 'sceneId', reason: 'live_narration_unsupported' }]);
    expect(zhihu.searchQueries).toHaveLength(0);
  });

  it('不在目录里的城市仍是 QILV_UNKNOWN_CITY；默认目录不受虚拟城市影响', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const res = await post(s, '/qilv/journey/plan', { origin: '南京', destination: '测试城', transport: '骑行' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('QILV_UNKNOWN_CITY');
  });

  it('杭州场景现在可以发起讲解（此前后端注册表缺失）', async () => {
    app = await makeApp();
    const s = await newSession(app);
    expect((await post(s, '/qilv/narrate', { sceneId: 'hz-bridge' })).statusCode).toBe(202);
  });
});

describe('新增城市的完整工作流（只改目录 + 剧情，生成到临时目录，不碰业务代码）', () => {
  it('校验 → 同步 → 前后端生成文件都带上新城市；缺章节时同步拒绝生成', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qilv-city-'));
    const catalog = readJson('contracts/qilv/catalog.json');
    const content = readJson('apps/qilv-demo/web/src/content.json');
    catalog.cities.push({
      id: 'testville', name: '测试城', aliases: ['tv'], status: 'open', geo: { lat: 31.3, lng: 120.6 },
      sandbox: { x: 0.3, y: 0.3, landmark: '/sandbox/city-testville.png', placeholderMotif: 'lantern', tagline: '测试用', intro: '只在测试里存在。' },
      chapters: ['TV-01'],
    });
    catalog.scenes.push({ id: 'tv-gate', cityId: 'testville', name: '测试城门', liveNarration: true, searchKeywords: ['测试城 城门 体验'] });
    catalog.routes.push({ from: 'testville', to: 'nanjing', curve: 0.2 });
    const paths = { catalog: join(dir, 'catalog.json'), content: join(dir, 'content.json'), front: join(dir, 'front.ts'), back: join(dir, 'back.ts') };
    writeFileSync(paths.catalog, JSON.stringify(catalog));

    // 剧情还没写：校验与同步都必须拒绝
    writeFileSync(paths.content, JSON.stringify(content));
    expect(() => node('scripts/qilv/sync-catalog.mjs', '--catalog', paths.catalog, '--content', paths.content, '--front-out', paths.front, '--back-out', paths.back)).toThrow();
    expect(existsSync(paths.front)).toBe(false);

    // 补上剧情（一个章节、一个结束场景）后通过
    content.chapters.push({ id: 'TV-01', city: '测试城', title: '测试章', question: '?', kicker: '测试', start: 'tv-gate', postcard: { image: 'x.png', msg: '' }, zhihu: { status: '', note: '', links: [] } });
    content.scenes['tv-gate'] = { name: '测试城门', image: 'x.png', objectPosition: 'center', pet: 'left', lines: [{ id: 'l1', kind: 'story', text: '［测试］到了。' }], followups: [], choices: [] };
    writeFileSync(paths.content, JSON.stringify(content));
    expect(node('scripts/qilv/validate-catalog.mjs', '--catalog', paths.catalog, '--content', paths.content)).toContain('校验通过');
    node('scripts/qilv/sync-catalog.mjs', '--catalog', paths.catalog, '--content', paths.content, '--front-out', paths.front, '--back-out', paths.back);
    expect(readFileSync(paths.front, 'utf8')).toContain('"testville"');
    expect(readFileSync(paths.back, 'utf8')).toContain('测试城 城门 体验');
    // 仓库里的生成文件没有被改动
    expect(node('scripts/qilv/sync-catalog.mjs', '--check')).toContain('一致');
  });
});

describe('目录查询', () => {
  const cat = createQilvCatalog(QILV_CATALOG_DATA);
  it('城市名解析：名称、id、别名，大小写与［示意］前缀不敏感', () => {
    expect(cat.resolveCity('南京')?.id).toBe('nanjing');
    expect(cat.resolveCity(' HZ ')?.id).toBe('hangzhou');
    expect(cat.resolveCity('［示意］杭州')?.id).toBe('hangzhou');
    expect(cat.resolveCity('火星')).toBeUndefined();
  });
  it('场景 → 所属城市', () => {
    expect(cat.cityOfScene('hz-leifeng')?.name).toBe('杭州');
    expect(cat.sceneOf('nope')).toBeUndefined();
  });
});
