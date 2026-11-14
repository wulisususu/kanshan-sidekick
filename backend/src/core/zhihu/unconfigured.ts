/**
 * 尚未接入真实知乎时使用的适配器：每个方法都明确失败（UpstreamError not_configured），
 * 业务层据此返回 BRIEF_UNAVAILABLE / UPSTREAM_UNAVAILABLE / 空题包，绝不返回伪造数据。
 * 真实实现（HttpZhihuAdapter）按依赖顺序后续补上，接口见 port.ts。
 */
import { UpstreamError } from '../errors.js';
import type { ZhihuPort } from './port.js';

const fail = (what: string): never => {
  throw new UpstreamError('zhihu', 'not_configured', null, `知乎 ${what} 尚未接入`);
};

export class UnconfiguredZhihuAdapter implements ZhihuPort {
  async hotList() {
    return fail('hot_list');
  }
  async search() {
    return fail('zhihu_search');
  }
  async questionAnswers() {
    return fail('question_answers');
  }
  // eslint-disable-next-line require-yield
  async *directChat(): AsyncIterable<never> {
    fail('直答');
  }
  async quota() {
    return fail('quota');
  }
}

/** 是否接入了真实知乎（未配置时业务层不应先扣额度再必然失败）。 */
export function zhihuConfigured(port: ZhihuPort): boolean {
  return !(port instanceof UnconfiguredZhihuAdapter);
}
