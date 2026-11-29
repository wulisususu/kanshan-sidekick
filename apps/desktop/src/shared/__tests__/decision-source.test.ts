import { describe, expect, it } from 'vitest';
import { decisionTitle, isBrowseContext, zhihuBackLink } from '../decision/source';

describe('报告页按入口区分', () => {
  it('看山报 / 高赞带进来叫「看懂大家在聊什么」，其他入口是「帮我拿主意」', () => {
    expect(decisionTitle('hot-topic')).toBe('看懂大家在聊什么');
    expect(decisionTitle('high-vote')).toBe('看懂大家在聊什么');
    expect(decisionTitle('panel')).toBe('帮我拿主意');
    expect(decisionTitle('pet')).toBe('帮我拿主意');
    expect(decisionTitle(null)).toBe('帮我拿主意');
    expect(isBrowseContext('panel')).toBe(false);
  });
  it('「去知乎看原问题」只给看山报 / 高赞入口里的知乎官方链接', () => {
    expect(zhihuBackLink({ sourceContext: 'hot-topic', sourceUrl: 'https://www.zhihu.com/question/123' })).toBe('https://www.zhihu.com/question/123');
    expect(zhihuBackLink({ sourceContext: 'high-vote', sourceUrl: 'https://www.zhihu.com/question/9' })).toBe('https://www.zhihu.com/question/9');
    expect(zhihuBackLink({ sourceContext: 'panel', sourceUrl: 'https://www.zhihu.com/question/123' })).toBeNull();
    expect(zhihuBackLink({ sourceContext: 'hot-topic', sourceUrl: null })).toBeNull();
    for (const bad of ['http://www.zhihu.com/question/1', 'https://zhihu.com.evil.cn/q', 'javascript:alert(1)']) {
      expect(zhihuBackLink({ sourceContext: 'hot-topic', sourceUrl: bad })).toBeNull();
    }
  });
});
