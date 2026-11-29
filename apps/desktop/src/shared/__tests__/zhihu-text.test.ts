import { describe, expect, it } from 'vitest';
import { cleanZhihuEmoji, ZHIHU_EMOJI } from '../zhihu/emoji';
import { isZhihuUrl } from '../zhihu/url';

describe('cleanZhihuEmoji', () => {
  it('常见知乎表情码换成 Unicode 表情', () => {
    expect(cleanZhihuEmoji('谢谢你[红心]')).toBe('谢谢你❤️');
    expect(cleanZhihuEmoji('哈哈[大笑][赞]')).toBe('哈哈😄👍');
    expect(cleanZhihuEmoji('[抱抱]会好的[泪]')).toBe('🤗会好的😢');
    expect(cleanZhihuEmoji('[流泪][捂脸][飙泪笑][思考][调皮][吃瓜][微笑][害羞][叹气][赞同]')).toBe('😢🤦😂🤔😜🍉🙂😊😮‍💨👍');
  });

  it('拉丁写法不分大小写', () => {
    expect(cleanZhihuEmoji('[doge][Doge][DOGE]')).toBe('🐶🐶');
    expect(cleanZhihuEmoji('[ok]收到')).toBe('👌收到');
  });

  it('同一个表情连着刷屏时收成两个；中间隔了字就重新计数', () => {
    expect(cleanZhihuEmoji('[大笑][大笑][大笑][大笑]')).toBe('😄😄');
    expect(cleanZhihuEmoji('[赞][赞][赞]好[赞][赞][赞]')).toBe('👍👍好👍👍');
    expect(cleanZhihuEmoji('[赞][红心][赞]')).toBe('👍❤️👍');
  });

  it('正常方括号标注不被误伤', () => {
    for (const s of ['［示意］一条回答', '见参考文献[1][23]', '[更新] 后来我换了工作', '[图片]', '[ 注 ]', '数组 a[i]', '[视频]', 'Markdown [链接](https://www.zhihu.com)']) {
      expect(cleanZhihuEmoji(s)).toBe(s);
    }
  });

  it('表情码和正常方括号混在一起时只换表情码', () => {
    expect(cleanZhihuEmoji('[更新][红心]后来好多了[1]')).toBe('[更新]❤️后来好多了[1]');
  });

  it('空值、没有方括号的文本原样返回', () => {
    expect(cleanZhihuEmoji('')).toBe('');
    expect(cleanZhihuEmoji(null)).toBe(null);
    expect(cleanZhihuEmoji(undefined)).toBe(undefined);
    expect(cleanZhihuEmoji('没有表情')).toBe('没有表情');
  });

  it('映射表只用真正的表情，不留空串', () => {
    expect(Object.values(ZHIHU_EMOJI).every((v) => v.length > 0 && !/[一-龥[\]]/.test(v))).toBe(true);
  });
});

describe('isZhihuUrl', () => {
  it('只认知乎官方 https 链接', () => {
    expect(isZhihuUrl('https://www.zhihu.com/question/123')).toBe(true);
    expect(isZhihuUrl('https://zhuanlan.zhihu.com/p/1')).toBe(true);
    expect(isZhihuUrl('https://zhihu.com')).toBe(true);
    for (const bad of ['http://www.zhihu.com/question/1', 'https://zhihu.com.evil.cn/x', 'https://evilzhihu.com', 'javascript:alert(1)', 'file:///etc/passwd', '', null, 42, `https://www.zhihu.com/${'a'.repeat(2001)}`]) {
      expect(isZhihuUrl(bad)).toBe(false);
    }
  });
});
