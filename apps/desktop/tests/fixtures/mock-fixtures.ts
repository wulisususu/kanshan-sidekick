/**
 * Electron Mock Adapter 的数据投影。
 * 唯一共享数据源位于仓库根目录 contracts/mock/fixtures/fixtures.json；
 * 后端测试也应直接读取同一 JSON，避免前后端维护两套示例数据。
 * 全部内容均为示意数据，不是真实知乎内容。
 */
import fixtureData from '../../../../contracts/mock/fixtures/fixtures.json' with { type: 'json' };
import type { DecisionReport, GamePack, HotTopic, SourceCard, ZhihuEvidence } from '../../src/shared/api/types';

export const MOCK_TOPICS = fixtureData.topics as HotTopic[];
export const MOCK_PACK = fixtureData.gamePack as GamePack;
export const MOCK_EVIDENCE = fixtureData.evidence as ZhihuEvidence[];
export const MOCK_ANSWER_CHUNKS = fixtureData.answerChunks as string[];
export const MOCK_SOURCES = fixtureData.sources as SourceCard[];

export function mockReport(query: string, depth: 'compact' | 'full'): DecisionReport {
  return {
    ...fixtureData.reportTemplate,
    query,
    depth,
    createdAt: '2026-11-14T06:00:20Z',
  } as DecisionReport;
}

export const MOCK_ANGLES = (question: string) => [
  { angleId: 'a1', query: `${question.slice(0, 18)} 经验` },
  { angleId: 'a2', query: `${question.slice(0, 18)} 后悔` },
  { angleId: 'a3', query: `${question.slice(0, 18)} 风险` },
];
