import { useMemo, useState } from 'react';
import { AlertTriangle, BarChart3, ChevronDown, Gift, KeyRound, X } from 'lucide-react';
import {
  STARTER_INPUT_MODELS,
  STARTER_OUTPUT_MODELS,
  STARTER_PLAN
} from '../../lib/starterPlan';
import type { EntitlementSummary } from '../../web/types';

export interface StarterUsageTotals {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface StarterModelUsage {
  modelId: string;
  input: number;
  output: number;
}

interface StarterUsagePanelProps {
  totals: StarterUsageTotals;
  perModel: StarterModelUsage[];
  onClose: () => void;
  entitlement?: EntitlementSummary | null;
  onUpgradePlan?: () => void;
}

function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(Math.round(value));
}

/**
 * One usage row with a base + gift stacked bar. The bar fills against the base
 * allowance first (solid tone); usage beyond the base draws the gift segment in
 * green, so the user sees "base used, now dipping into the gift".
 */
function GiftBar({
  label,
  used,
  base,
  gift,
  tone,
  giftTone
}: {
  label: string;
  used: number;
  base: number;
  gift: number;
  tone: string;
  giftTone: string;
}) {
  const total = Math.max(1, base + gift);
  const basePct = base > 0 ? Math.min(100, (Math.min(used, base) / total) * 100) : 0;
  const giftPct = used > base && total > 0 ? Math.min(100 - basePct, ((used - base) / total) * 100) : 0;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-ink-2">{label}</span>
        <span className="font-mono tabular-nums text-ink-3">
          {formatTokens(used)} / {formatTokens(total)}
          <span className="ml-1 text-emerald-500">+{formatTokens(gift)} gift</span>
        </span>
      </div>
      <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
        <div className={`h-full ${tone}`} style={{ width: `${basePct}%` }} />
        <div className={`h-full ${giftTone}`} style={{ width: `${giftPct}%` }} />
      </div>
    </div>
  );
}

/**
 * Token usage panel: renders Free · BYOK state when the user has not unlocked
 * Starter yet, or live Starter stacked Base + Gift bars (6M+4M in, 2M+1M out).
 */
export default function StarterUsagePanel({
  totals,
  perModel,
  onClose,
  entitlement,
  onUpgradePlan
}: StarterUsagePanelProps) {
  const [collapsed, setCollapsed] = useState(false);

  const isFreePlan = entitlement?.planId === 'free';
  const effectiveTotals: StarterUsageTotals =
    entitlement?.planId === 'starter'
      ? {
          input: entitlement.inputUsed,
          output: entitlement.outputUsed,
          reasoning: entitlement.reasoningTotal,
          cacheRead: entitlement.cacheReadTotal,
          cacheWrite: entitlement.cacheWriteTotal
        }
      : totals;

  const inputBase = entitlement?.inputBaseAllowance || STARTER_PLAN.baseInputTokens;
  const inputGift = entitlement?.inputGiftAllowance || STARTER_PLAN.giftInputTokens;
  const outputBase = entitlement?.outputBaseAllowance || STARTER_PLAN.baseOutputTokens;
  const outputGift = entitlement?.outputGiftAllowance || STARTER_PLAN.giftOutputTokens;
  const totalInputAllowance = inputBase + inputGift;
  const totalOutputAllowance = outputBase + outputGift;

  const inputPct = Math.min(100, Math.round((effectiveTotals.input / totalInputAllowance) * 100));
  const outputPct = Math.min(100, Math.round((effectiveTotals.output / totalOutputAllowance) * 100));

  const effectivePerModel =
    entitlement?.planId === 'starter' && entitlement.perModel.length > 0
      ? entitlement.perModel
      : perModel;

  const models = useMemo(() => {
    const byId = new Map(effectivePerModel.map((entry) => [entry.modelId, entry]));
    return [...STARTER_INPUT_MODELS, ...STARTER_OUTPUT_MODELS].map((model) => ({
      model,
      usage: byId.get(model.id) ?? { modelId: model.id, input: 0, output: 0 }
    }));
  }, [effectivePerModel]);

  return (
    <div className="w-[310px] rounded-xl border border-line bg-surface/95 shadow-xl backdrop-blur">
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
          <BarChart3 size={13} className="text-accent" />
          Token usage
          <span className="ml-1 rounded-md border border-line bg-surface-2 px-1.5 py-px font-mono text-[9.5px] uppercase tracking-wide text-ink-4">
            {isFreePlan ? 'Free · BYOK' : STARTER_PLAN.name}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            className="rounded p-0.5 text-ink-4 hover:text-ink cursor-pointer"
            title={collapsed ? 'Expand' : 'Collapse'}
          >
            <ChevronDown size={13} className={collapsed ? '' : 'rotate-180'} />
          </button>
          <button type="button" onClick={onClose} className="rounded p-0.5 text-ink-4 hover:text-ink cursor-pointer" title="Close">
            <X size={13} />
          </button>
        </div>
      </div>

      {!collapsed && isFreePlan && (
        <div className="space-y-3 px-3 py-3">
          <div className="rounded-lg border border-line bg-surface-2/60 p-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ink">
              <KeyRound size={12} className="text-accent" />
              Unlimited local turns via BYOK
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-ink-3">
              Your Free account uses your own provider keys with <span className="font-mono text-ink">0</span> managed Starter tokens.
            </p>
          </div>
          <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-2.5 text-[11px]">
            <div className="font-semibold text-emerald-500">Starter · ₹649 One-Time</div>
            <div className="mt-0.5 text-ink-2">
              10M input (6M + 4M GIFT) &amp; 3M output (2M + 1M GIFT). Never expires.
            </div>
            {onUpgradePlan && (
              <button
                type="button"
                onClick={onUpgradePlan}
                className="mt-2 w-full rounded-lg bg-accent-strong px-2.5 py-1.5 text-[11px] font-semibold text-white transition-opacity hover:opacity-90 cursor-pointer"
              >
                Upgrade to Starter · ₹649
              </button>
            )}
          </div>
        </div>
      )}

      {!collapsed && !isFreePlan && (
        <div className="space-y-3 px-3 py-2.5">
          {entitlement?.limitReached && (
            <div className="flex items-center gap-2 rounded-lg border border-warn/40 bg-warn/10 px-2.5 py-1.5 text-[11px] text-warn">
              <AlertTriangle size={13} className="shrink-0" />
              <span>Starter limit reached — BYOK remains active.</span>
            </div>
          )}

          {/* Gift banner */}
          <div className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5">
            <Gift size={13} className="shrink-0 text-emerald-500" />
            <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
              Gift included: +{formatTokens(inputGift)} input · +{formatTokens(outputGift)} output
            </span>
          </div>

          <GiftBar
            label="Input"
            used={effectiveTotals.input}
            base={inputBase}
            gift={inputGift}
            tone="bg-chart-1"
            giftTone="bg-emerald-500"
          />
          <GiftBar
            label="Output"
            used={effectiveTotals.output}
            base={outputBase}
            gift={outputGift}
            tone="bg-chart-2"
            giftTone="bg-emerald-500"
          />

          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="text-ink-3">Reasoning</span>
              <span className="font-mono tabular-nums text-ink-2">{formatTokens(effectiveTotals.reasoning)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-ink-3">Cache read</span>
              <span className="font-mono tabular-nums text-ink-2">{formatTokens(effectiveTotals.cacheRead)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-ink-3">Cache write</span>
              <span className="font-mono tabular-nums text-ink-2">{formatTokens(effectiveTotals.cacheWrite)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-ink-3">Remaining</span>
              <span className="font-mono tabular-nums text-ink-2">
                {Math.max(0, 100 - Math.max(inputPct, outputPct))}%
              </span>
            </div>
          </div>

          <div className="space-y-1.5 border-t border-line pt-2">
            {models.map(({ model, usage }) => (
              <div key={model.id} className="flex items-center justify-between text-[11px]">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${model.role === 'input' ? 'bg-chart-1' : 'bg-chart-2'}`}
                  />
                  <span className="truncate text-ink-2">{model.name}</span>
                </span>
                <span className="shrink-0 font-mono tabular-nums text-ink-3">
                  {formatTokens(usage.input)} in · {formatTokens(usage.output)} out
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}