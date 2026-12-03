import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';
import { expect, it } from 'vitest';
import askScript from '../../../../../contracts/mock/streams/ask-success.json';

it('binds each SSE event type to its own payload schema', () => {
  const spec = parse(readFileSync(resolve('../../contracts/openapi.yaml'), 'utf8'));
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  ajv.addSchema(spec, 'contract');
  const validate = ajv.compile({ $ref: 'contract#/components/schemas/TaskEventEnvelope' });
  const entry = askScript.find((event) => event.type === 'ask.answer.delta')!;
  const envelope = { eventId: 'task:1', taskId: 'task', type: entry.type, occurredAt: '2026-11-14T06:00:00Z', data: entry.data };
  expect(validate(envelope), JSON.stringify(validate.errors)).toBe(true);
  expect(validate({ ...envelope, type: 'decision.evidence' })).toBe(false);
});

it('validates every shared event and HTTP fixture against OpenAPI schemas', () => {
  const spec = parse(readFileSync(resolve('../../contracts/openapi.yaml'), 'utf8'));
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats(ajv);
  ajv.addSchema(spec, 'contract');
  const validateSchema = (schema: string, value: unknown, label: string) => {
    const validate = ajv.compile({ $ref: `contract#/components/schemas/${schema}` });
    expect(validate(value), `${label}: ${JSON.stringify(validate.errors)}`).toBe(true);
  };
  const mockRoot = resolve('../../contracts/mock');
  for (const name of readdirSync(resolve(mockRoot, 'streams')).filter((n) => n !== 'transport.json')) {
    const events = JSON.parse(readFileSync(resolve(mockRoot, 'streams', name), 'utf8')) as { type: string; data: unknown }[];
    for (const [index, event] of events.entries()) {
      validateSchema('TaskEventEnvelope', { eventId: `task:${index}`, taskId: 'task', type: event.type, occurredAt: '2026-11-14T06:00:00Z', data: event.data }, `${name} #${index}`);
    }
  }
  const fixtures: Record<string, string> = {
    'brief-live': 'BriefData', 'brief-stale': 'BriefData', 'brief-empty': 'BriefData',
    'game-valid': 'GamePack', 'game-empty': 'GamePack',
    'usage-normal': 'UsageData', 'usage-quota-exhausted': 'UsageData',
    'decision-report': 'DecisionReport',
  };
  for (const [name, schema] of Object.entries(fixtures)) {
    const response = JSON.parse(readFileSync(resolve(mockRoot, 'fixtures', `${name}.json`), 'utf8'));
    validateSchema(schema, response.data, name);
    const dataMode = name === 'brief-stale' || name.startsWith('game-') ? 'cache' : 'live';
    validateSchema('SuccessMeta', { ...response.meta, dataMode }, name);
  }
  const sources = JSON.parse(readFileSync(resolve(mockRoot, 'fixtures/ask-sources.json'), 'utf8'));
  validateSchema('AskSourcesEvent', sources.data, 'ask-sources');
  const error = JSON.parse(readFileSync(resolve(mockRoot, 'fixtures/brief-unavailable.json'), 'utf8'));
  validateSchema('ApiErrorResponse', error, 'brief-unavailable');
});
