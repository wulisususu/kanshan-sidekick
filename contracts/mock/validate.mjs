import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const here = new URL('./', import.meta.url);
const readJson = async (path) => JSON.parse(await readFile(new URL(path, here), 'utf8'));
const readText = async (path) => readFile(new URL(path, here), 'utf8');

const scenarios = await readJson('scenarios.json');
const fixtures = await readJson('fixtures/fixtures.json');
const requiredScenarios = [
  'brief-live', 'brief-stale', 'brief-empty', 'game-valid', 'game-empty',
  'ask-stream-success', 'ask-only-answer', 'ask-only-sources', 'ask-quota-fallback',
  'decision-evidence-first', 'decision-analysis-fail', 'task-reconnecting',
  'task-result-unknown', 'qilv-narrate-success', 'qilv-event-success',
];
for (const name of requiredScenarios) assert.ok(name in scenarios.scenarios, `missing scenario: ${name}`);

assert.equal(fixtures.topics.length, 12);
assert.ok(fixtures.topics.every((item) => item.title.startsWith('［示意］')));
assert.equal(fixtures.gamePack.questions.length, 12);
for (const question of fixtures.gamePack.questions) {
  assert.equal(question.options.length, 2);
  assert.ok(['A', 'B'].includes(question.correctOptionId));
  assert.equal(question.options[0].sourceUrl.includes(question.questionId), true);
  assert.equal(question.options[1].sourceUrl.includes(question.questionId), true);
}
const evidenceIds = new Set(fixtures.evidence.map((item) => item.evidenceId));
for (const ref of fixtures.reportTemplate.evidenceRefs) assert.ok(evidenceIds.has(ref), `unknown evidence ref: ${ref}`);

for (const path of [
  'fixtures/brief-live.json', 'fixtures/brief-stale.json', 'fixtures/brief-empty.json',
  'fixtures/game-valid.json', 'fixtures/game-empty.json', 'fixtures/decision-report.json',
  'fixtures/ask-sources.json',
  'fixtures/usage-normal.json', 'fixtures/usage-quota-exhausted.json',
]) {
  const response = await readJson(path);
  assert.equal(response.meta?.dataMode, 'mock', `${path} must be visibly marked mock`);
}
const favorites = await readJson('fixtures/zhihu-favorites.json');
assert.equal(favorites.meta?.dataMode, 'mock', 'zhihu-favorites must be visibly marked mock');
assert.ok(favorites.account.name.startsWith('［示意］'));
assert.ok(favorites.favlists.every((f) => f.title.startsWith('［示意］')));
assert.ok(favorites.items.every((i) => i.title.startsWith('［示意］')));
const unavailable = await readJson('fixtures/brief-unavailable.json');
assert.equal(unavailable.error.code, 'BRIEF_UNAVAILABLE');
assert.ok(unavailable.meta.requestId && unavailable.meta.servedAt);

const knownEvents = new Set([
  'task.status', 'decision.plan', 'search.progress', 'decision.evidence', 'analysis.stage',
  'decision.report', 'ask.answer.delta', 'ask.sources', 'ask.meta', 'task.done', 'task.error',
  'qilv.line', 'qilv.sources', 'qilv.event',
]);
for (const path of [
  'streams/ask-success.json', 'streams/ask-only-answer.json', 'streams/ask-only-sources.json',
  'streams/ask-quota-fallback.json', 'streams/decision-evidence-first.json',
  'streams/decision-analysis-fail.json', 'streams/decision-deepen.json', 'streams/decision-deepen-fail.json',
  'streams/qilv-narrate-success.json', 'streams/qilv-event-success.json',
]) {
  const events = await readJson(path);
  assert.ok(Array.isArray(events), `${path} must be an event array`);
  assert.ok(events.length > 0, `${path} must not be empty`);
  for (const event of events) {
    assert.ok(Number.isInteger(event.at) && event.at >= 0, `${path}: invalid event time`);
    assert.ok(knownEvents.has(event.type), `${path}: unknown event ${event.type}`);
    assert.ok(event.data && typeof event.data === 'object', `${path}: event data must be an object`);
  }
}
// 奇旅逐句溯源：sourceIds 引用的是本任务来源卡的 url；fact/story 必须有来源，link/staged 不带来源。
const checkQilvItems = (path, items, sources) => {
  const urls = new Set(sources.map((s) => s.url));
  for (const item of items) {
    for (const id of item.sourceIds) assert.ok(urls.has(id), `${path}: sourceId ${id} is not a source card url`);
    if (item.kind === 'fact' || item.kind === 'story') assert.ok(item.sourceIds.length > 0, `${path}: ${item.kind} line without source`);
    if (item.kind === 'link' || item.kind === 'staged') assert.equal(item.sourceIds.length, 0, `${path}: ${item.kind} line must not cite sources`);
  }
};
{
  const events = await readJson('streams/qilv-narrate-success.json');
  const lines = events.filter((e) => e.type === 'qilv.line').map((e) => e.data);
  const sources = events.filter((e) => e.type === 'qilv.sources').flatMap((e) => e.data.sources);
  checkQilvItems('qilv-narrate-success', lines, sources);
  const occurred = (await readJson('streams/qilv-event-success.json')).filter((e) => e.type === 'qilv.event');
  for (const e of occurred) checkQilvItems('qilv-event-success', e.data.narrative, e.data.sources);
}
const reconnect = await readJson('streams/transport.json');
assert.ok(Number.isInteger(reconnect.disconnectAfterEvents) && reconnect.disconnectAfterEvents > 0);

const openapi = await readText('../openapi.yaml');
for (const route of [
  '/api/v1/sessions', '/api/v1/health', '/api/v1/usage', '/api/v1/brief',
  '/api/v1/game/high-vote/pack', '/api/v1/ask', '/api/v1/decision/plan',
  '/api/v1/decision:', '/api/v1/decision/{taskId}/deepen',
  '/api/v1/tasks/{taskId}', '/api/v1/tasks/{taskId}/events', '/api/v1/tasks/{taskId}/cancel',
  '/api/v1/qilv/narrate', '/api/v1/qilv/journey/plan', '/api/v1/qilv/journey/event',
  '/api/v1/qilv/journey/reply', '/api/v1/qilv/journey/arrive',
]) assert.ok(openapi.includes(route), `OpenAPI route missing: ${route}`);

console.log('Shared Mock contract checks passed.');
