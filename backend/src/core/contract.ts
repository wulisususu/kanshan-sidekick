/**
 * 契约运行时：直接加载 contracts/openapi.yaml 作为请求校验 Schema 的唯一来源，
 * 路由用 ref('AskRequest') 引用组件，保证服务端字段与契约一致，不在代码里复制一份 Schema。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020Module from 'ajv/dist/2020.js';
import type { ErrorObject, ValidateFunction } from 'ajv';
import addFormatsModule from 'ajv-formats';
import { parse } from 'yaml';
import type { FastifySchemaCompiler } from 'fastify';
import { AppError, type ErrorDetail } from './errors.js';

const CONTRACT_ID = 'kanshan-contract';

// ajv / ajv-formats 是 CommonJS 包：在 NodeNext 下取其 default 导出（运行时 module.exports.default 指向自身）。
const Ajv2020 = Ajv2020Module.default;
const addFormats = addFormatsModule.default;

export interface Contract {
  /** 原始 OpenAPI 文档（只读）。 */
  readonly spec: Record<string, unknown>;
  /** Fastify 校验编译器：body 不做类型转换，query/params/headers 允许字符串转数字。 */
  readonly validatorCompiler: FastifySchemaCompiler<unknown>;
  /** 用组件 Schema 校验任意值（测试和事件自检使用）。 */
  validate(schemaName: string, value: unknown): { ok: true } | { ok: false; errors: ErrorDetail[] };
  hasSchema(schemaName: string): boolean;
}

/** 路由 Schema 中引用契约组件：{ body: ref('AskRequest') }。 */
export function ref(schemaName: string): { $ref: string } {
  return { $ref: `${CONTRACT_ID}#/components/schemas/${schemaName}` };
}

function makeAjv(coerce: boolean, spec: Record<string, unknown>) {
  // strict: false —— OpenAPI 文档里有 openapi/info/paths/example 等非 JSON Schema 关键字。
  const ajv = new Ajv2020({ strict: false, allErrors: true, coerceTypes: coerce, useDefaults: true, removeAdditional: false });
  addFormats(ajv);
  ajv.addSchema(spec, CONTRACT_ID);
  return ajv;
}

/** Ajv 错误 → 规范 2.2 的 details[{ field, reason }]。 */
export function toDetails(errors: ErrorObject[] | null | undefined, prefix = ''): ErrorDetail[] {
  if (!errors?.length) return [];
  const out: ErrorDetail[] = [];
  const seen = new Set<string>();
  for (const e of errors) {
    let field = e.instancePath.replace(/^\//, '').replace(/\//g, '.');
    let reason: string = e.keyword;
    if (e.keyword === 'required') {
      const missing = (e.params as { missingProperty?: string }).missingProperty ?? '';
      field = field ? `${field}.${missing}` : missing;
      reason = 'required';
    } else if (e.keyword === 'additionalProperties') {
      const extra = (e.params as { additionalProperty?: string }).additionalProperty ?? '';
      field = field ? `${field}.${extra}` : extra;
      reason = 'unknown_field';
    } else if (e.keyword === 'minLength' || e.keyword === 'minItems' || e.keyword === 'minimum') {
      reason = 'too_short';
    } else if (e.keyword === 'maxLength' || e.keyword === 'maxItems' || e.keyword === 'maximum') {
      reason = 'too_long';
    } else if (e.keyword === 'enum' || e.keyword === 'const') {
      reason = 'invalid_value';
    } else if (e.keyword === 'type' || e.keyword === 'format') {
      reason = 'invalid_type';
    }
    const full = prefix && field ? `${prefix}.${field}` : field || prefix || 'body';
    const key = `${full}:${reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ field: full, reason });
  }
  return out;
}

export function loadContract(contractsDir: string): Contract {
  const spec = parse(readFileSync(join(contractsDir, 'openapi.yaml'), 'utf8')) as Record<string, unknown>;
  const bodyAjv = makeAjv(false, spec);
  const looseAjv = makeAjv(true, spec);
  const cache = new Map<string, ValidateFunction>();
  const schemas = ((spec.components as Record<string, unknown> | undefined)?.schemas ?? {}) as Record<string, unknown>;

  const validatorCompiler: FastifySchemaCompiler<unknown> = ({ schema, httpPart }) => {
    const ajv = httpPart === 'body' ? bodyAjv : looseAjv;
    const fn = ajv.compile(schema as object);
    return (data: unknown) => {
      if (fn(data)) return { value: data };
      const details = toDetails(fn.errors);
      const err = new AppError('VALIDATION_ERROR', { message: firstMessage(details), details });
      return { error: err };
    };
  };

  return {
    spec,
    validatorCompiler,
    hasSchema: (name) => name in schemas,
    validate(name, value) {
      const fn = cache.get(name) ?? bodyAjv.compile(ref(name));
      cache.set(name, fn);
      return fn(value) ? { ok: true } : { ok: false, errors: toDetails(fn.errors) };
    },
  };
}

function firstMessage(details: ErrorDetail[]): string {
  const d = details[0];
  if (!d) return '请求参数不合法';
  const reasons: Record<string, string> = {
    required: '缺少必填字段',
    unknown_field: '包含契约未定义的字段',
    too_short: '太短或太少',
    too_long: '太长或太多',
    invalid_value: '取值不在允许范围内',
    invalid_type: '类型不正确',
  };
  return `${d.field}：${reasons[d.reason] ?? '不合法'}`;
}
