import {beforeEach, describe, expect, it} from 'vitest';
import {shouldAdvanceOnClick} from './advance';

/**
 * F2-1：点画面推进台词的命中规则。
 * 规则只回答一个问题——"这一下点击算不算'点了画面'"。
 * 交互控件（按钮/链接/表单/抽屉/选项区）必须吞掉点击，否则会出现
 * "点一下选项，既跳转又推进了一句台词"的双触发。
 */

// 还原 App.tsx 的真实 DOM 层级，避免测试里凭空造一个不存在的结构
const mountStage = () => {
  document.body.innerHTML = `
    <div class="stage" data-phase="stage">
      <div class="bg"><img alt="背景" /></div>
      <div class="ambient"></div>
      <div class="place-tag"><span class="place-name">猕猴世界</span></div>
      <div class="pet"><img alt="刘看山" /></div>
      <div class="bubble">
        <p class="bubble-text">嗨，我是刘看山<span class="caret"></span></p>
        <button class="link">跳过这句</button>
        <button class="src-chip">来源</button>
      </div>
      <div class="followups">
        <button class="ask">为什么要故意让猴子找不到吃的？</button>
      </div>
      <div class="choices">
        <button class="go"><span class="go-label">去看大熊猫</span></button>
      </div>
      <button class="skip">跳过过场</button>
    </div>
    <aside class="drawer">
      <h3 class="drawer-title">来源</h3>
      <a href="https://example.com">红山动物园官网</a>
      <button class="link">关闭</button>
      <input class="drawer-filter" />
      <textarea class="drawer-note"></textarea>
      <select class="drawer-sort"><option>默认</option></select>
    </aside>
    <div class="custom-btn" role="button"><span class="custom-btn-label">自定义按钮</span></div>
  `;
};

const at = (selector: string): Element => {
  const el = document.querySelector(selector);
  if (!el) throw new Error(`测试夹具里没有 ${selector}`);
  return el;
};

beforeEach(mountStage);

describe('shouldAdvanceOnClick — 应当推进', () => {
  it.each([
    ['舞台容器本身', '.stage'],
    ['背景层', '.bg'],
    ['背景图片', '.bg img'],
    ['氛围层', '.ambient'],
    ['地点标签', '.place-tag'],
    ['地点标签内的文字', '.place-name'],
    ['角色立绘', '.pet img'],
    ['气泡正文（非按钮）', '.bubble-text'],
    ['气泡正文里的光标', '.bubble-text .caret'],
  ])('点%s → true', (_label, selector) => {
    expect(shouldAdvanceOnClick(at(selector))).toBe(true);
  });
});

describe('shouldAdvanceOnClick — 应当吞掉', () => {
  it.each([
    ['按钮', '.bubble .link'],
    ['来源角标按钮', '.src-chip'],
    ['追问按钮', '.ask'],
    ['选项按钮', '.go'],
    ['选项按钮内的文字（事件目标常是子节点）', '.go-label'],
    ['选项容器', '.choices'],
    ['过场跳过按钮', '.skip'],
    ['抽屉容器', '.drawer'],
    ['抽屉内的普通标题', '.drawer-title'],
    ['链接', '.drawer a'],
    ['输入框', '.drawer-filter'],
    ['多行输入框', '.drawer-note'],
    ['下拉框', '.drawer-sort'],
    ['role=button 的自定义控件', '.custom-btn'],
    ['role=button 控件内的文字', '.custom-btn-label'],
  ])('点%s → false', (_label, selector) => {
    expect(shouldAdvanceOnClick(at(selector))).toBe(false);
  });
});

describe('shouldAdvanceOnClick — 边界', () => {
  it('target 为 null 时不推进（事件目标可能已被卸载）', () => {
    expect(shouldAdvanceOnClick(null)).toBe(false);
  });

  it('已脱离文档的节点不会崩溃', () => {
    const orphan = document.createElement('div');
    expect(() => shouldAdvanceOnClick(orphan)).not.toThrow();
  });

  it('同一次点击重复判定结果稳定（纯函数，无内部状态）', () => {
    const el = at('.bubble-text');
    expect(shouldAdvanceOnClick(el)).toBe(shouldAdvanceOnClick(el));
  });
});
