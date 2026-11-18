import {describe, expect, it} from 'vitest';
import contentJson from '../content.json';
import {sandboxConfig} from '../sandbox/Sandbox';
import {createStageReducer, createStageState, stageReducer, type StageAction, type StageState} from './machine';
import {createCatalog} from '../catalog';
import {withTestville} from '../catalog/testFixtures';

const content = contentJson as unknown as {
  chapters: {id: string; start: string; next?: string}[];
  scenes: Record<string, {lines: unknown[]; choices: {label: string; to: string; transition: string}[]}>;
};

const CH0 = content.chapters[0];
const CH1 = content.chapters[1];
const firstChoice = content.scenes[CH0.start].choices[0];

/** 连续派发多个动作，便于描述真实点击序列 */
const run = (state: StageState, ...actions: Parameters<typeof stageReducer>[1][]) =>
  actions.reduce((s, a) => stageReducer(s, a), state);

describe('createStageState', () => {
  it('初始为沙盘，章节与场景指向第一章开场', () => {
    const s = createStageState();
    expect(s.phase).toBe('sandbox');
    expect(s.chapterId).toBe(CH0.id);
    expect(s.sceneId).toBe(CH0.start);
    expect(s.lineIndex).toBe(0);
    expect(s.path).toEqual([CH0.start]);
    expect(s.asked).toEqual([]);
    expect(s.pending).toBeNull();
    expect(s.videoFailed).toBe(false);
    expect(s.cityId).toBeNull();
  });
});

describe('START_CHAPTER', () => {
  it('进入指定章节并重置台词、路径、追问', () => {
    const s = run(createStageState(), {type: 'START_CHAPTER', chapterId: CH1.id});
    expect(s.phase).toBe('stage');
    expect(s.chapterId).toBe(CH1.id);
    expect(s.sceneId).toBe(CH1.start);
    expect(s.lineIndex).toBe(0);
    expect(s.path).toEqual([CH1.start]);
    expect(s.asked).toEqual([]);
  });

  it('未知章节 id 回落到第一章而不是崩掉', () => {
    const s = run(createStageState(), {type: 'START_CHAPTER', chapterId: 'NOT_EXIST'});
    expect(s.chapterId).toBe(CH0.id);
    expect(s.sceneId).toBe(CH0.start);
  });

  it('快速连续切章以最后一次为准，且不残留上一章路径', () => {
    const s = run(
      createStageState(),
      {type: 'START_CHAPTER', chapterId: CH0.id},
      {type: 'NEXT_LINE'},
      {type: 'START_CHAPTER', chapterId: CH1.id},
      {type: 'START_CHAPTER', chapterId: CH0.id},
    );
    expect(s.chapterId).toBe(CH0.id);
    expect(s.sceneId).toBe(CH0.start);
    expect(s.lineIndex).toBe(0);
    expect(s.path).toEqual([CH0.start]);
  });
});

describe('NEXT_LINE', () => {
  it('推进一句', () => {
    const s = run(createStageState(), {type: 'START_CHAPTER', chapterId: CH0.id}, {type: 'NEXT_LINE'});
    expect(s.lineIndex).toBe(1);
  });

  it('连续猛点不会越过本场景台词总数', () => {
    const total = content.scenes[CH0.start].lines.length;
    const clicks = Array.from({length: total + 8}, () => ({type: 'NEXT_LINE'}) as const);
    const s = run(createStageState(), {type: 'START_CHAPTER', chapterId: CH0.id}, ...clicks);
    expect(s.lineIndex).toBe(total);
  });

  it('非 stage 阶段忽略推进', () => {
    const s = run(createStageState(), {type: 'NEXT_LINE'});
    expect(s.phase).toBe('sandbox');
    expect(s.lineIndex).toBe(0);
  });
});

describe('NEXT_LINE 的 from 守卫（防连点跳句）', () => {
  // 同一次渲染里连点两下，两个 action 都带着同一个 from；
  // 第二个应当被丢弃，否则一次点击会跳两句。
  it('同一个 from 连续派发两次只推进一句', () => {
    const base = run(createStageState(), {type: 'START_CHAPTER', chapterId: CH0.id});
    const s = run(base, {type: 'NEXT_LINE', from: 0}, {type: 'NEXT_LINE', from: 0});
    expect(s.lineIndex).toBe(1);
  });

  it('快点 5 下（都来自同一帧）仍只推进一句', () => {
    const base = run(createStageState(), {type: 'START_CHAPTER', chapterId: CH0.id});
    const clicks = Array.from({length: 5}, () => ({type: 'NEXT_LINE', from: 0}) as const);
    const s = run(base, ...clicks);
    expect(s.lineIndex).toBe(1);
  });

  it('from 与当前行号一致时正常逐句前进', () => {
    const base = run(createStageState(), {type: 'START_CHAPTER', chapterId: CH0.id});
    const s = run(base, {type: 'NEXT_LINE', from: 0}, {type: 'NEXT_LINE', from: 1}, {type: 'NEXT_LINE', from: 2});
    expect(s.lineIndex).toBe(3);
  });

  it('不带 from 时保持原行为（自动播放等调用方不受影响）', () => {
    const base = run(createStageState(), {type: 'START_CHAPTER', chapterId: CH0.id});
    const s = run(base, {type: 'NEXT_LINE'}, {type: 'NEXT_LINE'});
    expect(s.lineIndex).toBe(2);
  });

  it('过期的 from（来自上一个场景的点击）被丢弃', () => {
    const s = run(
      createStageState(),
      {type: 'START_CHAPTER', chapterId: CH0.id},
      {type: 'NEXT_LINE', from: 0},
      {type: 'GO', choice: firstChoice},
      {type: 'TRANSITION'},
      {type: 'ARRIVE', choice: firstChoice},
      // 新场景 lineIndex 已重置为 0，迟到的 from:1 不应生效
      {type: 'NEXT_LINE', from: 1},
    );
    expect(s.lineIndex).toBe(0);
  });
});

describe('GO / ARRIVE 过场', () => {
  it('GO 进入 leaving 并记下待抵达选项', () => {
    const s = run(createStageState(), {type: 'START_CHAPTER', chapterId: CH0.id}, {type: 'GO', choice: firstChoice});
    expect(s.phase).toBe('leaving');
    expect(s.pending).toEqual(firstChoice);
    expect(s.videoFailed).toBe(false);
  });

  it('GO 后连点同一个选项不会把路径记两次', () => {
    const s = run(
      createStageState(),
      {type: 'START_CHAPTER', chapterId: CH0.id},
      {type: 'GO', choice: firstChoice},
      {type: 'GO', choice: firstChoice},
      {type: 'TRANSITION'},
      {type: 'ARRIVE', choice: firstChoice},
      {type: 'ARRIVE', choice: firstChoice},
    );
    expect(s.sceneId).toBe(firstChoice.to);
    expect(s.path).toEqual([CH0.start, firstChoice.to]);
  });

  it('ARRIVE 落地新场景并重置台词与追问', () => {
    const s = run(
      createStageState(),
      {type: 'START_CHAPTER', chapterId: CH0.id},
      {type: 'ASK', question: 'q1'},
      {type: 'GO', choice: firstChoice},
      {type: 'TRANSITION'},
      {type: 'ARRIVE', choice: firstChoice},
    );
    expect(s.phase).toBe('stage');
    expect(s.sceneId).toBe(firstChoice.to);
    expect(s.lineIndex).toBe(0);
    expect(s.asked).toEqual([]);
    expect(s.pending).toBeNull();
  });

  it('切章后迟到的 ARRIVE 回调被忽略（异步过期）', () => {
    const s = run(
      createStageState(),
      {type: 'START_CHAPTER', chapterId: CH0.id},
      {type: 'GO', choice: firstChoice},
      {type: 'START_CHAPTER', chapterId: CH1.id},
      {type: 'ARRIVE', choice: firstChoice},
    );
    expect(s.chapterId).toBe(CH1.id);
    expect(s.sceneId).toBe(CH1.start);
    expect(s.path).toEqual([CH1.start]);
  });

  it('没有 GO 过就收到 ARRIVE 一律忽略', () => {
    const base = run(createStageState(), {type: 'START_CHAPTER', chapterId: CH0.id});
    const s = stageReducer(base, {type: 'ARRIVE', choice: firstChoice});
    expect(s.sceneId).toBe(CH0.start);
    expect(s.path).toEqual([CH0.start]);
  });

  it('素材缺失：VIDEO_FAILED 后依然能完成抵达', () => {
    const s = run(
      createStageState(),
      {type: 'START_CHAPTER', chapterId: CH0.id},
      {type: 'GO', choice: firstChoice},
      {type: 'TRANSITION'},
      {type: 'VIDEO_FAILED'},
      {type: 'ARRIVE', choice: firstChoice},
    );
    expect(s.videoFailed).toBe(true);
    expect(s.phase).toBe('stage');
    expect(s.sceneId).toBe(firstChoice.to);
  });

  it('下一次 GO 会清掉上一次的失败标记', () => {
    const s = run(
      createStageState(),
      {type: 'START_CHAPTER', chapterId: CH0.id},
      {type: 'GO', choice: firstChoice},
      {type: 'VIDEO_FAILED'},
      {type: 'TRANSITION'},
      {type: 'ARRIVE', choice: firstChoice},
      {type: 'GO', choice: content.scenes[firstChoice.to].choices[0]},
    );
    expect(s.videoFailed).toBe(false);
  });
});

describe('ASK', () => {
  it('记录追问且不重复', () => {
    const s = run(
      createStageState(),
      {type: 'START_CHAPTER', chapterId: CH0.id},
      {type: 'ASK', question: 'q1'},
      {type: 'ASK', question: 'q1'},
      {type: 'ASK', question: 'q2'},
    );
    expect(s.asked).toEqual(['q1', 'q2']);
  });
});

describe('SET_PHASE', () => {
  it('回到片头（App 的"重看开场"按钮）', () => {
    const s = run(createStageState(), {type: 'START_CHAPTER', chapterId: CH0.id}, {type: 'SET_PHASE', phase: 'intro'});
    expect(s.phase).toBe('intro');
  });

  it('回片头会清掉未完成的过场，避免迟到回调乱跳', () => {
    const s = run(
      createStageState(),
      {type: 'START_CHAPTER', chapterId: CH0.id},
      {type: 'GO', choice: firstChoice},
      {type: 'SET_PHASE', phase: 'intro'},
      {type: 'ARRIVE', choice: firstChoice},
    );
    expect(s.phase).toBe('intro');
    expect(s.sceneId).toBe(CH0.start);
  });
});

describe('ENDING', () => {
  it('终局场景可进入 ending', () => {
    const s = run(createStageState(), {type: 'START_CHAPTER', chapterId: CH0.id}, {type: 'ENDING'});
    expect(s.phase).toBe('ending');
  });

  it('非 stage 阶段不会被推进 ending', () => {
    const s = stageReducer(createStageState(), {type: 'ENDING'});
    expect(s.phase).toBe('sandbox');
  });
});

describe('沙盘与镜头推进（F3）', () => {
  it('OPEN_SANDBOX 进入沙盘', () => {
    const s = run(createStageState(), {type: 'OPEN_SANDBOX'});
    expect(s.phase).toBe('sandbox');
  });

  it('ENTER_CITY 开放城市 → zooming 并记下城市', () => {
    const s = run(createStageState(), {type: 'OPEN_SANDBOX'}, {type: 'ENTER_CITY', cityId: 'nanjing'});
    expect(s.phase).toBe('zooming');
    expect(s.cityId).toBe('nanjing');
  });

  it('ZOOM_DONE → 进入该城市的章节选择', () => {
    const s = run(
      createStageState(),
      {type: 'OPEN_SANDBOX'},
      {type: 'ENTER_CITY', cityId: 'nanjing'},
      {type: 'ZOOM_DONE'},
    );
    expect(s.phase).toBe('intro');
    expect(s.cityId).toBe('nanjing');
  });

  it('杭州 F4 已开放：ENTER_CITY 可进入西湖章节', () => {
    const s = run(createStageState(), {type: 'OPEN_SANDBOX'}, {type: 'ENTER_CITY', cityId: 'hangzhou'});
    expect(s.phase).toBe('zooming');
    expect(s.cityId).toBe('hangzhou');
  });

  it('上海 coming-soon：ENTER_CITY 同样被拒绝', () => {
    const base = run(createStageState(), {type: 'OPEN_SANDBOX'});
    const s = stageReducer(base, {type: 'ENTER_CITY', cityId: 'shanghai'});
    expect(s).toEqual(base);
  });

  it('非 open 城市一律拒绝进入（防止撞上不存在的舞台）', () => {
    // 不写死某个城市：凡是 status 不为 open 的，reducer 都必须拒绝。
    // 这样以后再有「地标先上、章节未建」的城市也不会漏网。
    const base = run(createStageState(), {type: 'OPEN_SANDBOX'});
    const blocked = sandboxConfig.cities.filter((c) => c.status !== 'open');
    for (const c of blocked) {
      expect(stageReducer(base, {type: 'ENTER_CITY', cityId: c.id}), `${c.id} 应被拒绝`).toEqual(base);
    }
    // 且每个 open 城市都必须真有章节可进，否则进去就是空舞台
    for (const c of sandboxConfig.cities.filter((x) => x.status === 'open')) {
      expect(c.chapters.length, `${c.id} 已开放却没有章节`).toBeGreaterThan(0);
      for (const chId of c.chapters) {
        expect(content.chapters.some((x) => x.id === chId), `${c.id} 的章节 ${chId} 不存在`).toBe(true);
      }
    }
  });

  it('低代码扩展（I2）：虚拟城市只加在目录里，状态机不改代码就能进入', () => {
    const reducer = createStageReducer(createCatalog(withTestville()));
    const s = [{type: 'OPEN_SANDBOX'}, {type: 'ENTER_CITY', cityId: 'testville'}].reduce(
      (st, a) => reducer(st, a as StageAction),
      createStageState(),
    );
    expect(s.phase).toBe('zooming');
    expect(s.cityId).toBe('testville');
    // 默认目录里没有它：仍被拒绝
    const base = run(createStageState(), {type: 'OPEN_SANDBOX'});
    expect(stageReducer(base, {type: 'ENTER_CITY', cityId: 'testville'})).toEqual(base);
  });

  it('未知城市 id 被拒绝', () => {
    const base = run(createStageState(), {type: 'OPEN_SANDBOX'});
    const s = stageReducer(base, {type: 'ENTER_CITY', cityId: 'atlantis'});
    expect(s).toEqual(base);
  });

  it('连点同一个城市不会重复推进（zooming 中忽略新的 ENTER_CITY）', () => {
    const s = run(
      createStageState(),
      {type: 'OPEN_SANDBOX'},
      {type: 'ENTER_CITY', cityId: 'nanjing'},
      {type: 'ENTER_CITY', cityId: 'nanjing'},
      {type: 'ENTER_CITY', cityId: 'nanjing'},
    );
    expect(s.phase).toBe('zooming');
    expect(s.cityId).toBe('nanjing');
  });

  it('BACK_TO_SANDBOX 从舞台回沙盘并清掉未完成的过场', () => {
    const s = run(
      createStageState(),
      {type: 'OPEN_SANDBOX'},
      {type: 'ENTER_CITY', cityId: 'nanjing'},
      {type: 'ZOOM_DONE'},
      {type: 'START_CHAPTER', chapterId: CH0.id},
      {type: 'GO', choice: firstChoice},
      {type: 'BACK_TO_SANDBOX'},
    );
    expect(s.phase).toBe('sandbox');
    expect(s.pending).toBeNull();
  });

  it('回沙盘后迟到的 ARRIVE 不会把人拽回舞台', () => {
    const s = run(
      createStageState(),
      {type: 'OPEN_SANDBOX'},
      {type: 'ENTER_CITY', cityId: 'nanjing'},
      {type: 'ZOOM_DONE'},
      {type: 'START_CHAPTER', chapterId: CH0.id},
      {type: 'GO', choice: firstChoice},
      {type: 'BACK_TO_SANDBOX'},
      {type: 'ARRIVE', choice: firstChoice},
    );
    expect(s.phase).toBe('sandbox');
  });

  it('非沙盘阶段的 ZOOM_DONE 被忽略', () => {
    const base = run(createStageState(), {type: 'START_CHAPTER', chapterId: CH0.id});
    expect(stageReducer(base, {type: 'ZOOM_DONE'})).toEqual(base);
  });
});
