import { STARTER_HEAVY_OUTPUT, STARTER_MODELS, type StarterModel } from './starterPlan.js';

export interface AdminModelRate {
  id: string;
  name: string;
  role: 'input' | 'output';
  ratePerM: number;
  cachedRatePerM?: number | null;
  contextWindow: number;
  tag: string;
  enabled: boolean;
  heavySharePct: number;
}

export interface AdminUserMetricRow {
  id: string;
  email: string;
  role: 'user' | 'admin' | 'review';
  status: 'active' | 'blocked' | 'deleted';
  createdAt: string;
  lastActiveAt: string | null;
}

export interface AdminEntitlementMetricRow {
  id: string;
  userId: string;
  planId: 'free' | 'starter' | string;
  status: string;
  inputBaseAllowance: number;
  inputGiftAllowance: number;
  inputRemaining: number;
  outputBaseAllowance: number;
  outputGiftAllowance: number;
  outputRemaining: number;
  limitReached: boolean;
  purchasedAt: string | null;
}

export interface AdminLedgerMetricRow {
  id: string;
  userId: string;
  kind: 'usage' | 'grant' | 'reset' | 'adjustment' | 'refund';
  modelId: string;
  role: string;
  inputDelta: number;
  outputDelta: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  costInr: number;
  actorId: string | null;
  createdAt: string;
}

export interface AdminPaymentMetricRow {
  id: string;
  userId: string;
  provider: string;
  externalOrderId: string;
  externalPaymentId: string | null;
  amountInr: number;
  status: 'created' | 'paid' | 'failed' | 'refunded';
  signatureVerified: boolean;
  createdAt: string;
}

export interface DailySeriesPoint {
  date: string; // YYYY-MM-DD
  label: string;
  signups: number;
  inputTokens: number;
  outputTokens: number;
  burnInr: number;
  limitHits: number;
  perModelTokens: Record<string, number>;
}

export interface SuspiciousAlert {
  id: string;
  severity: 'high' | 'medium';
  code: 'BURN_SPIKE' | 'RAPID_GRANTS' | 'LARGE_GRANT' | 'HIGH_PER_USER_BURN' | 'PAYMENT_FAIL_SPIKE';
  title: string;
  detail: string;
  createdAt: string;
}

export interface OverviewAnalytics {
  cards: {
    totalUsers: number;
    active7d: number;
    starterGrants: number;
    tokensUsedToday: number;
    apiBurnInr: number;
    burnPerStarterUserInr: number;
    heavyModelPct: number;
    totalRevenueInr: number;
    nearLimitCount: number;
    limitHitCount: number;
  };
  series: DailySeriesPoint[];
  perModelTotals: Array<{
    modelId: string;
    name: string;
    role: 'input' | 'output';
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    costInr: number;
    sharePct: number;
  }>;
  alerts: SuspiciousAlert[];
}

function defaultModelMap(customModels?: AdminModelRate[]): Map<string, AdminModelRate> {
  const map = new Map<string, AdminModelRate>();
  for (const m of STARTER_MODELS as StarterModel[]) {
    map.set(m.id, {
      id: m.id,
      name: m.name,
      role: m.role,
      ratePerM: m.ratePerM,
      cachedRatePerM: m.cachedRatePerM ?? null,
      contextWindow: m.contextWindow,
      tag: m.tag,
      enabled: true,
      heavySharePct: m.id === STARTER_HEAVY_OUTPUT.id ? 10 : m.role === 'output' ? 90 : 0
    });
  }
  if (customModels) {
    for (const cm of customModels) {
      map.set(cm.id, cm);
    }
  }
  return map;
}

export function calculateUsageCostInr(input: {
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  models?: AdminModelRate[];
}): number {
  const map = defaultModelMap(input.models);
  const model = map.get(input.modelId);
  const inRate = model?.role === 'input' ? model.ratePerM : 9.78;
  const outRate = model?.role === 'output' ? model.ratePerM : 45.97;
  const cacheRate = model?.cachedRatePerM ?? inRate * 0.12;

  const inCost = (Math.max(0, input.inputTokens) / 1_000_000) * inRate;
  const outCost = (Math.max(0, input.outputTokens) / 1_000_000) * outRate;
  const cacheCost = (Math.max(0, input.cacheReadTokens ?? 0) / 1_000_000) * cacheRate;
  return Number((inCost + outCost + cacheCost).toFixed(4));
}

function toDayKey(dateInput: Date | string): string {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function shortDayLabel(dayKey: string): string {
  const [, m, d] = dayKey.split('-');
  return `${m}/${d}`;
}

export function detectSuspiciousActivity(input: {
  ledger: AdminLedgerMetricRow[];
  payments: AdminPaymentMetricRow[];
  burnPerStarterUserInr: number;
  burnAlertThresholdInr?: number;
  now?: Date;
}): SuspiciousAlert[] {
  const now = input.now ?? new Date();
  const alerts: SuspiciousAlert[] = [];
  const burnThreshold = input.burnAlertThresholdInr ?? 270;

  if (input.burnPerStarterUserInr > burnThreshold) {
    alerts.push({
      id: 'alert_high_per_user_burn',
      severity: 'high',
      code: 'HIGH_PER_USER_BURN',
      title: 'Starter API burn exceeds target ceiling',
      detail: `Average burn is ₹${input.burnPerStarterUserInr.toFixed(2)}/Starter user (target ≤ ₹${burnThreshold}).`,
      createdAt: now.toISOString()
    });
  }

  const oneHourAgo = now.getTime() - 60 * 60 * 1000;
  const recentGrants = input.ledger.filter(
    (entry) =>
      (entry.kind === 'grant' || entry.kind === 'adjustment') &&
      new Date(entry.createdAt).getTime() >= oneHourAgo &&
      (entry.inputDelta > 0 || entry.outputDelta > 0)
  );
  if (recentGrants.length >= 3) {
    alerts.push({
      id: 'alert_rapid_grants',
      severity: 'high',
      code: 'RAPID_GRANTS',
      title: 'Burst of manual token grants detected',
      detail: `${recentGrants.length} manual token grants recorded in the last 60 minutes.`,
      createdAt: now.toISOString()
    });
  }

  const largeGrant = input.ledger.find(
    (entry) =>
      (entry.kind === 'grant' || entry.kind === 'adjustment') &&
      (entry.inputDelta >= 20_000_000 || entry.outputDelta >= 6_000_000)
  );
  if (largeGrant) {
    alerts.push({
      id: `alert_large_grant_${largeGrant.id}`,
      severity: 'medium',
      code: 'LARGE_GRANT',
      title: 'Unusually large manual token grant',
      detail: `Grant of +${(largeGrant.inputDelta / 1_000_000).toFixed(1)}M in / +${(largeGrant.outputDelta / 1_000_000).toFixed(1)}M out issued.`,
      createdAt: largeGrant.createdAt
    });
  }

  // Daily burn spike: today vs prior 7-day daily average
  const todayKey = toDayKey(now);
  const dailyBurn = new Map<string, number>();
  for (const row of input.ledger) {
    if (row.kind !== 'usage') continue;
    const key = toDayKey(row.createdAt);
    dailyBurn.set(key, (dailyBurn.get(key) ?? 0) + Math.max(0, row.costInr));
  }
  const todayBurn = dailyBurn.get(todayKey) ?? 0;
  const priorDays = [...dailyBurn.entries()].filter(([k]) => k !== todayKey).map(([, v]) => v);
  const priorAvg = priorDays.length > 0 ? priorDays.reduce((a, b) => a + b, 0) / priorDays.length : 0;
  if (priorAvg > 5 && todayBurn >= priorAvg * 2.5) {
    alerts.push({
      id: 'alert_burn_spike',
      severity: 'high',
      code: 'BURN_SPIKE',
      title: 'Daily API burn spike detected',
      detail: `Today's burn (₹${todayBurn.toFixed(2)}) is ${(todayBurn / priorAvg).toFixed(1)}× the recent daily average.`,
      createdAt: now.toISOString()
    });
  }

  const failsByUser = new Map<string, number>();
  for (const p of input.payments) {
    if (p.status === 'failed') {
      failsByUser.set(p.userId, (failsByUser.get(p.userId) ?? 0) + 1);
    }
  }
  const flaggedFailUser = [...failsByUser.entries()].find(([, count]) => count >= 3);
  if (flaggedFailUser) {
    alerts.push({
      id: `alert_pay_fail_${flaggedFailUser[0]}`,
      severity: 'medium',
      code: 'PAYMENT_FAIL_SPIKE',
      title: 'Repeated failed payment attempts',
      detail: `User ${flaggedFailUser[0]} recorded ${flaggedFailUser[1]} failed payment orders.`,
      createdAt: now.toISOString()
    });
  }

  return alerts;
}

export function computeOverviewAnalytics(input: {
  users: AdminUserMetricRow[];
  entitlements: AdminEntitlementMetricRow[];
  ledger: AdminLedgerMetricRow[];
  payments: AdminPaymentMetricRow[];
  models?: AdminModelRate[];
  rangeDays?: number;
  burnAlertThresholdInr?: number;
  now?: Date;
}): OverviewAnalytics {
  const now = input.now ?? new Date();
  const rangeDays = Math.min(90, Math.max(7, input.rangeDays ?? 7));
  const activeUsers = input.users.filter((u) => u.status !== 'deleted');
  const sevenDaysAgo = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  const todayKey = toDayKey(now);

  const active7d = activeUsers.filter((u) => {
    const ref = u.lastActiveAt ?? u.createdAt;
    return new Date(ref).getTime() >= sevenDaysAgo;
  }).length;

  const starterGrants = input.entitlements.filter((e) => e.planId === 'starter' && e.status !== 'revoked').length;

  let nearLimitCount = 0;
  let limitHitCount = 0;
  for (const e of input.entitlements) {
    if (e.planId !== 'starter' || e.status === 'revoked') continue;
    const inTotal = Math.max(1, e.inputBaseAllowance + e.inputGiftAllowance);
    const outTotal = Math.max(1, e.outputBaseAllowance + e.outputGiftAllowance);
    const inUsedPct = (inTotal - e.inputRemaining) / inTotal;
    const outUsedPct = (outTotal - e.outputRemaining) / outTotal;
    if (e.limitReached || e.status === 'exhausted' || e.inputRemaining <= 0 || e.outputRemaining <= 0) {
      limitHitCount += 1;
    } else if (inUsedPct >= 0.9 || outUsedPct >= 0.9) {
      nearLimitCount += 1;
    }
  }

  const dayMap = new Map<string, DailySeriesPoint>();
  for (let i = rangeDays - 1; i >= 0; i -= 1) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    const key = toDayKey(d);
    dayMap.set(key, {
      date: key,
      label: shortDayLabel(key),
      signups: 0,
      inputTokens: 0,
      outputTokens: 0,
      burnInr: 0,
      limitHits: 0,
      perModelTokens: {}
    });
  }

  for (const u of activeUsers) {
    const key = toDayKey(u.createdAt);
    const pt = dayMap.get(key);
    if (pt) pt.signups += 1;
  }

  const modelLookup = defaultModelMap(input.models);
  const perModelAgg = new Map<
    string,
    { inputTokens: number; outputTokens: number; cacheReadTokens: number; costInr: number }
  >();
  for (const m of modelLookup.values()) {
    perModelAgg.set(m.id, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costInr: 0 });
  }

  let tokensUsedToday = 0;
  let apiBurnInr = 0;
  let totalOutputTokens = 0;
  let heavyOutputTokens = 0;

  for (const row of input.ledger) {
    if (row.kind !== 'usage') continue;
    const inTok = Math.max(0, Math.abs(row.inputDelta));
    const outTok = Math.max(0, Math.abs(row.outputDelta));
    const cost =
      row.costInr > 0
        ? row.costInr
        : calculateUsageCostInr({
            modelId: row.modelId,
            inputTokens: inTok,
            outputTokens: outTok,
            cacheReadTokens: row.cacheReadTokens,
            models: input.models
          });

    apiBurnInr += cost;
    totalOutputTokens += outTok;
    if (row.modelId === STARTER_HEAVY_OUTPUT.id) {
      heavyOutputTokens += outTok;
    }

    const dayKey = toDayKey(row.createdAt);
    if (dayKey === todayKey) {
      tokensUsedToday += inTok + outTok;
    }

    const pt = dayMap.get(dayKey);
    if (pt) {
      pt.inputTokens += inTok;
      pt.outputTokens += outTok;
      pt.burnInr = Number((pt.burnInr + cost).toFixed(2));
      pt.perModelTokens[row.modelId] = (pt.perModelTokens[row.modelId] ?? 0) + inTok + outTok;
    }

    const curAgg = perModelAgg.get(row.modelId) ?? {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      costInr: 0
    };
    curAgg.inputTokens += inTok;
    curAgg.outputTokens += outTok;
    curAgg.cacheReadTokens += Math.max(0, row.cacheReadTokens);
    curAgg.costInr = Number((curAgg.costInr + cost).toFixed(4));
    perModelAgg.set(row.modelId, curAgg);
  }

  // Attribute current limit-hits onto the last day bucket if none occurred separately
  const latestDay = [...dayMap.values()][dayMap.size - 1];
  if (latestDay) {
    latestDay.limitHits = limitHitCount;
  }

  const totalRevenueInr = input.payments
    .filter((p) => p.status === 'paid')
    .reduce((acc, p) => acc + p.amountInr, 0);

  const burnPerStarterUserInr = starterGrants > 0 ? Number((apiBurnInr / starterGrants).toFixed(2)) : 0;
  const heavyModelPct =
    totalOutputTokens > 0 ? Number(((heavyOutputTokens / totalOutputTokens) * 100).toFixed(1)) : 0;

  const totalModelTokens = [...perModelAgg.values()].reduce(
    (sum, item) => sum + item.inputTokens + item.outputTokens,
    0
  );

  const perModelTotals = [...perModelAgg.entries()].map(([modelId, agg]) => {
    const meta = modelLookup.get(modelId);
    const total = agg.inputTokens + agg.outputTokens;
    return {
      modelId,
      name: meta?.name ?? modelId,
      role: meta?.role ?? (modelId.includes('3.8') || modelId.includes('deepseek') ? 'output' : 'input'),
      inputTokens: agg.inputTokens,
      outputTokens: agg.outputTokens,
      cacheReadTokens: agg.cacheReadTokens,
      costInr: Number(agg.costInr.toFixed(2)),
      sharePct: totalModelTokens > 0 ? Number(((total / totalModelTokens) * 100).toFixed(1)) : 0
    };
  });

  const alerts = detectSuspiciousActivity({
    ledger: input.ledger,
    payments: input.payments,
    burnPerStarterUserInr,
    burnAlertThresholdInr: input.burnAlertThresholdInr,
    now
  });

  return {
    cards: {
      totalUsers: activeUsers.length,
      active7d,
      starterGrants,
      tokensUsedToday,
      apiBurnInr: Number(apiBurnInr.toFixed(2)),
      burnPerStarterUserInr,
      heavyModelPct,
      totalRevenueInr,
      nearLimitCount,
      limitHitCount
    },
    series: [...dayMap.values()],
    perModelTotals,
    alerts
  };
}

/**
 * Neutralize spreadsheet formula prefixes (=, +, -, @, tab, CR) and quote per RFC-4180.
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [headers.map(sanitizeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(sanitizeCsvCell).join(','));
  }
  return lines.join('\n');
}
