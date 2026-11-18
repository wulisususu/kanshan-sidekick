/**
 * 旅程规划（B3）：起点/终点/交通方式 → 距离、天数、途经点与展示路线。
 * 全部是估算（V1.3 §3.3）：模型优先，模型不可用按城市坐标规则降级；routeForDisplay 只用于前端画线。
 */
import type { ModelPort } from '../../core/model/port.js';
import type { QuotaManager } from '../../core/quota.js';
import type { QilvJourneyPlanData, QilvJourneyPlanRequest, QilvWaypoint } from '../../core/types.js';
import type { Clock } from '../../core/http.js';
import { AppError } from '../../core/errors.js';

export interface QilvCity {
  name: string;
  lat: number;
  lng: number;
  aliases: string[];
}

/** 城市注册表：南京、杭州必做，上海可选（V1.3）。不在此表的城市一律 QILV_UNKNOWN_CITY，不凭空估算。 */
export const CITIES: Record<string, QilvCity> = {
  nanjing: { name: '南京', lat: 32.06, lng: 118.79, aliases: ['南京', 'nj'] },
  hangzhou: { name: '杭州', lat: 30.27, lng: 120.16, aliases: ['杭州', 'hz'] },
  shanghai: { name: '上海', lat: 31.23, lng: 121.47, aliases: ['上海', 'sh'] },
};

export type TransportCategory = 'ride' | 'drive' | 'rail' | 'bus' | 'walk' | 'fly' | 'other';

const TRANSPORT_RULES: [RegExp, TransportCategory][] = [
  [/骑|自行车|单车|山地车/i, 'ride'],
  [/自驾|开车|汽车|电车|房车/i, 'drive'],
  [/高铁|火车|动车|铁路|城际/i, 'rail'],
  [/巴士|公交|大巴|客车/i, 'bus'],
  [/徒步|步行|走路|毅行/i, 'walk'],
  [/飞机|航班|航空/i, 'fly'],
];

export function classifyTransport(raw: string): { raw: string; category: TransportCategory } {
  for (const [re, category] of TRANSPORT_RULES) if (re.test(raw)) return { raw, category };
  return { raw, category: 'other' };
}

export function resolveCity(key: string): { id: string; city: QilvCity } | undefined {
  const k = key.trim().toLowerCase();
  for (const [id, city] of Object.entries(CITIES)) {
    if (id === k || city.name === key.trim() || city.aliases.includes(k)) return { id, city };
  }
  return undefined;
}

const haversineKm = (a: QilvCity, b: QilvCity): number => {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
};

/** 各交通方式的路线系数与日均里程（估算用，非导航）。 */
const MODE_FACTORS: Record<TransportCategory, { factor: number; dailyKm: number }> = {
  ride: { factor: 1.35, dailyKm: 120 },
  drive: { factor: 1.25, dailyKm: 450 },
  rail: { factor: 1.1, dailyKm: 800 },
  bus: { factor: 1.3, dailyKm: 300 },
  walk: { factor: 1.25, dailyKm: 35 },
  fly: { factor: 1.0, dailyKm: 2000 },
  other: { factor: 1.3, dailyKm: 200 },
};

const DISCLAIMER = '里程与天数为估算（非实时导航）；路线仅用于示意展示，请以实际道路为准。';

const SYSTEM_PROMPT = [
  '你是旅行规划助手。根据给定的起终点城市与交通方式，估算这次旅程：近似距离（公里）、大概天数、2–5 个途经城市（含起终点）。',
  '这是估算不是导航，数字给出合理量级即可。只输出 JSON：{"distanceKm":280,"days":3,"waypoints":[{"name":"南京","lat":32.06,"lng":118.79}],"routePoints":[[118.79,32.06]]}',
  'routePoints 是 [经度,纬度] 数组、至少首尾两点，用于前端画示意折线。',
].join('\n');

export interface PlanDeps {
  model: ModelPort;
  quota: QuotaManager;
  clock: Clock;
}

interface ModelPlan {
  distanceKm?: unknown;
  days?: unknown;
  waypoints?: unknown;
  routePoints?: unknown;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

function parseModelPlan(raw: string): { distanceKm: number; days: number; waypoints: QilvWaypoint[]; points: [number, number][] } | null {
  let parsed: ModelPlan;
  try {
    parsed = JSON.parse(raw) as ModelPlan;
  } catch {
    return null;
  }
  const distanceKm = num(parsed.distanceKm);
  const days = num(parsed.days);
  const waypoints = Array.isArray(parsed.waypoints)
    ? (parsed.waypoints
        .filter((w): w is { name: unknown; lat: unknown; lng: unknown } => !!w && typeof w === 'object')
        .map((w) => ({ name: String(w.name ?? '').slice(0, 20), lat: num(w.lat) ?? 0, lng: num(w.lng) ?? 0 }))
        .filter((w) => w.name && (w.lat !== 0 || w.lng !== 0)) as QilvWaypoint[])
    : [];
  const points = Array.isArray(parsed.routePoints)
    ? (parsed.routePoints
        .filter((p): p is [number, number] => Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number')
        .map((p) => [p[0], p[1]] as [number, number]))
    : [];
  if (distanceKm === null || days === null || days < 1 || waypoints.length < 2 || points.length < 2) return null;
  return { distanceKm, days: Math.max(1, Math.round(days)), waypoints: waypoints.slice(0, 5), points: points.slice(0, 12) };
}

export async function planJourney(deps: PlanDeps, req: QilvJourneyPlanRequest): Promise<Omit<QilvJourneyPlanData, 'journeyId'>> {
  const origin = resolveCity(req.origin);
  const dest = resolveCity(req.destination);
  if (!origin || !dest) throw new AppError('QILV_UNKNOWN_CITY');
  const via = (req.waypoints ?? []).map((w) => resolveCity(w)).filter((c): c is { id: string; city: QilvCity } => !!c);
  const transport = classifyTransport(req.transport);
  const chain = [origin.city, ...via.map((v) => v.city), dest.city];

  const fallback = (): { distanceKm: number; days: number; waypoints: QilvWaypoint[]; points: [number, number][] } => {
    let direct = 0;
    for (let i = 1; i < chain.length; i++) direct += haversineKm(chain[i - 1]!, chain[i]!);
    const { factor, dailyKm } = MODE_FACTORS[transport.category];
    const distanceKm = Math.max(8, Math.round(direct * factor));
    return {
      distanceKm,
      days: Math.max(1, Math.round(distanceKm / dailyKm)),
      waypoints: chain.map((c) => ({ name: c.name, lat: c.lat, lng: c.lng })),
      points: chain.map((c) => [c.lng, c.lat] as [number, number]),
    };
  };

  let plan = fallback();
  try {
    deps.quota.consume({ resource: 'generalModel' });
    const raw = await deps.model.chatJson(
      {
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: `起点：${origin.city.name}；终点：${dest.city.name}；途经：${via.map((v) => v.city.name).join('、') || '无'}；交通方式：${req.transport}` },
        ],
      },
      AbortSignal.timeout(12_000),
    );
    plan = parseModelPlan(raw) ?? fallback();
  } catch {
    // 模型不可用/超时/输出不合法：规则降级，估算仍完整返回（B1 修订：估算可空，但规则路径总能给出可信量级）
  }

  return {
    distanceKm: plan.distanceKm,
    daysApprox: plan.days,
    waypoints: plan.waypoints,
    transport,
    routeForDisplay: { points: plan.points },
    capturedAt: new Date(deps.clock.now()).toISOString(),
    disclaimer: DISCLAIMER,
  };
}

/**
 * mock 模式的［示意］规划（contracts/mock 规则：示意数据必须可识别）。
 * 与 live 同源规则：按请求的起终点/途经/交通方式计算，未知城市同样 404，不返回固定示例。
 */
export function mockPlan(clock: Clock, req: QilvJourneyPlanRequest): Omit<QilvJourneyPlanData, 'journeyId'> {
  const origin = resolveCity(req.origin);
  const dest = resolveCity(req.destination);
  if (!origin || !dest) throw new AppError('QILV_UNKNOWN_CITY');
  const via = (req.waypoints ?? []).map((w) => resolveCity(w)).filter((c): c is { id: string; city: QilvCity } => !!c);
  const transport = classifyTransport(req.transport);
  const chain = [origin.city, ...via.map((v) => v.city), dest.city];

  let direct = 0;
  for (let i = 1; i < chain.length; i++) direct += haversineKm(chain[i - 1]!, chain[i]!);
  const { factor, dailyKm } = MODE_FACTORS[transport.category];
  const distanceKm = Math.max(8, Math.round(direct * factor));

  return {
    distanceKm,
    daysApprox: Math.max(1, Math.round(distanceKm / dailyKm)),
    waypoints: chain.map((c) => ({ name: `［示意］${c.name}`, lat: c.lat, lng: c.lng })),
    transport,
    routeForDisplay: { points: chain.map((c) => [c.lng, c.lat] as [number, number]) },
    capturedAt: new Date(clock.now()).toISOString(),
    disclaimer: DISCLAIMER,
  };
}
