#!/usr/bin/env node
/**
 * 本机上游测试替身（只用于端到端验证，绝不用于演示或生产）：
 * 按知乎开放平台 / DeepSeek 的 HTTP 协议返回明确标注“［测试替身］”的数据，让 live 模式的后端
 * 走真实的 HttpZhihuAdapter / DeepSeekModel 代码路径，而不访问外网、不消耗真实额度。
 *
 * 用法：node scripts/fake-upstream.mjs [port]（默认 18931），然后以
 *   KANSHAN_MODE=live ZHIHU_API_BASE=http://127.0.0.1:18931 DEEPSEEK_API_BASE=http://127.0.0.1:18931
 *   ZHIHU_ACCESS_SECRET=<任意测试值> DEEPSEEK_API_KEY=<任意测试值> 启动后端。
 * 控制：POST /__control {"zhihuDirect":"ok|rate_limit|error","search":"ok|error|empty|quota","hot":"ok|error|empty|quota","deepseekJson":"ok|invalid|error|balance"}
 *       决策语义核对（系统提示词含“事实核对助手”）一律判为支持，只用于走通协议。
 *       quota = 返回 30001（模拟额度耗尽 / 频率限制；真实额度不应为测试而主动耗尽）
 *       deepseekJson：决策分析的 JSON 调用。invalid = 引用不存在的证据 E99（修复后仍不合格）；balance = 402 余额不足
 *       GET /__stats 查看各接口被调用次数。
 * 知乎 OAuth（ZHIHU_OAUTH_BASE=http://127.0.0.1:18931）：/authorize 直接 302 回 redirect_uri?authorization_code=…（与官方实测一致，不回传 state）；
 *       /access_token、/user 按官方文档格式返回；/api/v1/user/favlists、favlist_contents、collections 需要 X-OAuth-Token，
 *       不带时返回“［测试替身］开发者本人”的收藏，用来发现错误回退。
 *       控制：{"oauth":"ok|deny"}（deny = 回调带 error=access_denied）、{"oauthTokens":"ok|revoked"}（revoked = 用户数据接口返回 20001）、
 *       {"oauthEchoState":true|false}（默认 false，与知乎实测一致；true = 模拟知乎支持并回传 state）。
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

// 经典问题清单里是真实问题 ID；替身按标题返回同一个 ID，否则题包生成会因 ID 不符而全部淘汰。
const classicIds = new Map(
  [...readFileSync(new URL('../src/features/high-vote-game/classics.ts', import.meta.url), 'utf8').matchAll(/title: '([^']+)', questionId: '(\d+)'/g)].map((m) => [m[1], m[2]]),
);

const port = Number(process.argv[2] ?? 18931);
const mode = { zhihuDirect: 'ok', search: 'ok', hot: 'ok', deepseekJson: 'ok', oauth: 'ok', oauthTokens: 'ok', oauthEchoState: false };
const oauthCodes = new Set();
const oauthTokens = new Set();
const rand = () => Math.random().toString(36).slice(2, 12);
const FAV_ID = '9007199254740993123'; // 超过 2^53，验证不丢精度
const stats = {};
const bump = (k) => (stats[k] = (stats[k] ?? 0) + 1);
const now = () => Math.floor(Date.now() / 1000);

const send = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
};
const ok = (res, data) => send(res, 200, { Code: 0, Message: 'success', Data: data });

function hotItems() {
  return Array.from({ length: 30 }, (_, i) => ({
    Title: `［测试替身］热榜问题 ${i + 1}：这是端到端验证用的标题？`,
    Url: `https://www.zhihu.com/question/${700000 + i}?utm_medium=openapi_platform&utm_source=fake`,
    ThumbnailUrl: i % 5 === 0 ? '' : `https://pic1.zhimg.com/v2-fake-${i}.jpg`,
    Summary: i % 4 === 0 ? '' : `［测试替身］第 ${i + 1} 条热榜摘要。`,
  }));
}

const ANSWER_BODIES = [
  '我自己试过两年，最大的收获是学会拆解问题，代价是前半年几乎没有休息时间。',
  '身边三个朋友选了不同的路，结论是没有标准答案，关键看手里的现金能撑多久。',
  '从招聘方的角度说，简历上能讲清楚做过什么，比公司名字重要得多。',
  '如果家里有房贷或者老人要照顾，建议先保住稳定收入，再慢慢尝试。',
  '我后悔的是当时没问清楚团队情况，进去以后才发现岗位和描述完全不一样。',
  '数据上看，第一年的流失率很高，能熬过去的人后面成长都很快。',
];

/** 标题搜索：按查询词稳定地生成 3 条同题回答 + 2 条其他内容，赞同数构造成有合格也有不合格的配对。 */
function searchItems(query) {
  let h = 0;
  for (const ch of query) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const qid = classicIds.get(query.trim()) ?? String(800000 + (h % 100000));
  const title = `${query.replace(/\s+/g, ' ').trim()} - 知乎`;
  const votes = [[1848, 34, 0], [27, 17, 8], [65, 19, 2], [12, 9, 3]][h % 4];
  const answers = votes.map((v, i) => ({
    Title: title,
    Headline: i === 0 ? '［测试替身］认证答主' : '',
    ContentType: 'Answer',
    ContentID: `-${h}${i}123456789`,
    // 每条回答内容明显不同：决策引擎会把内容几乎相同的证据归为同一来源（转载 / 搬运），模板化的假数据会被当成副本。
    ContentText: `［测试替身］关于“${query.slice(0, 20)}”：${ANSWER_BODIES[(h + i) % ANSWER_BODIES.length]}<em>高亮</em>部分只用于验证标签清洗。`,
    Url: `https://www.zhihu.com/question/${qid}/answer/${qid}${i}?utm_medium=openapi_platform&utm_source=fake`,
    CommentCount: 3,
    VoteUpCount: v,
    AuthorName: i === 2 ? '' : `测试答主${i + 1}`,
    AuthorBadgeText: '',
    EditTime: now() - 86400,
    CreateTime: now() - 86400 * (i + 1),
    CommentInfoList: [{ Content: '［测试替身］评论' }],
    AuthorityLevel: '2',
    RankingScore: 1 - i / 10,
  }));
  const others = [
    { Title: '［测试替身］另一篇相关文章 - 知乎', ContentType: 'Article', ContentID: '1', ContentText: '［测试替身］文章摘录', Url: 'https://zhuanlan.zhihu.com/p/123456?utm_source=fake', CommentCount: 0, VoteUpCount: 5, AuthorName: '作者', AuthorBadgeText: '', EditTime: now(), AuthorityLevel: '1' },
    { Title: '［测试替身］其他问题 - 知乎', ContentType: 'Answer', ContentID: '2', ContentText: '［测试替身］其他问题的回答', Url: 'https://www.zhihu.com/question/1/answer/2', CommentCount: 0, VoteUpCount: 9999, AuthorName: '作者', AuthorBadgeText: '', EditTime: now(), AuthorityLevel: '1' },
  ];
  return [...answers, ...others];
}

function sseChunks(res, pieces, { reasoning = false, failAt = -1 } = {}) {
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' });
  res.write(': keep-alive\n\n');
  let i = 0;
  const frame = (delta, finish = null) => `data: ${JSON.stringify({ id: 'chatcmpl-fake', object: 'chat.completion.chunk', created: now(), choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  if (reasoning) res.write(frame({ role: 'assistant', reasoning_content: '［测试替身］思考内容，不应出现在客户端' }));
  const timer = setInterval(() => {
    if (i === failAt) {
      res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'error' }], error: { message: 'Internal server error', type: 'server_error' } })}\n\n`);
      res.end('data: [DONE]\n\n');
      clearInterval(timer);
      return;
    }
    if (i < pieces.length) {
      res.write(frame({ content: pieces[i++] }));
      return;
    }
    res.write(frame({}, 'stop'));
    res.end('data: [DONE]\n\n');
    clearInterval(timer);
  }, 150);
  res.on('close', () => clearInterval(timer));
}

/** DeepSeek JSON 调用：检索计划返回 3 个角度；决策分析按请求里真实给出的证据 ID 生成一份合格的报告。 */
function deepseekJson(messages) {
  const system = messages[0]?.content ?? '';
  // 奇旅：只引用提示词里真实给出的来源 url（与后端校验同一规则），不凭空造来源
  const promptUrls = [...(messages.find((m) => m.role === 'user')?.content ?? '').matchAll(/url：(\S+)/g)].map((m) => m[1]);
  if (system.includes('正在带游客游览景点')) {
    return {
      lines: [
        { text: '［测试替身］到了，先看看这一站。', kind: 'link', sourceIds: [] },
        ...promptUrls.slice(0, 2).map((u, i) => ({ text: `［测试替身］有网友提到这里的第 ${i + 1} 个细节。`, kind: 'story', sourceIds: [u] })),
      ],
    };
  }
  if (system.includes('正在和用户骑行/旅行路上')) {
    return {
      narrative: [
        ...(promptUrls[0] ? [{ text: '［测试替身］路上遇到一段网友写过的风景。', kind: 'story', sourceIds: [promptUrls[0]] }] : []),
        { text: '［测试替身］（情境演绎）风从车把间吹过去。', kind: 'staged', sourceIds: [] },
      ],
      options: [
        { optionId: 'a', label: '停下来看看' },
        { optionId: 'b', label: '继续赶路' },
      ],
    };
  }
  if (system.includes('根据发生的事件与用户的选择')) return { reply: '［测试替身］好，看山记下了，我们接着走。' };
  if (system.includes('旅行规划助手')) return {}; // 不给估算：后端走规则降级（验证降级路径）
  if (system.includes('知乎站内搜索助手')) {
    return { angles: ['［测试替身］角度 经验', '［测试替身］角度 后悔', '［测试替身］角度 代价'] };
  }
  const user = messages.find((m) => m.role === 'user')?.content ?? '';
  if (system.includes('事实核对助手')) {
    // 语义核对：替身把每条观点都判为“支持”，并原样返回它引用的证据（只用于验证协议，不代表真实核对）。
    let claims = [];
    try {
      claims = JSON.parse(user.split('<claims>\n')[1].split('\n</claims>')[0]);
    } catch {
      claims = [];
    }
    return { results: claims.map((c) => ({ id: c.id, verdict: 'supported', supporting_ids: c.evidence_ids })), summary: { verdict: 'consistent', revised: '' } };
  }
  let ids = [];
  try {
    ids = JSON.parse(user.split('<evidence>\n')[1].split('\n</evidence>')[0]).map((e) => e.id);
  } catch {
    ids = [];
  }
  const pick = (i) => ids[i % Math.max(1, ids.length)] ?? 'E1';
  if (mode.deepseekJson === 'invalid') ids = ['E99'];
  const claim = (text, evidence) => ({ text: `［测试替身］${text}`, evidence_ids: evidence, confidence: 'medium' });
  return {
    summary: `［测试替身］根据 ${ids.length} 条回答的归纳，样本有限。`,
    consensus: [claim('多数回答提到要看个人情况', mode.deepseekJson === 'invalid' ? ['E99', 'E98'] : [pick(0), pick(1)])],
    disagreements: [{ topic: '［测试替身］取舍', sides: [claim('一方观点', [pick(0)]), claim('另一方观点', [pick(2)])] }],
    minority_views: [claim('少数派观点', [pick(3)])],
    risks: [claim('需要注意的风险', [pick(1)])],
    applicability: [claim('适用前提', [pick(2)])],
    limitations: ['［测试替身］这是端到端验证用的报告'],
  };
}

async function body(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    return {};
  }
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  const auth = req.headers.authorization ?? '';
  if (url.pathname === '/__control' && req.method === 'POST') {
    Object.assign(mode, await body(req));
    return send(res, 200, mode);
  }
  if (url.pathname === '/__stats') return send(res, 200, { stats, mode });

  // ---------- 知乎 OAuth 替身 ----------
  if (url.pathname === '/authorize') {
    bump('oauth_authorize');
    const redirect = url.searchParams.get('redirect_uri');
    if (!redirect || !url.searchParams.get('app_id') || url.searchParams.get('response_type') !== 'code') return send(res, 400, { code: 400, msg: 'bad request' });
    const target = new URL(redirect);
    if (mode.oauthEchoState && url.searchParams.get('state')) target.searchParams.set('state', url.searchParams.get('state'));
    if (mode.oauth === 'deny') target.searchParams.set('error', 'access_denied');
    else {
      const code = `fake-code-${rand()}`;
      oauthCodes.add(code);
      target.searchParams.set('authorization_code', code);
    }
    res.writeHead(302, { location: target.toString() });
    return res.end();
  }
  if (url.pathname === '/access_token' && req.method === 'POST') {
    bump('oauth_access_token');
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const f = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
    if (!f.get('app_id') || !f.get('app_key') || f.get('grant_type') !== 'authorization_code' || !f.get('redirect_uri')) return send(res, 200, { code: 400, msg: 'bad client' });
    const code = f.get('code');
    if (!code || !oauthCodes.delete(code)) return send(res, 200, { code: 401, msg: 'invalid code' });
    const token = `fake-oauth-token-${rand()}${rand()}`;
    oauthTokens.add(token);
    return send(res, 200, { access_token: token, token_type: 'Bearer', expires_in: 3600, code: 20000 });
  }
  if (url.pathname === '/user') {
    bump('oauth_user');
    const t = auth.replace(/^Bearer /, '');
    if (!oauthTokens.has(t)) return send(res, 200, { code: 404, data: "User don't exist" });
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    return res.end(`{"uid":969570047710216200,"hash_id":"fake-hash","fullname":"［测试替身］知乎用户","gender":"unknown","headline":"测试替身账号","description":"","avatar_path":"https://picx.zhimg.com/fake.jpg","url":"","email":"","phone_no":"","phone":""}`);
  }

  if (!auth.startsWith('Bearer ')) return send(res, 401, { Code: 20001, Message: 'auth failed' });

  // ---------- 授权用户数据（收藏）替身 ----------
  if (url.pathname.startsWith('/api/v1/user/')) {
    bump(url.pathname.slice('/api/v1/user/'.length));
    if (!req.headers['x-request-timestamp']) return send(res, 200, { Code: 20001, Message: 'missing timestamp' });
    const oauth = req.headers['x-oauth-token'];
    const raw = (s) => {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(s);
    };
    if (!oauth) {
      bump('user_data_without_oauth_token');
      return ok(res, { Items: [{ UrlToken: 1, Url: 'https://www.zhihu.com/collection/1', Title: '［测试替身］开发者本人的收藏夹', Description: '', IsPublic: true }] });
    }
    if (!oauthTokens.has(oauth) || mode.oauthTokens === 'revoked') return send(res, 200, { Code: 20001, Message: 'oauth token invalid' });
    const item = (i) =>
      `{"ContentType":"answer","Url":"https://www.zhihu.com/question/100${i}/answer/200${i}","CreatedAt":${now() - 86400 * (i + 3)},"FavTime":${now() - 3600 * i},"LikeCount":${100 - i},"CommentCount":${i},"FavoriteCount":${10 + i},"Title":"［测试替身］收藏内容 ${i}","Summary":"测试替身摘要 ${i}","Favlists":[{"UrlToken":${FAV_ID},"Title":"［测试替身］收藏夹","Url":"https://www.zhihu.com/collection/${FAV_ID}"}],"Author":{"Name":"测试作者","UrlToken":"t","Url":"https://www.zhihu.com/people/t","Gender":0,"Headline":""}}`;
    if (url.pathname === '/api/v1/user/favlists') {
      return raw(`{"Code":0,"Message":"success","Data":{"Items":[{"UrlToken":${FAV_ID},"Url":"https://www.zhihu.com/collection/${FAV_ID}","Title":"［测试替身］收藏夹","Description":"测试替身","IsPublic":true}]}}`);
    }
    if (url.pathname === '/api/v1/user/favlist_contents') {
      if (url.searchParams.get('FavlistUrlToken') !== FAV_ID) return send(res, 200, { Code: 10001, Message: 'bad favlist' });
      const offset = Number(url.searchParams.get('Offset') ?? 0);
      const limit = Number(url.searchParams.get('Limit') ?? 20);
      const total = 25;
      const ids = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, k) => offset + k + 1);
      const end = offset + limit >= total;
      return raw(`{"Code":0,"Message":"success","Data":{"Items":[${ids.map(item).join(',')}],"Paging":{"IsEnd":${end}${end ? '' : `,"NextOffset":"${offset + limit}"`},"Totals":${total}}}}`);
    }
    if (url.pathname === '/api/v1/user/collections') return raw(`{"Code":0,"Message":"success","Data":{"Items":[${[1, 2, 3].map(item).join(',')}]}}`);
    return send(res, 200, { Code: 10001, Message: 'unknown' });
  }

  if (url.pathname === '/api/v1/content/hot_list') {
    bump('hot_list');
    if (!req.headers['x-request-timestamp']) return send(res, 200, { Code: 20001, Message: 'missing timestamp' });
    if (mode.hot === 'error') return send(res, 200, { Code: 90001, Message: 'internal' });
    if (mode.hot === 'quota') return send(res, 200, { Code: 30001, Message: 'rate limit exceeded' });
    return ok(res, { Total: 30, Items: mode.hot === 'empty' ? [] : hotItems() });
  }
  if (url.pathname === '/api/v1/content/zhihu_search') {
    bump('zhihu_search');
    if (mode.search === 'error') return send(res, 200, { Code: 90001, Message: 'internal' });
    if (mode.search === 'quota') return send(res, 200, { Code: 30001, Message: 'rate limit exceeded' });
    const q = url.searchParams.get('Query') ?? '';
    return ok(res, { HasMore: false, SearchHashId: 'fake', Items: mode.search === 'empty' ? null : searchItems(q) });
  }
  if (url.pathname === '/api/v1/quota') {
    bump('quota');
    const ids = (url.searchParams.get('APIIDs') ?? '').split(',');
    return ok(res, ids.map((id) => ({ APIID: id, APIName: id, TotalQuota: 100, TotalUsed: 1, RemainingQuota: 99 })));
  }
  if (url.pathname === '/v1/chat/completions' && req.method === 'POST') {
    bump('zhida');
    await body(req);
    if (mode.zhihuDirect === 'rate_limit') return send(res, 429, { error: { message: 'rate limit', code: 'rate_limit' } });
    return sseChunks(res, ['［测试替身］这是知乎直答测试替身的第一块回答。', '第二块：RAG 侧重检索外部资料，微调侧重改变模型本身。', '第三块：两者可以结合。'], {
      reasoning: true,
      failAt: mode.zhihuDirect === 'error' ? 1 : -1,
    });
  }
  if (url.pathname === '/chat/completions' && req.method === 'POST') {
    bump('deepseek');
    const b = await body(req);
    if (b.stream) return sseChunks(res, ['［测试替身］', '通用模型', '根据知乎来源', '给出的回答。']);
    bump('deepseek_json');
    if (mode.deepseekJson === 'error') return send(res, 503, { error: { message: 'service unavailable' } });
    if (mode.deepseekJson === 'balance') return send(res, 402, { error: { message: 'Insufficient Balance' } });
    return send(res, 200, { choices: [{ message: { content: JSON.stringify(deepseekJson(b.messages ?? [])) }, finish_reason: 'stop' }] });
  }
  return send(res, 404, { Code: 10001, Message: 'not found' });
}).listen(port, '127.0.0.1', () => console.log(`fake upstream listening on http://127.0.0.1:${port}`));
