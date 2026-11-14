/**
 * 知乎链接工具（规范 2.3、V1.2 §4.6.1）。A/B/C 共用，不要各写一份。
 * - 只允许 https 的知乎官方域名；拒绝 javascript:、file:、本机地址等；
 * - 去掉 utm_* 等追踪参数；
 * - 问题 / 回答 ID 只从 /question/{qid}/answer/{aid} 这类 URL 解析，禁止用 ContentID 冒充 answerId。
 */

const ALLOWED_HOSTS = new Set(['www.zhihu.com', 'zhihu.com', 'zhuanlan.zhihu.com']);
const TRACKING_PARAMS = /^(utm_[a-z_]+|source|hybrid_search_source|hybrid_search_extra|search_source)$/i;

/** 返回清洗后的可信 URL；不可信时返回 null（调用方据此淘汰该条目，而不是保留原链接）。 */
export function sanitizeZhihuUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password || url.port) return null;
  if (!ALLOWED_HOSTS.has(url.hostname.toLowerCase())) return null;
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
  }
  url.hash = '';
  if (url.hostname === 'zhihu.com') url.hostname = 'www.zhihu.com';
  return url.toString();
}

export interface ZhihuRef {
  questionId: string | null;
  answerId: string | null;
  articleId: string | null;
}

/** 从可信 URL 解析 ID。/answer/{aid}（无问题段）只能得到 answerId，questionId 为 null。 */
export function parseZhihuRef(raw: string | null | undefined): ZhihuRef {
  const empty: ZhihuRef = { questionId: null, answerId: null, articleId: null };
  const clean = sanitizeZhihuUrl(raw);
  if (!clean) return empty;
  const { hostname, pathname } = new URL(clean);
  if (hostname === 'zhuanlan.zhihu.com') {
    const m = /^\/p\/(\d+)\/?$/.exec(pathname);
    return { ...empty, articleId: m?.[1] ?? null };
  }
  const qa = /^\/question\/(\d+)(?:\/answer\/(\d+))?\/?$/.exec(pathname);
  if (qa) return { ...empty, questionId: qa[1] ?? null, answerId: qa[2] ?? null };
  const a = /^\/answer\/(\d+)\/?$/.exec(pathname);
  if (a) return { ...empty, answerId: a[1] ?? null };
  return empty;
}

/** zhihu_search 标题末尾带 " - 知乎"（M0 实测），展示与精确匹配前去掉。 */
export function stripZhihuTitleSuffix(title: string): string {
  return title.replace(/\s*-\s*知乎\s*$/, '').trim();
}
