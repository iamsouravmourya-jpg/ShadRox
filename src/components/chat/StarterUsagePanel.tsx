import { useMemo, useState } from 'react';
import { BarChart3, ChevronDown, Gift, X } from 'lucide-react';
import {
  STARTER_INPUT_MODELS,
  STARTER_OUTPUT_MODELS,
  STARTER_PLAN
} from '../../lib/starterPlan';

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
  const total = base + gift;
  const basePct = base > 0 ? Math.min(100, (Math.min(used, base) / total) * 100) : 0;
  const giftPct = used > base && total > 0 ? Math.min(100 - basePct, ((used - base) / total) * 100) : 0;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-ink-2">{label}</span>
        <span className="font-mono text-ink-3">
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
 * Cursor-style token usage panel: a top-line allowance bar, input/output/
 * reasoning/cache breakdown, and a per-model in/out list. No cost is shown — the
 * Starter plan is a fixed one-time allowance, not metered billing.
 */
export default function StarterUsagePanel({ totals, perModel, onClose }: StarterUsagePanelProps) {
  const [collapsed, setCollapsed] = useState(false);

  const inputPct = Math.min(100, Math.round((totals.input / STARTER_PLAN.inputTokens) * 100));
  const outputPct = Math.min(100, Math.round((totals.output / STARTER_PLAN.outputTokens) * 100));

  const models = useMemo(() => {
    const byId = new Map(perModel.map((entry) => [entry.modelId, entry]));
    return [...STARTER_INPUT_MODELS, ...STARTER_OUTPUT_MODELS].map((model) => ({
      model,
      usage: byId.get(model.id) ?? { modelId: model.id, input: 0, output: 0 }
    }));
  }, [perModel]);

  return (
    <div className="w-[300px] rounded-xl border border-line bg-popover/95 shadow-xl backdrop-blur">
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
          <BarChart3 size={13} className="text-accent" />
          Token usage
          <span className="ml-1 rounded-md border border-line bg-surface-2 px-1.5 py-px font-mono text-[9.5px] uppercase tracking-wide text-ink-4">
            {STARTER_PLAN.name}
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

      {!collapsed && (
        <div className="space-y-3 px-3 py-2.5">
          {/* Gift banner — the "much better" generous feel */}
          <div className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5">
            <Gift size={13} className="shrink-0 text-emerald-500" />
            <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
              Gift included: +{formatTokens(STARTER_PLAN.giftInputTokens)} input · +{formatTokens(STARTER_PLAN.giftOutputTokens)} output
            </span>
          </div>

          <GiftBar
            label="Input"
            used={totals.input}
            base={STARTER_PLAN.baseInputTokens}
            gift={STARTER_PLAN.giftInputTokens}
            tone="bg-chart-1"
            giftTone="bg-emerald-500"
          />
          <GiftBar
            label="Output"
            used={totals.output}
            base={STARTER_PLAN.baseOutputTokens}
            gift={STARTER_PLAN.giftOutputTokens}
            tone="bg-chart-2"
            giftTone="bg-emerald-500"
          />

          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="text-ink-3">Reasoning</span>
              <span className="font-mono text-ink-2">{formatTokens(totals.reasoning)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-ink-3">Cache read</span>
              <span className="font-mono text-ink-2">{formatTokens(totals.cacheRead)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-ink-3">Cache write</span>
              <span className="font-mono text-ink-2">{formatTokens(totals.cacheWrite)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-ink-3">Remaining</span>
              <span className="font-mono text-ink-2">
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
                <span className="shrink-0 font-mono text-ink-3">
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