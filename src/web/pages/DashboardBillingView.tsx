import { useState } from 'react';
import {
  Activity,
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Gift,
  KeyRound,
  Loader2,
  MailWarning,
  Plus,
  Sparkles,
  Trash2
} from 'lucide-react';
import { webApi } from '../apiClient';
import { formatTokenAmount, UsageTokenVisualizer } from '../components/UsageTokenVisualizer';
import type { EntitlementSummary, PublicApiKey, WebUser } from '../types';

interface DashboardBillingViewProps {
  loading: boolean;
  user: WebUser | null;
  entitlement: EntitlementSummary | null;
  apiKeys: PublicApiKey[];
  onRefresh: () => Promise<unknown>;
  onNavigate: (path: string) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

async function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (window.Razorpay) return true;
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function formatDashboardDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString();
}

export function DashboardBillingView({
  loading,
  user,
  entitlement,
  apiKeys,
  onRefresh,
  onNavigate
}: DashboardBillingViewProps) {
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [verificationLink, setVerificationLink] = useState<string | null>(null);

  const [newKeyName, setNewKeyName] = useState('Desktop Windows App');
  const [createdKeySecret, setCreatedKeySecret] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  const [usageBusy, setUsageBusy] = useState(false);

  const isStarter = entitlement?.planId === 'starter';
  const activeKeyCount = apiKeys.filter((key) => !key.revokedAt).length;
  const latestKeyUse = apiKeys.reduce<string | null>((latest, key) => {
    if (!key.lastUsedAt) return latest;
    if (!latest || Date.parse(key.lastUsedAt) > Date.parse(latest)) return key.lastUsedAt;
    return latest;
  }, null);
  const planStatus =
    entitlement?.status === 'exhausted'
      ? 'Token limit reached'
      : entitlement?.status === 'revoked'
        ? 'Plan revoked'
        : 'Active';

  const handleBuyStarter = async () => {
    if (!user) {
      onNavigate('/auth');
      return;
    }
    setCheckoutBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const order = await webApi.createRazorpayOrder();
      if (order.sandbox && order.sandboxVerification) {
        await webApi.verifyRazorpayPayment(order.sandboxVerification);
        await onRefresh();
        setStatusMessage(
          'Starter plan activated (₹649 one-time sandbox checkout). 10M input + 3M output tokens are now live.'
        );
        return;
      }

      const loaded = await loadRazorpayScript();
      if (!loaded || !window.Razorpay) {
        throw new Error('Could not load Razorpay Checkout script.');
      }

      await new Promise<void>((resolve, reject) => {
        const rzp = new window.Razorpay!({
          key: order.keyId,
          amount: order.amount,
          currency: order.currency,
          name: order.name,
          description: order.description,
          order_id: order.orderId,
          prefill: order.prefill,
          theme: { color: '#7c3aed' },
          handler: async (response: {
            razorpay_order_id: string;
            razorpay_payment_id: string;
            razorpay_signature: string;
          }) => {
            try {
              await webApi.verifyRazorpayPayment(response);
              await onRefresh();
              setStatusMessage('Starter plan activated! 10M input + 3M output tokens unlocked.');
              resolve();
            } catch (err) {
              reject(err);
            }
          },
          modal: {
            ondismiss: () => resolve()
          }
        });
        rzp.open();
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Starter checkout failed.');
    } finally {
      setCheckoutBusy(false);
    }
  };

  const handleResendVerify = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await webApi.resendVerification();
      if (res.alreadyVerified) {
        await onRefresh();
        setStatusMessage('Your email is already verified.');
        return;
      }
      setStatusMessage('Verification email issued.');
      if (res.verificationPreviewUrl) setVerificationLink(res.verificationPreviewUrl);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to resend verification.');
    }
  };

  const handleCreateDesktopKey = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!newKeyName.trim()) return;
    setKeyBusy(true);
    setErrorMessage(null);
    setCreatedKeySecret(null);
    try {
      const res = await webApi.createDesktopKey(newKeyName.trim());
      setCreatedKeySecret(res.apiKey);
      await onRefresh();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not create desktop key.');
    } finally {
      setKeyBusy(false);
    }
  };

  const handleRevokeKey = async (id: string) => {
    setErrorMessage(null);
    try {
      await webApi.revokeDesktopKey(id);
      await onRefresh();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not revoke desktop key.');
    }
  };

  const handleSimulateStarterTurn = async () => {
    setUsageBusy(true);
    setErrorMessage(null);
    try {
      const routed = await webApi.routeModel(
        'Refactor authentication token validation cleanly across modules',
        'context'
      );
      await webApi.recordUsage({
        input: 120_000,
        output: 24_000,
        cacheRead: 40_000,
        reasoning: 8_000,
        modelId: routed.outputModel.id,
        requestId: `web_test_${Date.now()}`
      });
      await onRefresh();
      setStatusMessage(
        `Metered sample turn via ${routed.outputModel.id} (+120K input, +24K output, 40K cached read).`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Usage metering test failed.');
    } finally {
      setUsageBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center text-sm text-ink-3">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Loading account &amp; entitlement…
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-12 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-6">
        <div>
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">
            Account Overview
          </p>
          <h1 className="font-display mt-1 text-3xl font-bold tracking-[-0.03em] text-ink">
            {user ? `Welcome back, ${user.name || user.email}` : 'Your ShadRox Dashboard'}
          </h1>
          <p className="mt-1 text-sm text-ink-3">
            {user
              ? `${user.email} · ${user.emailVerified ? 'Email verified' : 'Email not verified'}`
              : 'Sign in to see your plan, usage, and desktop keys.'}
          </p>
        </div>

        {!user ? (
          <a
            href="/auth"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/auth');
            }}
            className="rounded-xl bg-accent-strong px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90"
          >
            Sign in / Create Free Account
          </a>
        ) : (
          entitlement?.planId === 'starter' &&
          !entitlement.limitReached && (
            <button
              type="button"
              disabled={usageBusy}
              onClick={() => void handleSimulateStarterTurn()}
              className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-4 py-2 text-xs font-semibold text-ink transition-colors hover:border-accent-line disabled:opacity-50 cursor-pointer"
            >
              {usageBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 text-accent" />}
              Test Usage Metering
            </button>
          )
        )}
      </div>

      {user && (
        <section aria-label="Account summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <article className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-panel)]">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-3">
              <CreditCard className="h-4 w-4 text-accent" />
              Current plan
            </div>
            <p className="mt-3 font-display text-xl font-bold tabular-nums text-ink">
              {isStarter ? 'Starter · ₹649' : 'Free · BYOK'}
            </p>
            <p className={`mt-1 text-xs ${entitlement?.limitReached ? 'font-medium text-warn' : 'text-ink-3'}`}>
              {isStarter
                ? `${planStatus}${entitlement?.purchasedAt ? ` · Since ${formatDashboardDate(entitlement.purchasedAt)}` : ''}`
                : 'Active · Bring your own provider key'}
            </p>
          </article>

          <article className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-panel)]">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-3">
              <Activity className="h-4 w-4 text-accent" />
              Input balance
            </div>
            <p className="mt-3 font-display text-xl font-bold tabular-nums text-ink">
              {isStarter ? formatTokenAmount(entitlement.inputRemaining) : 'BYOK'}
            </p>
            <p className="mt-1 text-xs tabular-nums text-ink-3">
              {isStarter
                ? `${formatTokenAmount(entitlement.inputUsed)} used of ${formatTokenAmount(entitlement.inputTotalAllowance)}`
                : 'No platform token allowance on Free'}
            </p>
          </article>

          <article className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-panel)]">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-3">
              <Activity className="h-4 w-4 text-cool" />
              Output balance
            </div>
            <p className="mt-3 font-display text-xl font-bold tabular-nums text-ink">
              {isStarter ? formatTokenAmount(entitlement.outputRemaining) : 'BYOK'}
            </p>
            <p className="mt-1 text-xs tabular-nums text-ink-3">
              {isStarter
                ? `${formatTokenAmount(entitlement.outputUsed)} used of ${formatTokenAmount(entitlement.outputTotalAllowance)}`
                : 'Use your own provider key for usage'}
            </p>
          </article>

          <article className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-panel)]">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-3">
              <KeyRound className="h-4 w-4 text-accent" />
              Desktop keys
            </div>
            <p className="mt-3 font-display text-xl font-bold tabular-nums text-ink">{activeKeyCount} active</p>
            <p className="mt-1 text-xs tabular-nums text-ink-3">
              {latestKeyUse
                ? `Last used ${formatDashboardDate(latestKeyUse)}`
                : `${apiKeys.length} total · none used yet`}
            </p>
          </article>
        </section>
      )}

      {user && !user.emailVerified && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warn/40 bg-warn/10 px-5 py-4 text-xs text-warn">
          <div className="flex items-center gap-2.5">
            <MailWarning className="h-4 w-4 shrink-0" />
            <span>
              Your email address is not verified yet. Verify to keep recovery and notifications
              active.
            </span>
          </div>
          <div className="flex items-center gap-3">
            {verificationLink && (
              <a
                href={verificationLink}
                onClick={(e) => {
                  try {
                    const url = new URL(verificationLink, window.location.origin);
                    e.preventDefault();
                    onNavigate(`${url.pathname}${url.search}`);
                  } catch {
                    /* ignore */
                  }
                }}
                className="font-mono underline"
              >
                Verify now ↗
              </a>
            )}
            <button
              type="button"
              onClick={() => void handleResendVerify()}
              className="rounded-lg border border-warn/40 bg-base px-3 py-1.5 font-semibold text-warn cursor-pointer"
            >
              Resend verification
            </button>
          </div>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-xs text-danger"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-ok/30 bg-ok/10 px-4 py-3 text-xs text-ok"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {/* Usage & Entitlement Visualizer */}
      {user && (
        <section aria-labelledby="usage-overview-heading" className="space-y-3">
          <div>
            <h2 id="usage-overview-heading" className="font-display text-xl font-bold text-ink">
              Plan &amp; usage
            </h2>
            <p className="mt-1 text-sm text-ink-3">
              Your remaining allowance, usage breakdown, and included models.
            </p>
          </div>
          <UsageTokenVisualizer
            entitlement={entitlement}
            onUpgradeClick={() => void handleBuyStarter()}
          />
        </section>
      )}

      {/* Starter Upgrade Offer Card (shown when on Free or exhausted) */}
      {(!entitlement || entitlement.planId === 'free' || entitlement.limitReached) && (
        <section className="rounded-2xl border border-accent-line bg-surface p-6 sm:p-8 shadow-[var(--shadow-panel)]">
          <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr] lg:items-center">
            <div>
              <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-accent">
                <Gift className="h-4 w-4 text-ok" />
                ShadRox Starter · ₹649 One-Time
              </div>
              <h2 className="font-display mt-2 text-2xl font-bold text-ink">
                10M input + 3M output tokens. Zero recurring subscription.
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-ink-3">
                Includes <strong className="font-mono text-ink">6M base + 4M GIFT</strong> input
                tokens and <strong className="font-mono text-ink">2M base + 1M GIFT</strong> output
                tokens across Claude Haiku 5.5, Qwen3.7/3.8 Flash, GPT-6 Luna, and DeepSeek V4.1
                Flash. Single-user desktop pack (no agents, no team seats); BYOK remains always
                allowed.
              </p>
            </div>

            <div className="rounded-2xl border border-line bg-base-2 p-5">
              <div className="flex items-baseline justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-ink-3">
                  One-Time Pack
                </span>
                <span className="font-mono text-3xl font-bold tabular-nums text-ink">₹649</span>
              </div>
              <p className="mt-1 text-xs text-ink-4">UPI, Cards, NetBanking via Razorpay</p>
              <button
                type="button"
                disabled={checkoutBusy}
                onClick={() => void handleBuyStarter()}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-accent-strong px-4 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {checkoutBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CreditCard className="h-4 w-4" />
                )}
                <span>{user ? 'Unlock Starter · ₹649 One-Time' : 'Sign in to Buy Starter'}</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Desktop IDE API Tokens */}
      {user && (
        <section aria-labelledby="desktop-keys-heading" className="rounded-2xl border border-line bg-surface p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="desktop-keys-heading" className="flex items-center gap-2 font-display text-lg font-bold text-ink">
                <KeyRound className="h-4 w-4 text-accent" />
                Desktop IDE Session Keys
              </h2>
              <p className="mt-1 text-xs text-ink-3">
                Generate a personal <code className="font-mono text-ink-2">shx_live_*</code> token
                to connect the Electron desktop app to your Starter usage pool.
              </p>
            </div>
          </div>

          <form onSubmit={(e) => void handleCreateDesktopKey(e)} className="mt-4 flex flex-wrap gap-2">
            <input
              type="text"
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              placeholder="Workstation label"
              className="min-w-[200px] flex-1 rounded-xl border border-line bg-base-2 px-3.5 py-2 text-xs text-ink outline-none focus:border-accent-line"
            />
            <button
              type="submit"
              disabled={keyBusy}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent-strong px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Generate Token
            </button>
          </form>

          {createdKeySecret && (
            <div className="mt-4 rounded-xl border border-ok/40 bg-ok/10 p-4">
              <p className="text-xs font-semibold text-ok">
                Copy this key now — it will never be displayed again:
              </p>
              <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-line bg-base px-3 py-2">
                <code className="truncate font-mono text-xs text-ink">{createdKeySecret}</code>
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(createdKeySecret);
                    setCopiedKey(true);
                    setTimeout(() => setCopiedKey(false), 1800);
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink cursor-pointer"
                >
                  {copiedKey ? <Check className="h-3 w-3 text-ok" /> : <Copy className="h-3 w-3" />}
                  {copiedKey ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          )}

          <div className="mt-4 divide-y divide-line overflow-hidden rounded-xl border border-line bg-base-2">
            {apiKeys.length === 0 ? (
              <div className="px-4 py-4 text-xs text-ink-4">
                No desktop API keys issued yet.
              </div>
            ) : (
              apiKeys.map((key) => (
                <div key={key.id} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-ink">{key.name}</div>
                    <div className="mt-0.5 font-mono text-[11px] text-ink-4">
                      {key.keyPrefix}•••••••• · Created {formatDashboardDate(key.createdAt)}
                      {key.lastUsedAt ? ` · Last used ${formatDashboardDate(key.lastUsedAt)}` : ''}
                    </div>
                  </div>
                  {key.revokedAt ? (
                    <span className="font-mono text-[11px] text-ink-5">Revoked</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleRevokeKey(key.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] text-ink-3 hover:border-danger/40 hover:text-danger cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                      Revoke
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      )}
    </div>
  );
}
