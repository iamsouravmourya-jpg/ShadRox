import type { EntitlementSummary } from '../web/types';
import { STARTER_PLAN } from './starterPlan';

export interface StackedBarSegments {
  total: number;
  clampedUsed: number;
  baseUsed: number;
  giftUsed: number;
  remaining: number;
  basePct: number;
  giftPct: number;
  usedPct: number;
}

export function formatCompactTokens(value: number): string {
  const safe = Math.max(0, Number.isFinite(value) ? value : 0);
  if (safe >= 1_000_000) {
    const millions = safe / 1_000_000;
    return Number.isInteger(millions) ? `${millions}M` : `${millions.toFixed(1)}M`;
  }
  if (safe >= 1_000) return `${(safe / 1_000).toFixed(1)}K`;
  return String(Math.round(safe));
}

export function computeStackedBarSegments(used: number, base: number, gift: number): StackedBarSegments {
  const safeBase = Math.max(0, Number.isFinite(base) ? base : 0);
  const safeGift = Math.max(0, Number.isFinite(gift) ? gift : 0);
  const total = Math.max(1, safeBase + safeGift);
  const clampedUsed = Math.max(0, Math.min(total, Number.isFinite(used) ? used : 0));
  const baseUsed = Math.min(clampedUsed, safeBase);
  const giftUsed = Math.max(0, clampedUsed - safeBase);
  const remaining = Math.max(0, total - clampedUsed);
  const basePct = (baseUsed / total) * 100;
  const giftPct = (giftUsed / total) * 100;
  const usedPct = Math.min(100, Math.round((clampedUsed / total) * 100));

  return {
    total,
    clampedUsed,
    baseUsed,
    giftUsed,
    remaining,
    basePct,
    giftPct,
    usedPct
  };
}

export interface StarterRemainingSummary {
  isStarter: boolean;
  limitReached: boolean;
  inputRemaining: number;
  inputTotal: number;
  inputRemainingPct: number;
  outputRemaining: number;
  outputTotal: number;
  outputRemainingPct: number;
  overallRemainingPct: number;
  composerLabel: string;
}

export function computeStarterRemainingSummary(
  entitlement: EntitlementSummary | null | undefined
): StarterRemainingSummary {
  if (!entitlement || entitlement.planId !== 'starter') {
    return {
      isStarter: false,
      limitReached: false,
      inputRemaining: 0,
      inputTotal: 0,
      inputRemainingPct: 0,
      outputRemaining: 0,
      outputTotal: 0,
      outputRemainingPct: 0,
      overallRemainingPct: 0,
      composerLabel: 'BYOK'
    };
  }

  const inputTotal = Math.max(1, entitlement.inputTotalAllowance || STARTER_PLAN.inputTokens);
  const outputTotal = Math.max(1, entitlement.outputTotalAllowance || STARTER_PLAN.outputTokens);
  const inputRemaining = Math.max(0, entitlement.inputRemaining);
  const outputRemaining = Math.max(0, entitlement.outputRemaining);

  const inputRemainingPct = Math.min(100, Math.max(0, Math.round((inputRemaining / inputTotal) * 100)));
  const outputRemainingPct = Math.min(100, Math.max(0, Math.round((outputRemaining / outputTotal) * 100)));
  const overallRemainingPct = entitlement.limitReached
    ? 0
    : Math.min(inputRemainingPct, outputRemainingPct);

  return {
    isStarter: true,
    limitReached: entitlement.limitReached,
    inputRemaining,
    inputTotal,
    inputRemainingPct,
    outputRemaining,
    outputTotal,
    outputRemainingPct,
    overallRemainingPct,
    composerLabel: entitlement.limitReached ? '0%' : `${overallRemainingPct}%`
  };
}
