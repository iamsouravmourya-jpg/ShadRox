import { AlertTriangle, Gift, KeyRound, ShieldCheck } from 'lucide-react';
import {
  STARTER_INPUT_MODELS,
  STARTER_OUTPUT_MODELS,
  STARTER_PLAN
} from '../../lib/starterPlan';
import type { EntitlementSummary } from '../types';

export function formatTokenAmount(value: number): string {
  if (value >= 1_000_000) {
    const millions = value / 1_000_000;
    return Number.isInteger(millions) ? `${millions}M` : `${millions.toFixed(1)}M`;
  }
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(Math.max(0, Math.round(value)));
}

function StackedTokenBar({
  label,
  used,
  base,
  gift,
  baseTone
}: {
  label: string;
  used: number;
  base: number;
  gift: number;
  baseTone: string;
}) {
  const total = Math.max(1, base + gift);
  const clampedUsed = Math.max(0, Math.min(total, used));
  const baseUsed = Math.min(clampedUsed, base);
  const giftUsed = Math.max(0, clampedUsed - base);
  const basePct = (baseUsed / total) * 100;
  const giftPct = (giftUsed / total) * 100;
  const remaining = Math.max(0, total - clampedUsed);

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
        <span className="font-medium text-ink">{label}</span>
        <span className="font-mono text-[11px] tabular-nums text-ink-3">
          {formatTokenAmount(clampedUsed)} used ·{' '}
          <strong className="font-semibold text-ink">{formatTokenAmount(remaining)} left</strong> /{' '}
          {formatTokenAmount(total)}{' '}
          <span className="text-ok">
            ({formatTokenAmount(base)} + {formatTokenAmount(gift)} GIFT)
          </span>
        </span>
      </div>
      <div className="flex h-2.5 w-full overflow-hidden rounded-full border border-line bg-base-2">
        <div
          className={`h-full transition-all duration-300 ${baseTone}`}
          style={{ width: `${basePct}%` }}
          title={`Base used: ${formatTokenAmount(baseUsed)} / ${formatTokenAmount(base)}`}
        />
        <div
          className="h-full bg-ok transition-all duration-300"
          style={{ width: `${giftPct}%` }}
          title={`Gift used: ${formatTokenAmount(giftUsed)} / ${formatTokenAmount(gift)}`}
        />
      </div>
    </div>
  );
}

interface UsageTokenVisualizerProps {
  entitlement: EntitlementSummary | null;
  previewStarter?: boolean;
  onUpgradeClick?: () => void;
}

export function UsageTokenVisualizer({
  entitlement,
  previewStarter = false,
  onUpgradeClick
}: UsageTokenVisualizerProps) {
  const isStarter = previewStarter || entitlement?.planId === 'starter';

  if (!isStarter) {
    return (
      <div className="rounded-2xl border border-line bg-surface p-6 shadow-[var(--shadow-panel)]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-ink">Free Plan · BYOK</span>
              <span className="rounded-md border border-accent-line bg-accent-soft px-2 py-0.5 font-mono text-[10px] uppercase tracking-wide text-accent">
                Active
              </span>
            </div>
            <p className="mt-1.5 text-sm text-ink-3">
              Unlimited local turns using your own Gemini, Groq, Anthropic, OpenAI, or Ollama API
              keys. Platform token grant is <span className="font-mono tabular-nums text-ink">0</span>.
            </p>
          </div>
          {onUpgradeClick && (
            <button
              type="button"
              onClick={onUpgradeClick}
              className="rounded-xl bg-accent-strong px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Upgrade to Starter · ₹649
            </button>
          )}
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-line bg-base-2 p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-ink">
              <KeyRound className="h-4 w-4 text-accent" />
              Bring Your Own Key (BYOK)
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-3">
              Always unlocked on Free and Starter. Keys remain on your device in OS-encrypted
              storage.
            </p>
          </div>
          <div className="rounded-xl border border-line bg-base-2 p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-ink">
              <ShieldCheck className="h-4 w-4 text-ok" />
              Single-Agent Local Workspace
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-3">
              Full code editor, live preview, Git integration, and terminal — zero monthly lock-in.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const inputBase = entitlement?.inputBaseAllowance ?? STARTER_PLAN.baseInputTokens;
  const inputGift = entitlement?.inputGiftAllowance ?? STARTER_PLAN.giftInputTokens;
  const outputBase = entitlement?.outputBaseAllowance ?? STARTER_PLAN.baseOutputTokens;
  const outputGift = entitlement?.outputGiftAllowance ?? STARTER_PLAN.giftOutputTokens;
  const inputUsed = entitlement?.inputUsed ?? (previewStarter ? 2_400_000 : 0);
  const outputUsed = entitlement?.outputUsed ?? (previewStarter ? 680_000 : 0);
  const cacheRead = entitlement?.cacheReadTotal ?? (previewStarter ? 920_000 : 0);
  const cacheWrite = entitlement?.cacheWriteTotal ?? (previewStarter ? 180_000 : 0);
  const reasoning = entitlement?.reasoningTotal ?? (previewStarter ? 140_000 : 0);
  const limitReached = entitlement?.limitReached ?? false;

  const byModel = new Map((entitlement?.perModel ?? []).map((entry) => [entry.modelId, entry]));

  return (
    <div className="rounded-2xl border border-line bg-surface p-6 shadow-[var(--shadow-panel)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <div className="flex items-center gap-2.5">
          <span className="font-display text-[16px] font-bold text-ink">Starter Token Pool</span>
          <span className="rounded-md border border-accent-line bg-accent-soft px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-accent tabular-nums">
            ₹649 One-Time
          </span>
        </div>
        <div className="flex items-center gap-2 text-xs text-ink-3">
          <Gift className="h-3.5 w-3.5 text-ok" />
          <span className="font-mono tabular-nums">
            6M + 4M GIFT input · 2M + 1M GIFT output
          </span>
        </div>
      </div>

      {limitReached && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3 text-xs text-warn"
        >
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>Starter limit reached — switch to BYOK or top up another Starter pack.</span>
          </div>
          {onUpgradeClick && (
            <button
              type="button"
              onClick={onUpgradeClick}
              className="rounded-lg bg-warn px-3 py-1.5 text-[11px] font-bold text-ink-950 cursor-pointer"
            >
              Buy Starter Pack · ₹649
            </button>
          )}
        </div>
      )}

      <div className="mt-5 space-y-4">
        <StackedTokenBar
          label="Input Allowance"
          used={inputUsed}
          base={inputBase}
          gift={inputGift}
          baseTone="bg-accent"
        />
        <StackedTokenBar
          label="Output Allowance"
          used={outputUsed}
          base={outputBase}
          gift={outputGift}
          baseTone="bg-cool"
        />
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3 rounded-xl border border-line bg-base-2 p-3.5 sm:grid-cols-4">
        <div>
          <div className="text-[11px] text-ink-4">Cache read (free)</div>
          <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-ink">
            {formatTokenAmount(cacheRead)}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-ink-4">Cache write</div>
          <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-ink">
            {formatTokenAmount(cacheWrite)}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-ink-4">Reasoning</div>
          <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-ink">
            {formatTokenAmount(reasoning)}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-ink-4">BYOK Status</div>
          <div className="mt-0.5 font-mono text-sm font-semibold text-ok">Always Allowed</div>
        </div>
      </div>

      <div className="mt-5 border-t border-line pt-4">
        <div className="mb-2.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-ink-4">
          <span>Included Starter Models</span>
          <span className="font-mono">90% default / 10% heavy</span>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {[...STARTER_INPUT_MODELS, ...STARTER_OUTPUT_MODELS].map((model) => {
            const stats = byModel.get(model.id);
            return (
              <div
                key={model.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-line bg-base-2 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        model.role === 'input' ? 'bg-accent' : 'bg-cool'
                      }`}
                    />
                    <span className="truncate font-medium text-ink">{model.name}</span>
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] text-ink-4">{model.id}</div>
                </div>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-3">
                  {stats
                    ? `${formatTokenAmount(stats.input)} in · ${formatTokenAmount(stats.output)} out`
                    : model.tag}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
