import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeStackedBarSegments,
  computeStarterRemainingSummary,
  formatCompactTokens
} from './billingDisplay';
import type { EntitlementSummary } from '../web/types';

function makeStarterEntitlement(overrides: Partial<EntitlementSummary> = {}): EntitlementSummary {
  return {
    id: 'ent_1',
    planId: 'starter',
    planName: 'Starter',
    status: 'active',
    priceInr: 649,
    oneTime: true,
    autoRenew: false,
    byokAllowed: true,
    agentsAllowed: false,
    teamAllowed: false,
    inputBaseAllowance: 6_000_000,
    inputGiftAllowance: 4_000_000,
    inputTotalAllowance: 10_000_000,
    inputRemaining: 10_000_000,
    inputUsed: 0,
    outputBaseAllowance: 2_000_000,
    outputGiftAllowance: 1_000_000,
    outputTotalAllowance: 3_000_000,
    outputRemaining: 3_000_000,
    outputUsed: 0,
    cacheReadTotal: 0,
    cacheWriteTotal: 0,
    reasoningTotal: 0,
    limitReached: false,
    purchasedAt: '2026-12-01T00:00:00.000Z',
    perModel: [],
    ...overrides
  };
}

test('formatCompactTokens renders compact millions, thousands, and integers cleanly', () => {
  assert.equal(formatCompactTokens(10_000_000), '10M');
  assert.equal(formatCompactTokens(2_400_000), '2.4M');
  assert.equal(formatCompactTokens(45_200), '45.2K');
  assert.equal(formatCompactTokens(512), '512');
  assert.equal(formatCompactTokens(-50), '0');
});

test('computeStackedBarSegments splits base usage before dipping into gift allowance', () => {
  const withinBase = computeStackedBarSegments(3_000_000, 6_000_000, 4_000_000);
  assert.equal(withinBase.baseUsed, 3_000_000);
  assert.equal(withinBase.giftUsed, 0);
  assert.equal(withinBase.basePct, 30);
  assert.equal(withinBase.giftPct, 0);
  assert.equal(withinBase.remaining, 7_000_000);

  const dippingGift = computeStackedBarSegments(8_000_000, 6_000_000, 4_000_000);
  assert.equal(dippingGift.baseUsed, 6_000_000);
  assert.equal(dippingGift.giftUsed, 2_000_000);
  assert.equal(dippingGift.basePct, 60);
  assert.equal(dippingGift.giftPct, 20);
  assert.equal(dippingGift.remaining, 2_000_000);
  assert.equal(dippingGift.usedPct, 80);

  const clampedOverflow = computeStackedBarSegments(15_000_000, 6_000_000, 4_000_000);
  assert.equal(clampedOverflow.clampedUsed, 10_000_000);
  assert.equal(clampedOverflow.remaining, 0);
  assert.equal(clampedOverflow.usedPct, 100);
});

test('computeStarterRemainingSummary treats null/free as BYOK and tracks Starter limits accurately', () => {
  const unauth = computeStarterRemainingSummary(null);
  assert.equal(unauth.isStarter, false);
  assert.equal(unauth.composerLabel, 'BYOK');

  const freePlan = computeStarterRemainingSummary(
    makeStarterEntitlement({ planId: 'free', planName: 'Free', inputTotalAllowance: 0, outputTotalAllowance: 0 })
  );
  assert.equal(freePlan.isStarter, false);
  assert.equal(freePlan.composerLabel, 'BYOK');

  const midStarter = computeStarterRemainingSummary(
    makeStarterEntitlement({
      inputRemaining: 8_000_000,
      inputUsed: 2_000_000,
      outputRemaining: 1_500_000,
      outputUsed: 1_500_000
    })
  );
  assert.equal(midStarter.isStarter, true);
  assert.equal(midStarter.inputRemainingPct, 80);
  assert.equal(midStarter.outputRemainingPct, 50);
  assert.equal(midStarter.overallRemainingPct, 50);
  assert.equal(midStarter.composerLabel, '50%');

  const exhausted = computeStarterRemainingSummary(
    makeStarterEntitlement({
      status: 'exhausted',
      limitReached: true,
      inputRemaining: 100_000,
      outputRemaining: 0
    })
  );
  assert.equal(exhausted.limitReached, true);
  assert.equal(exhausted.overallRemainingPct, 0);
  assert.equal(exhausted.composerLabel, '0%');
});
