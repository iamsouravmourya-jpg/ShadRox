import { useState } from 'react';
import {
  ArrowRight,
  Check,
  Code2,
  Cpu,
  Download,
  GitBranch,
  KeyRound,
  Layers,
  Loader2,
  ShieldCheck,
  Sparkles,
  Terminal
} from 'lucide-react';
import { STARTER_INPUT_MODELS, STARTER_OUTPUT_MODELS } from '../../lib/starterPlan';
import { webApi } from '../apiClient';
import { UsageTokenVisualizer } from '../components/UsageTokenVisualizer';

interface LandingViewProps {
  onNavigate: (path: string) => void;
}

const IDE_TABS = [
  {
    id: 'routing',
    label: 'starterRouting.ts',
    lines: [
      'export function pickOutputModel(prompt: string) {',
      '  // 90% fast output on qwen/qwen3.8-flash,',
      '  // 10% deep refactor on deepseek/deepseek-v4.1-flash',
      '  return HEAVY_OUTPUT_CUE.test(prompt)',
      '    ? STARTER_HEAVY_OUTPUT',
      '    : STARTER_DEFAULT_OUTPUT;',
      '}'
    ],
    agentLog: [
      'Context pass: anthropic/claude-haiku-5.5 (1M ctx)',
      'Output route: qwen/qwen3.8-flash (90% fast tier)',
      'Applied 2 hunks cleanly · typecheck passed (0 errors)'
    ]
  },
  {
    id: 'usage',
    label: 'usageLedger.ts',
    lines: [
      'await db.transaction(async (tx) => {',
      '  // Atomic FOR UPDATE pool decrement',
      '  // cacheRead tracked separately (never double-charged)',
      '  if (nextInputRemaining <= 0) {',
      '    return { ok: false, code: "STARTER_LIMIT_REACHED" };',
      '  }',
      '});'
    ],
    agentLog: [
      'Input pool: 6M base + 4M GIFT = 10M tokens',
      'Output pool: 2M base + 1M GIFT = 3M tokens',
      'Cache hit saved 142.4K input tokens on this turn'
    ]
  }
];

export function LandingView({ onNavigate }: LandingViewProps) {
  const [activeTab, setActiveTab] = useState(0);
  const [previewMode, setPreviewMode] = useState<'starter' | 'free'>('starter');

  const [inlineMode, setInlineMode] = useState<'signup' | 'signin'>('signup');
  const [inlineName, setInlineName] = useState('');
  const [inlineEmail, setInlineEmail] = useState('');
  const [inlinePassword, setInlinePassword] = useState('');
  const [inlineBusy, setInlineBusy] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [inlineNotice, setInlineNotice] = useState<string | null>(null);
  const [inlinePreviewUrl, setInlinePreviewUrl] = useState<string | null>(null);

  const handleInlineAuth = async (event: React.FormEvent) => {
    event.preventDefault();
    setInlineBusy(true);
    setInlineError(null);
    setInlineNotice(null);
    setInlinePreviewUrl(null);
    try {
      if (inlineMode === 'signup') {
        const res = await webApi.signup({
          name: inlineName.trim(),
          email: inlineEmail.trim(),
          password: inlinePassword
        });
        if (res.verificationPreviewUrl) {
          setInlinePreviewUrl(res.verificationPreviewUrl);
          setInlineNotice('Account created with Free · Verify email or go to dashboard.');
        } else {
          setInlineNotice('Account created! Redirecting to dashboard…');
          setTimeout(() => onNavigate('/dashboard'), 1000);
        }
      } else {
        await webApi.signin({ email: inlineEmail.trim(), password: inlinePassword, clientKind: 'web' });
        setInlineNotice('Signed in successfully! Redirecting…');
        setTimeout(() => onNavigate('/dashboard'), 800);
      }
    } catch (err) {
      setInlineError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setInlineBusy(false);
    }
  };

  const go = (event: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    event.preventDefault();
    onNavigate(path);
  };

  const tab = IDE_TABS[activeTab] ?? IDE_TABS[0];

  return (
    <div>
      {/* Hero Section */}
      <section className="relative overflow-hidden border-b border-line bg-base">
        <img
          src="/images/hero-atmosphere.jpg"
          alt="ShadRox ambient obsidian studio backdrop"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-25 dark:opacity-35"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-b from-base/60 via-base/75 to-base"
        />

        <div className="relative mx-auto max-w-7xl px-4 pb-20 pt-16 sm:px-6 lg:px-8 lg:pb-24 lg:pt-20">
          <div className="mx-auto max-w-3xl text-center">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-accent">
              Desktop IDE · v0.1.4 · Windows, macOS &amp; Linux
            </p>

            <h1 className="font-display mt-5 text-[clamp(2.35rem,6vw,4.5rem)] font-bold leading-[1.04] tracking-[-0.04em] text-ink">
              Local-first AI coding IDE{' '}
              <span className="text-gradient">built to stay out of your way.</span>
            </h1>

            <p className="mx-auto mt-6 max-w-2xl text-pretty text-[16px] leading-relaxed text-ink-2 sm:text-lg">
              Code editor, unified autonomous agent, live browser preview, Git diffs, and terminal
              in one fast Electron desktop app. Start free with your own API keys (BYOK), or
              unlock Starter for <span className="font-mono font-semibold text-ink">₹649</span>{' '}
              one-time — never a subscription.
            </p>

            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <a
                href="/download"
                onClick={(e) => go(e, '/download')}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-accent-strong px-6 py-3.5 text-sm font-semibold text-white shadow-lg transition-opacity hover:opacity-90 sm:w-auto whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="h-4 w-4" />
                Download Desktop App (No Sign-In)
              </a>
              <a
                href="/pricing"
                onClick={(e) => go(e, '/pricing')}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-line-2 bg-surface px-6 py-3.5 text-sm font-semibold text-ink transition-colors hover:border-accent-line sm:w-auto whitespace-nowrap shrink-0 cursor-pointer"
              >
                Explore Starter · ₹649 One-Time
                <ArrowRight className="h-4 w-4 text-accent" />
              </a>
            </div>

            {/* Inline Hero Auth & Quick Signup Portal */}
            <div className="mx-auto mt-10 max-w-md rounded-2xl border border-accent-line bg-surface p-6 text-left shadow-[var(--shadow-panel)]">
              <div className="flex items-center justify-between border-b border-line pb-4">
                <div>
                  <h3 className="font-display text-base font-bold text-ink">Get Started Instantly</h3>
                  <p className="text-xs text-ink-3">Create your Free · BYOK account or sign in.</p>
                </div>
                <div className="flex rounded-xl border border-line bg-base-2 p-1 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => {
                      setInlineMode('signup');
                      setInlineError(null);
                      setInlineNotice(null);
                    }}
                    className={`rounded-lg px-3 py-1.5 transition-colors cursor-pointer ${
                      inlineMode === 'signup' ? 'bg-surface text-ink shadow-xs' : 'text-ink-3 hover:text-ink'
                    }`}
                  >
                    Sign up
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setInlineMode('signin');
                      setInlineError(null);
                      setInlineNotice(null);
                    }}
                    className={`rounded-lg px-3 py-1.5 transition-colors cursor-pointer ${
                      inlineMode === 'signin' ? 'bg-surface text-ink shadow-xs' : 'text-ink-3 hover:text-ink'
                    }`}
                  >
                    Sign in
                  </button>
                </div>
              </div>

              <form onSubmit={(e) => void handleInlineAuth(e)} className="mt-4 space-y-3.5">
                {inlineMode === 'signup' && (
                  <div>
                    <label htmlFor="hero-name" className="block text-xs font-medium text-ink-2">
                      Full name
                    </label>
                    <input
                      id="hero-name"
                      type="text"
                      required
                      value={inlineName}
                      onChange={(e) => setInlineName(e.target.value)}
                      placeholder="Sourav Maurya"
                      className="mt-1 w-full rounded-xl border border-line bg-base-2 px-3 py-2 text-sm text-ink outline-none focus:border-accent-line"
                    />
                  </div>
                )}
                <div>
                  <label htmlFor="hero-email" className="block text-xs font-medium text-ink-2">
                    Email address
                  </label>
                  <input
                    id="hero-email"
                    type="email"
                    required
                    value={inlineEmail}
                    onChange={(e) => setInlineEmail(e.target.value)}
                    placeholder="you@domain.com"
                    className="mt-1 w-full rounded-xl border border-line bg-base-2 px-3 py-2 text-sm text-ink outline-none focus:border-accent-line"
                  />
                </div>
                <div>
                  <label htmlFor="hero-password" className="block text-xs font-medium text-ink-2">
                    Password
                  </label>
                  <input
                    id="hero-password"
                    type="password"
                    required
                    minLength={8}
                    value={inlinePassword}
                    onChange={(e) => setInlinePassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="mt-1 w-full rounded-xl border border-line bg-base-2 px-3 py-2 text-sm text-ink outline-none focus:border-accent-line"
                  />
                </div>

                {inlineError && (
                  <div role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
                    {inlineError}
                  </div>
                )}

                {inlineNotice && (
                  <div role="status" className="flex flex-col gap-1.5 rounded-xl border border-ok/30 bg-ok/10 px-3 py-2.5 text-xs text-ok">
                    <span>{inlineNotice}</span>
                    {inlinePreviewUrl && (
                      <a
                        href={inlinePreviewUrl}
                        onClick={(e) => {
                          try {
                            const url = new URL(inlinePreviewUrl, window.location.origin);
                            e.preventDefault();
                            onNavigate(`${url.pathname}${url.search}`);
                          } catch {
                            onNavigate('/dashboard');
                          }
                        }}
                        className="font-mono underline"
                      >
                        Open verification link ↗
                      </a>
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={inlineBusy}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-accent-strong px-4 py-2.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  {inlineBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{inlineMode === 'signup' ? 'Create Free Account · BYOK' : 'Sign in to Dashboard'}</span>
                  {!inlineBusy && <ArrowRight className="h-3.5 w-3.5" />}
                </button>
              </form>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-ink-3">
              <span className="inline-flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5 text-ok" />
                Zero login needed to download
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5 text-ok" />
                BYOK always allowed
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5 text-ok" />
                10M input + 3M output Starter pool
              </span>
            </div>
          </div>

          {/* Interactive IDE Frame */}
          <div className="mx-auto mt-14 max-w-5xl overflow-hidden rounded-2xl border border-line-2 bg-surface shadow-[var(--shadow-sheet)]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-base-2 px-4 py-2.5">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-danger/70" />
                <span className="h-2.5 w-2.5 rounded-full bg-warn/70" />
                <span className="h-2.5 w-2.5 rounded-full bg-ok/70" />
                <span className="ml-2 font-mono text-xs text-ink-3">ShadRox Workspace</span>
              </div>
              <div className="flex items-center gap-1.5">
                {IDE_TABS.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(idx)}
                    className={`rounded-lg px-2.5 py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                      activeTab === idx
                        ? 'bg-accent-soft text-accent'
                        : 'text-ink-3 hover:text-ink'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid divide-y divide-line md:grid-cols-[1.35fr_1fr] md:divide-x md:divide-y-0">
              <div className="bg-base p-5 font-mono text-xs leading-6 text-ink-2 overflow-x-auto">
                {tab.lines.map((line, i) => (
                  <div key={i} className="flex gap-4">
                    <span className="w-5 shrink-0 select-none text-right tabular-nums text-ink-5">
                      {i + 1}
                    </span>
                    <span className="whitespace-pre">{line}</span>
                  </div>
                ))}
              </div>

              <div className="flex flex-col justify-between bg-surface p-5">
                <div>
                  <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-ink-4">
                    <span>Execution Telemetry</span>
                    <span className="font-mono text-ok">Live Verify</span>
                  </div>
                  <ul className="mt-3 space-y-2.5">
                    {tab.agentLog.map((entry) => (
                      <li
                        key={entry}
                        className="rounded-xl border border-line bg-base-2 px-3 py-2 font-mono text-[11px] text-ink-2"
                      >
                        {entry}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-line pt-3 text-xs text-ink-3">
                  <span className="font-mono tabular-nums">10M in / 3M out · No expiry</span>
                  <a
                    href="/ide"
                    onClick={(e) => go(e, '/ide')}
                    className="font-semibold text-accent hover:underline"
                  >
                    Launch Web IDE →
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Capabilities Bento */}
      <section id="features" className="border-b border-line bg-base-2 py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">
              Engineered for flow
            </p>
            <h2 className="font-display mt-3 text-3xl font-bold tracking-[-0.03em] text-ink sm:text-4xl">
              Everything required to ship — zero cloud lock-in.
            </h2>
            <p className="mt-3 text-[16px] text-ink-3">
              Keep your repository on local NVMe storage while getting intelligent indexing, AST-aware
              edits, and live preview verification.
            </p>
          </div>

          <div className="mt-10 grid gap-5 md:grid-cols-3">
            <article className="rounded-2xl border border-line bg-surface p-6 md:col-span-2">
              <div className="flex items-center gap-2.5 text-sm font-semibold text-ink">
                <Cpu className="h-4 w-4 text-accent" />
                OryTree Repo Map &amp; Verification Gates
              </div>
              <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-ink-3">
                Indexes large multi-package workspaces locally with BM25 + symbol dependency graphs,
                so edits respect existing imports and run real typechecks before reporting done.
              </p>
              <div className="mt-5 grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-line bg-base-2 p-3">
                  <div className="font-mono text-lg font-bold tabular-nums text-ink">1M ctx</div>
                  <div className="mt-0.5 text-xs text-ink-4">Cheap context models</div>
                </div>
                <div className="rounded-xl border border-line bg-base-2 p-3">
                  <div className="font-mono text-lg font-bold tabular-nums text-ink">90 / 10</div>
                  <div className="mt-0.5 text-xs text-ink-4">Fast vs Heavy split</div>
                </div>
                <div className="rounded-xl border border-line bg-base-2 p-3">
                  <div className="font-mono text-lg font-bold tabular-nums text-ink">1-Click</div>
                  <div className="mt-0.5 text-xs text-ink-4">Prompt checkpoints</div>
                </div>
              </div>
            </article>

            <article className="rounded-2xl border border-line bg-surface p-6">
              <div className="flex items-center gap-2.5 text-sm font-semibold text-ink">
                <KeyRound className="h-4 w-4 text-accent" />
                BYOK Always Allowed
              </div>
              <p className="mt-2.5 text-sm leading-relaxed text-ink-3">
                Plug in your own Gemini, Groq, Anthropic, OpenAI, Ollama, or LM Studio endpoint at
                any time — even on the Free plan or after Starter finishes.
              </p>
            </article>

            <article className="rounded-2xl border border-line bg-surface p-6">
              <div className="flex items-center gap-2.5 text-sm font-semibold text-ink">
                <Code2 className="h-4 w-4 text-cool" />
                Live Preview &amp; Console Bridge
              </div>
              <p className="mt-2.5 text-sm leading-relaxed text-ink-3">
                Inspect desktop and 375px mobile viewports side-by-side with runtime console and
                network error forwarding straight into the editor.
              </p>
            </article>

            <article className="rounded-2xl border border-line bg-surface p-6">
              <div className="flex items-center gap-2.5 text-sm font-semibold text-ink">
                <GitBranch className="h-4 w-4 text-ok" />
                Hunk Diffs &amp; Checkpoints
              </div>
              <p className="mt-2.5 text-sm leading-relaxed text-ink-3">
                Review every modified line before applying or roll back any prompt in a single click
                with workspace-indexed file snapshots.
              </p>
            </article>

            <article className="rounded-2xl border border-line bg-surface p-6">
              <div className="flex items-center gap-2.5 text-sm font-semibold text-ink">
                <Terminal className="h-4 w-4 text-accent" />
                Native PTY &amp; Secrets Vault
              </div>
              <p className="mt-2.5 text-sm leading-relaxed text-ink-3">
                Full integrated terminal alongside an in-memory environment vault that never writes
                raw secrets to your workspace disk.
              </p>
            </article>
          </div>
        </div>
      </section>

      {/* 90/10 Smart Routing Showcase */}
      <section id="routing" className="border-b border-line bg-base py-20">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-2 lg:px-8">
          <div>
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">
              Intelligent Model Routing
            </p>
            <h2 className="font-display mt-3 text-3xl font-bold tracking-[-0.03em] text-ink sm:text-4xl">
              Three cheap input models. Two surgical output tiers.
            </h2>
            <p className="mt-4 text-[16px] leading-relaxed text-ink-3">
              ShadRox Starter never wastes your output budget on file scanning or indexing. Cheap
              1M-context input models read code and screenshots first, while 90% of edits run on
              Qwen 3.8 Flash and deep architectural refactors escalate to DeepSeek V4.1 Flash.
            </p>

            <div className="mt-6 space-y-3">
              <div className="rounded-xl border border-line bg-surface p-4">
                <div className="text-xs font-semibold uppercase tracking-wider text-accent">
                  Input Tier · 10M Pool (6M + 4M GIFT)
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {STARTER_INPUT_MODELS.map((m) => (
                    <span
                      key={m.id}
                      className="rounded-lg border border-line bg-base-2 px-2.5 py-1 font-mono text-[11px] text-ink-2"
                    >
                      {m.id}
                    </span>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-line bg-surface p-4">
                <div className="text-xs font-semibold uppercase tracking-wider text-cool">
                  Output Tier · 3M Pool (2M + 1M GIFT)
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {STARTER_OUTPUT_MODELS.map((m) => (
                    <span
                      key={m.id}
                      className="rounded-lg border border-line bg-base-2 px-2.5 py-1 font-mono text-[11px] text-ink-2"
                    >
                      {m.id} ({m.id.includes('deepseek') ? '~10% heavy' : '~90% default'})
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-line-2 bg-surface shadow-[var(--shadow-panel)]">
            <img
              src="/images/routing-prism.jpg"
              alt="ShadRox 90/10 dual-tier optical model routing architecture"
              className="h-64 w-full object-cover sm:h-80"
            />
            <div className="border-t border-line p-5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-ink">Cache Reads Never Double-Charged</span>
                <span className="font-mono text-ok">Tracked Separately</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-ink-3">
                Cached prefix hits are recorded in your ledger for visibility without draining your
                10M input allowance.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Free vs Starter Pricing + Live Usage Bar Preview */}
      <section id="pricing" className="border-b border-line bg-base-2 py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">
              Transparent Pricing
            </p>
            <h2 className="font-display mt-3 text-3xl font-bold tracking-[-0.03em] text-ink sm:text-4xl">
              Free forever with BYOK, or{' '}
              <span className="font-mono text-accent">₹649</span> one-time Starter.
            </h2>
            <p className="mt-3 text-[16px] text-ink-3">
              No monthly recurring trap. Pay once for a massive base + gift token allowance, and
              keep using your own API keys anytime.
            </p>
          </div>

          <div className="mt-12 grid gap-6 lg:grid-cols-2">
            {/* Free Plan */}
            <div className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-7">
              <div>
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-xl font-bold text-ink">Free · BYOK</h3>
                  <span className="font-mono text-2xl font-bold tabular-nums text-ink">₹0</span>
                </div>
                <p className="mt-2 text-sm text-ink-3">
                  Download and run the full desktop IDE immediately with your own keys.
                </p>
                <ul className="mt-6 space-y-2.5 text-sm text-ink-2">
                  <li className="flex items-center gap-2.5">
                    <Check className="h-4 w-4 shrink-0 text-ok" />
                    Bring Your Own Key (Gemini, Groq, OpenAI, Anthropic, Ollama)
                  </li>
                  <li className="flex items-center gap-2.5">
                    <Check className="h-4 w-4 shrink-0 text-ok" />
                    Full local editor, live preview, Git diff review &amp; terminal
                  </li>
                  <li className="flex items-center gap-2.5">
                    <Check className="h-4 w-4 shrink-0 text-ok" />
                    0 platform token grant (use unlimited local turns via BYOK)
                  </li>
                </ul>
              </div>
              <div className="mt-8">
                <a
                  href="/download"
                  onClick={(e) => go(e, '/download')}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-line-2 bg-base-2 px-4 py-3 text-sm font-semibold text-ink transition-colors hover:border-accent-line"
                >
                  <Download className="h-4 w-4" />
                  Download Free Desktop App
                </a>
              </div>
            </div>

            {/* Starter Plan */}
            <div className="flex flex-col justify-between rounded-2xl border border-accent-line bg-surface p-7 shadow-[var(--shadow-panel)]">
              <div>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-xl font-bold text-ink">ShadRox Starter</h3>
                    <p className="mt-0.5 text-xs font-medium text-accent">
                      One-time pack · Auto-renew disabled
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="font-mono text-3xl font-bold tabular-nums text-ink">₹649</span>
                    <div className="font-mono text-[11px] text-ink-4">ONE-TIME</div>
                  </div>
                </div>
                <p className="mt-3 text-sm text-ink-3">
                  Built-in managed token allowance with automatic 90/10 routing and generous gift
                  buffers. No agents, no team seats.
                </p>
                <ul className="mt-6 space-y-2.5 text-sm text-ink-2">
                  <li className="flex items-center gap-2.5">
                    <Sparkles className="h-4 w-4 shrink-0 text-accent" />
                    <span>
                      <strong className="font-mono text-ink">10M</strong> input tokens (6M base +{' '}
                      <span className="text-ok font-semibold">4M GIFT</span>)
                    </span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <Sparkles className="h-4 w-4 shrink-0 text-cool" />
                    <span>
                      <strong className="font-mono text-ink">3M</strong> output tokens (2M base +{' '}
                      <span className="text-ok font-semibold">1M GIFT</span>)
                    </span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <Check className="h-4 w-4 shrink-0 text-ok" />
                    Claude Haiku 5.5, Qwen3.7/3.8 Flash, GPT-6 Luna &amp; DeepSeek V4.1
                  </li>
                  <li className="flex items-center gap-2.5">
                    <Check className="h-4 w-4 shrink-0 text-ok" />
                    BYOK remains unlocked forever · No per-message cap
                  </li>
                </ul>
              </div>
              <div className="mt-8">
                <a
                  href="/billing"
                  onClick={(e) => go(e, '/billing')}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-accent-strong px-4 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90"
                >
                  Unlock Starter for ₹649
                  <ArrowRight className="h-4 w-4" />
                </a>
              </div>
            </div>
          </div>

          {/* Interactive Usage Visualizer Preview */}
          <div className="mt-10">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink-3">
                <Layers className="h-4 w-4 text-accent" />
                Interactive In-App Allowance Preview
              </div>
              <div className="inline-flex rounded-xl border border-line bg-surface p-1">
                <button
                  type="button"
                  onClick={() => setPreviewMode('free')}
                  className={`rounded-lg px-3 py-1 text-xs font-medium cursor-pointer ${
                    previewMode === 'free' ? 'bg-accent-soft text-accent' : 'text-ink-3'
                  }`}
                >
                  Free · BYOK
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('starter')}
                  className={`rounded-lg px-3 py-1 text-xs font-medium cursor-pointer ${
                    previewMode === 'starter' ? 'bg-accent-soft text-accent' : 'text-ink-3'
                  }`}
                >
                  Starter · ₹649
                </button>
              </div>
            </div>
            <UsageTokenVisualizer
              entitlement={null}
              previewStarter={previewMode === 'starter'}
              onUpgradeClick={() => onNavigate('/billing')}
            />
          </div>
        </div>
      </section>

      {/* Local Enclave Security Banner */}
      <section className="bg-base py-20">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-2 lg:px-8">
          <div className="overflow-hidden rounded-2xl border border-line bg-surface">
            <img
              src="/images/local-enclave.jpg"
              alt="ShadRox local-first cryptographic workspace enclave"
              className="h-64 w-full object-cover sm:h-72"
            />
          </div>
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-ok">
              <ShieldCheck className="h-4 w-4" />
              Privacy &amp; Integrity First
            </div>
            <h2 className="font-display mt-3 text-3xl font-bold tracking-[-0.03em] text-ink">
              Your source code never syncs to our servers.
            </h2>
            <p className="mt-3 text-[16px] leading-relaxed text-ink-3">
              ShadRox servers track only your account, Starter token ledger, and desktop API keys.
              Every release publishes verifiable SHA-512 checksums and lets you inspect every diff
              before it touches disk.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <a
                href="/download"
                onClick={(e) => go(e, '/download')}
                className="inline-flex items-center gap-2 rounded-xl bg-accent-strong px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90"
              >
                <Download className="h-4 w-4" />
                Get ShadRox Now
              </a>
              <a
                href="/auth"
                onClick={(e) => go(e, '/auth')}
                className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-5 py-2.5 text-sm font-semibold text-ink transition-colors hover:border-line-2"
              >
                Create Free Account
              </a>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
