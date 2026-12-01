import { useEffect, useRef, useState, type MouseEvent } from 'react';
import {
  ArrowRight,
  Bot,
  Check,
  ChevronDown,
  Command,
  Cpu,
  Download,
  Eye,
  FileCode2,
  FileDiff,
  FolderTree,
  GitBranch,
  GitCompareArrows,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Lock,
  LogIn,
  MessagesSquare,
  Minus,
  MousePointerClick,
  Network,
  Play,
  Replace,
  SearchCode,
  ShieldCheck,
  Sparkles,
  Terminal,
  TerminalSquare,
  X
} from 'lucide-react';
import { STARTER_INPUT_MODELS, STARTER_OUTPUT_MODELS } from '../../../lib/starterPlan';
import { webApi } from '../../apiClient';
import { APP_VERSION, FAQS } from '../../lib/landingContent';
import { Reveal } from './Reveal';
import { WorkspaceMockup } from './WorkspaceMockup';

export type LandingNavigate = (path: string) => void;

function useGo(onNavigate: LandingNavigate) {
  return (event: MouseEvent<HTMLAnchorElement>, path: string) => {
    if (path.startsWith('/')) {
      event.preventDefault();
      onNavigate(path);
    }
  };
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4 shrink-0">
      <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.4a5.5 5.5 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.6-5.2 3.6-8.8Z" />
      <path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.2-4 1.2-3.1 0-5.7-2.1-6.6-4.9H1.4v3.1A12 12 0 0 0 12 24Z" />
      <path fill="#FBBC05" d="M5.4 14.4a7.2 7.2 0 0 1 0-4.6V6.7H1.4a12 12 0 0 0 0 10.8l4-3.1Z" />
      <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.5 1.8l3.4-3.4A12 12 0 0 0 1.4 6.7l4 3.1C6.3 6.9 8.9 4.8 12 4.8Z" />
    </svg>
  );
}

/* ------------------------------------------------------------------ Hero */

export function Hero({
  onNavigate,
  onAuthSuccess
}: {
  onNavigate: LandingNavigate;
  onAuthSuccess: () => Promise<void>;
}) {
  const go = useGo(onNavigate);
  const [inlineBusy, setInlineBusy] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    if (inlineBusy) return;
    setInlineBusy(true);
    setInlineError(null);
    try {
      const [{ signInWithPopup }, { auth, googleAuthProvider }] = await Promise.all([
        import('firebase/auth'),
        import('../../../lib/firebase')
      ]);
      const cred = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await cred.user.getIdToken();
      await webApi.firebaseAuth(idToken, 'web');
      await onAuthSuccess();
      onNavigate('/dashboard');
    } catch (err) {
      setInlineError(err instanceof Error ? err.message : 'Google sign-in failed or was cancelled.');
    } finally {
      setInlineBusy(false);
    }
  };

  const trust = [
    'OS safeStorage BYOK',
    '37 native agent tools',
    'Verification Gates 0–6',
    'Signed Proof Ledger'
  ];

  return (
    <section className="relative overflow-hidden border-b border-line bg-base pb-14 pt-10 sm:pt-14 lg:pb-20 lg:pt-16">
      <img
        src="/images/hero-atmosphere.jpg"
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-15 dark:opacity-25"
      />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-gradient-to-b from-base/65 via-base/80 to-base" />

      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-[880px] text-center">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">
            Privacy-first Desktop IDE <span className="text-line-2">/</span> Windows 10 &amp; 11 <span className="text-line-2">/</span> v{APP_VERSION}
          </p>

          <h1 className="font-display mt-4 text-balance text-[clamp(2.15rem,5.1vw,4.15rem)] font-bold leading-[1.06] tracking-[-0.025em] text-ink sm:tracking-[-0.038em]">
            <span className="block">The verifiable BYOK AI IDE</span>
            <span className="text-gradient block">that proves every edit.</span>
          </h1>

          <p className="mx-auto mt-6 max-w-[650px] text-pretty text-[16px] leading-relaxed text-ink-3 sm:text-lg">
            Ship code with OS-encrypted BYOK keys, 37 native agent tools, OryTree dependency
            intelligence, Verification Gates 0–6, and a tamper-evident Proof Ledger — free forever
            with your own provider keys, with zero source files uploaded.
          </p>

          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <a
              href="/download"
              onClick={(e) => go(e, '/download')}
              className="inline-flex w-full shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-accent-strong px-6 py-3.5 text-sm font-semibold text-white shadow-lg transition-opacity hover:opacity-90 sm:w-auto"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Download for Windows
            </a>
            <a
              href="/features"
              onClick={(e) => go(e, '/features')}
              className="inline-flex w-full shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-line-2 bg-surface px-6 py-3.5 text-sm font-semibold text-ink transition-colors hover:border-accent-line sm:w-auto"
            >
              Explore Capabilities
              <ArrowRight className="h-4 w-4 text-accent" aria-hidden="true" />
            </a>
          </div>

          <div className="mx-auto mt-7 max-w-md rounded-2xl border border-accent-line bg-surface p-4 text-left shadow-[var(--shadow-panel)] sm:p-5">
            <div className="border-b border-line pb-3">
              <h2 className="font-display text-base font-bold text-ink">Get Started Instantly</h2>
              <p className="text-xs text-ink-3">Continue with Google to link your desktop IDE or check Starter tokens.</p>
            </div>
            <button
              type="button"
              onClick={() => void handleGoogleSignIn()}
              disabled={inlineBusy}
              className="mt-3.5 flex w-full cursor-pointer items-center justify-center gap-3 rounded-xl bg-[var(--text)] px-4 py-2.5 text-sm font-semibold text-[var(--bg)] shadow-[0_1px_2px_rgba(0,0,0,0.25),inset_0_1px_0_rgba(255,255,255,0.08)] transition-[opacity,transform] duration-150 ease-out hover:opacity-90 active:scale-[0.99] disabled:opacity-50"
            >
              {inlineBusy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <GoogleIcon />}
              {inlineBusy ? 'Waiting for your browser…' : 'Continue with Google'}
            </button>
            {inlineError && (
              <div role="alert" className="mt-3 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
                {inlineError}
              </div>
            )}
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-ink-3">
            <span className="inline-flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-ok" aria-hidden="true" />Free forever with BYOK (₹0 markup)</span>
            <span className="inline-flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-ok" aria-hidden="true" />Optional ₹649 one-time Starter pool</span>
            <span className="inline-flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-ok" aria-hidden="true" />No recurring subscription</span>
          </div>
        </div>

        <div className="relative mx-auto mt-10 max-w-5xl lg:mt-12">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-10 top-8 -z-10 h-full rounded-[32px] blur-3xl"
            style={{ background: 'radial-gradient(ellipse at center, var(--glow), transparent 70%)' }}
          />
          <div className="rounded-[22px] border border-line-2 bg-base-2 p-1.5 shadow-[var(--shadow-sheet)] sm:p-2">
            <WorkspaceMockup />
          </div>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-[12px] text-ink-3">
            {trust.map((item, i) => (
              <span key={item} className="inline-flex items-center gap-4">
                {item}
                {i < trust.length - 1 && <span aria-hidden="true" className="text-line-2">·</span>}
              </span>
            ))}
          </div>
        </div>

        <p className="mt-8 text-center text-[12px] text-ink-4">
          Beta desktop release · Auto-Save OFF lets you Accept All or Reject staged diffs before writing to disk.
        </p>
      </div>
    </section>
  );
}

/* ----------------------------------------------------------------- Stats */

const STATS = [
  { value: 0, prefix: '', lead: true, label: 'source files synced to cloud servers — keys and code stay local on your machine' },
  { value: 37, prefix: '', label: 'native agent tools spanning OryTree dependency reads, atomic patches, Git, and guarded shell' },
  { value: 7, prefix: '', label: 'Verification Gates (0–6) enforced before an agent turn can report completion' },
  { value: 0, prefix: '₹', label: 'platform markup on BYOK requests across Gemini, Groq, Anthropic, OpenAI, and Ollama' }
];

function CountUp({ target, prefix = '' }: { target: number; prefix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [value, setValue] = useState(0);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (target === 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setValue(target);
      return;
    }
    let raf = 0;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        const t0 = performance.now();
        const step = (now: number) => {
          const p = Math.min(1, (now - t0) / 800);
          setValue(Math.round(target * (1 - Math.pow(1 - p, 3))));
          if (p < 1) raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
      },
      { threshold: 0.1, rootMargin: '0px 0px 80px 0px' }
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [target]);

  return <span ref={ref}>{prefix}{value}</span>;
}

export function Stats() {
  return (
    <section aria-label="ShadRox architecture by the numbers" className="border-b border-line bg-base py-16 lg:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal variant="scale">
          <div className="grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
            {STATS.map(({ value, prefix, label, lead }) => (
              <div
                key={label}
                className={`flex flex-col gap-2 p-6 sm:p-7 ${
                  lead
                    ? 'bg-[linear-gradient(135deg,var(--accent-strong),var(--accent))] text-white'
                    : 'bg-surface text-ink'
                }`}
              >
                <b className={`text-[clamp(2rem,3.4vw,2.75rem)] font-bold leading-none tracking-[-0.04em] tabular-nums ${lead ? 'text-white' : 'text-gradient'}`}>
                  <CountUp target={value} prefix={prefix} />
                </b>
                <span className={`text-[12.5px] leading-5 ${lead ? 'text-white/95' : 'text-ink-3'}`}>{label}</span>
              </div>
            ))}
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- Marquee */

const MARQUEE = [
  { icon: KeyRound, label: 'OS safeStorage BYOK' },
  { icon: Bot, label: '37 native agent tools' },
  { icon: Network, label: 'OryTree Target Lock' },
  { icon: ShieldCheck, label: 'Verification Gates 0–6' },
  { icon: Lock, label: 'Signed Ed25519 Proof Ledger' },
  { icon: FileDiff, label: 'Auto-Save OFF diff staging' },
  { icon: TerminalSquare, label: '2 parallel shells' },
  { icon: Eye, label: 'Live preview + console' },
  { icon: GitBranch, label: 'Git Push · Pull · Sync' },
  { icon: FileCode2, label: 'CodeMirror 6 editor' },
  { icon: Command, label: 'Ctrl+K inline edits' },
  { icon: ImageIcon, label: 'Ctrl+V screenshot debug' },
  { icon: Replace, label: 'Workspace search & replace' }
];

export function Marquee() {
  const track = [...MARQUEE, ...MARQUEE];
  return (
    <section aria-hidden="true" className="relative overflow-hidden border-b border-line bg-base-2 py-5">
      <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-24 bg-gradient-to-r from-base-2 to-transparent" />
      <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-24 bg-gradient-to-l from-base-2 to-transparent" />
      <div className="marquee-track gap-8 pr-8">
        {track.map(({ icon: Icon, label }, i) => (
          <div key={`${label}-${i}`} className="flex shrink-0 items-center gap-2.5 text-[13px] text-ink-3">
            <Icon className="size-4 text-accent" strokeWidth={1.75} aria-hidden="true" />
            <span className="whitespace-nowrap font-medium tracking-[-0.01em]">{label}</span>
            <span className="ml-3 text-line-2" aria-hidden="true">/</span>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------- Whats New */

const WHATS_NEW = [
  {
    icon: Sparkles,
    kicker: '01. Autonomous Routing',
    title: 'One unified agent across 37 native tools',
    text: 'No manual mode switcher. Conversational turns skip heavy schemas (<800 tokens), while build requests unlock OryTree dependency lookups, atomic line patches, Git ops, preview inspection, and guarded shell commands.'
  },
  {
    icon: ShieldCheck,
    kicker: '02. Honest Verification',
    title: 'Verification Gates 0–6 & signed Proof Ledger',
    text: 'An agent turn that mutates files cannot claim completion until compiler, test, and runtime checks pass. Every command and gate emits a SHA-256 hash-chained, Ed25519-signed receipt in .shadrox/proof-ledgers/.'
  },
  {
    icon: GitCompareArrows,
    kicker: '03. Staging & Git Sync',
    title: 'Auto-Save OFF staging + Git Push / Pull / Sync',
    text: 'Hold AI diffs in a Cursor-style Pending Changes Bar above the composer to Accept All or Reject individual files before disk write, then inspect diffs and Push, Pull, or Sync directly from Source Control.'
  }
];

export function WhatsNew({ onNavigate }: { onNavigate: LandingNavigate }) {
  const go = useGo(onNavigate);
  return (
    <section id="new" className="border-b border-line bg-base-2 py-20 lg:py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <p className="mb-3 text-center font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">Release v{APP_VERSION}</p>
        </Reveal>
        <Reveal delay={80}>
          <h2 className="mx-auto mb-4 max-w-[820px] text-balance text-center font-display text-3xl font-bold leading-[1.08] tracking-[-0.03em] text-ink sm:text-4xl">
            Built for engineers who <em className="font-normal italic text-accent">verify before shipping.</em>
          </h2>
        </Reveal>
        <Reveal delay={160}>
          <p className="mx-auto mb-12 max-w-[660px] text-center text-[16px] leading-7 text-ink-3">
            Lean BYOK prompts, OryTree code intelligence, tamper-evident Proof Ledgers, and
            Cursor-grade Accept / Reject diff staging built into one native Windows IDE.
          </p>
        </Reveal>

        <div className="grid gap-4 md:grid-cols-3">
          {WHATS_NEW.map(({ icon: Icon, kicker, title, text }, i) => (
            <Reveal key={title} delay={i * 100} className="h-full">
              <article className="flex h-full flex-col rounded-2xl border border-line bg-surface p-6 sm:p-7">
                <div className="flex items-center justify-between gap-3">
                  <span className="grid size-11 place-items-center rounded-xl border border-line bg-base-2">
                    <Icon className="size-5 text-accent" strokeWidth={1.75} aria-hidden="true" />
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-ink-3">{kicker}</span>
                </div>
                <h3 className="mt-5 text-[16px] font-bold leading-snug tracking-[-0.02em] text-ink">{title}</h3>
                <p className="mt-2 text-[13.5px] leading-6 text-ink-3">{text}</p>
              </article>
            </Reveal>
          ))}
        </div>

        <Reveal delay={200}>
          <div className="mx-auto mt-8 flex max-w-[780px] flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-2xl border border-line bg-surface px-5 py-4 text-center text-[13px] leading-6 text-ink-3">
            <span>Risk-tiered shell guard parsed with shell-quote before execution. Always free with BYOK.</span>
            <a
              href="/releases"
              onClick={(e) => go(e, '/releases')}
              className="cursor-pointer whitespace-nowrap font-semibold text-accent underline-offset-2 hover:underline"
            >
              Read full v{APP_VERSION} release notes →
            </a>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ---------------------------------------------------- Core Engineering Bento */

const BENTO_PILLARS = [
  {
    index: '01',
    icon: KeyRound,
    title: 'OS-level BYOK encryption & zero-proxy routing',
    text: 'API keys stay encrypted on Windows via OS safeStorage (DPAPI). Requests go directly from your machine to Gemini, Groq, Anthropic, OpenAI-compatible endpoints, or localhost Ollama / LM Studio — with ₹0 ShadRox markup and a conversational fast-path under 800 tokens.',
    meta: 'Windows DPAPI · Gemini · Groq · Ollama · ₹0 markup',
    span: 'md:col-span-6 lg:col-span-7'
  },
  {
    index: '02',
    icon: ShieldCheck,
    title: 'Verification Gates 0–6 (honest finish clamp)',
    text: 'An autonomous turn that touches files is blocked from falsely claiming verified completion until real workspace hygiene, TypeScript diagnostics, bundle build, unit tests, and preview overflow checks pass.',
    meta: 'Gates 0–6 · zero unverified finish claims',
    span: 'md:col-span-6 lg:col-span-5'
  },
  {
    index: '03',
    icon: FileDiff,
    title: 'Atomic multi-file edits & Auto-Save staging',
    text: 'NTFS and OneDrive-safe atomic writes keep multi-file updates consistent. Toggle Auto-Save OFF to hold pending edits in a Cursor-style Accept All / Reject bar above the composer before anything hits disk.',
    meta: 'patch_lines · apply_patch · Accept All / Reject',
    span: 'md:col-span-6 lg:col-span-5'
  },
  {
    index: '04',
    icon: Terminal,
    title: 'Parallel terminals, live preview & Git SCM',
    text: 'Run 2 interactive shells side by side, preview Vite, Next.js, or Python backends with runtime console error forwarding and 375x812 overflow probes, and Push, Pull, or Sync commits straight from Source Control.',
    meta: '2 parallel shells · Preview Console · Git Sync',
    span: 'md:col-span-6 lg:col-span-7'
  }
];

const BENTO_SUPPORTING = [
  {
    icon: Lock,
    title: 'Signed Proof Ledger',
    text: 'Hash-chained SHA-256 + Ed25519 local receipts under .shadrox/proof-ledgers/ with automatic secret redaction and fail-closed verification.',
    meta: 'Ed25519 · SHA-256'
  },
  {
    icon: Network,
    title: 'OryTree Intel & Target Lock',
    text: 'Domain-grouped codebase indexing maps downstream callers before patching any symbol, eliminating blind edits across unrelated files.',
    meta: '37 native tools · Target Lock'
  }
];

export function Features({ onNavigate }: { onNavigate: LandingNavigate }) {
  const go = useGo(onNavigate);
  return (
    <section id="features" className="border-b border-line bg-base py-20 lg:py-28">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <p className="mb-3 text-center font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">Core engineering pillars</p>
        </Reveal>
        <Reveal delay={80}>
          <h2 className="mx-auto mb-4 max-w-[820px] text-balance text-center font-display text-3xl font-bold leading-[1.08] tracking-[-0.03em] text-ink sm:text-4xl">
            Stop trusting blind autocomplete. <em className="font-normal italic text-accent">Inspect every step.</em>
          </h2>
        </Reveal>
        <Reveal delay={160}>
          <p className="mx-auto mb-14 max-w-[650px] text-center text-[16px] leading-7 text-ink-3">
            CodeMirror 6 editor, OryTree code intelligence, Auto-Save diff staging, Verification
            Gates 0–6, parallel terminals, and live preview in one local workspace.
          </p>
        </Reveal>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-6 lg:grid-cols-12">
          {BENTO_PILLARS.map(({ index, icon: Icon, title, text, meta, span }, i) => (
            <Reveal key={title} as="article" delay={(i % 2) * 80} className={`h-full ${span}`}>
              <div className="flex h-full flex-col justify-between rounded-2xl border border-line bg-surface p-6 transition-colors duration-200 hover:border-accent-line sm:p-7">
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="grid size-11 place-items-center rounded-xl border border-line bg-base-2">
                      <Icon className="size-5 text-accent" strokeWidth={1.75} aria-hidden="true" />
                    </span>
                    <span className="font-mono text-[11px] font-bold tracking-[0.14em] text-ink-3 tabular-nums">{index}</span>
                  </div>
                  <h3 className="mt-5 text-[17px] font-bold leading-snug tracking-[-0.02em] text-ink">{title}</h3>
                  <p className="mt-2.5 max-w-[60ch] text-[13.5px] leading-6 text-ink-3">{text}</p>
                </div>
                <p className="mt-6 border-t border-line pt-3.5 font-mono text-[11px] text-ink-3">{meta}</p>
              </div>
            </Reveal>
          ))}

          {BENTO_SUPPORTING.map(({ icon: Icon, title, text, meta }, i) => (
            <Reveal key={title} as="article" delay={i * 80} className="h-full md:col-span-3 lg:col-span-4">
              <div className="flex h-full flex-col justify-between rounded-2xl border border-line bg-surface p-6 transition-colors duration-200 hover:border-accent-line sm:p-7">
                <div>
                  <span className="grid size-11 place-items-center rounded-xl border border-line bg-base-2">
                    <Icon className="size-5 text-accent" strokeWidth={1.75} aria-hidden="true" />
                  </span>
                  <h3 className="mt-5 text-[16px] font-bold leading-snug tracking-[-0.02em] text-ink">{title}</h3>
                  <p className="mt-2 text-[13.5px] leading-6 text-ink-3">{text}</p>
                </div>
                <p className="mt-5 border-t border-line pt-3.5 font-mono text-[11px] text-ink-3">{meta}</p>
              </div>
            </Reveal>
          ))}

          <Reveal delay={160} className="h-full md:col-span-6 lg:col-span-4">
            <a
              href="/features"
              onClick={(e) => go(e, '/features')}
              className="group flex h-full cursor-pointer flex-col justify-between rounded-2xl border border-line bg-base-2 p-6 transition-colors duration-200 hover:border-accent-line sm:p-7"
            >
              <span className="grid size-11 place-items-center rounded-xl border border-line bg-surface">
                <ArrowRight className="size-5 text-accent transition-transform duration-200 group-hover:translate-x-0.5" strokeWidth={1.75} aria-hidden="true" />
              </span>
              <div className="mt-6">
                <h3 className="text-[16px] font-bold leading-snug tracking-[-0.02em] text-ink">See all 37 tools &amp; capability sheet</h3>
                <p className="mt-2 text-[13.5px] leading-6 text-ink-3">
                  Includes Ctrl+K inline edits, Ctrl+V screenshots, CodeMirror 6 split groups, MCP tools, and search &amp; replace.
                </p>
                <span className="mt-5 inline-flex items-center gap-1.5 text-[13px] font-semibold text-accent">
                  Browse full capabilities
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </span>
              </div>
            </a>
          </Reveal>
        </div>
      </div>
    </section>
  );
}

/* ----------------------------------------------------------- How It Works */

const STEPS = [
  {
    icon: LogIn,
    num: '01',
    title: 'Sign in with Google',
    text: 'The first screen asks you to continue with Google. Your browser handles the sign-in and returns you to the app. ShadRox stores only your email, name, avatar URL, app version, and platform.'
  },
  {
    icon: FolderTree,
    num: '02',
    title: 'Open a folder',
    text: 'Choose any project folder from your computer. ShadRox builds a compact repo map, loads your rule files, and sets up the workspace — no cloud sync, no upload.'
  },
  {
    icon: MousePointerClick,
    num: '03',
    title: 'Explore and build',
    text: 'Browse files, edit code, review AI-proposed diffs before applying, and queue a follow-up message while the current AI turn is still running.'
  },
  {
    icon: Play,
    num: '04',
    title: 'Run and preview',
    text: 'Start a supported project or open a static site directly in the app. ShadRox asks before installing missing dependencies or launching a detected preview script.'
  }
];

export function HowItWorks() {
  return (
    <section id="flow" className="border-b border-line bg-base-2 py-20 lg:py-28">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid gap-12 lg:grid-cols-[.75fr_1.25fr] lg:gap-20">
          <Reveal>
            <div className="lg:sticky lg:top-32">
              <p className="mb-4 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">The flow</p>
              <h2 className="max-w-xs font-display text-3xl font-bold leading-[1.12] tracking-[-0.03em] text-ink sm:text-4xl">
                Open a project and <em className="font-normal italic text-accent">get into the flow.</em>
              </h2>
              <p className="mt-5 max-w-xs text-sm leading-6 text-ink-3">
                Four steps from install to a running preview, with no cloud project setup required.
              </p>
            </div>
          </Reveal>

          <div className="relative">
            <div
              aria-hidden="true"
              className="absolute bottom-6 left-[17px] top-3 w-px"
              style={{ background: 'linear-gradient(to bottom, var(--accent-line), transparent)' }}
            />
            <ol className="divide-y divide-line">
              {STEPS.map(({ icon: Icon, num, title, text }, i) => (
                <Reveal as="li" key={title} delay={i * 100}>
                  <div className={`group relative flex gap-5 pb-7 ${i > 0 ? 'pt-7' : ''}`}>
                    <span className="relative z-10 grid size-9 shrink-0 place-items-center rounded-full border border-line bg-surface font-mono text-[11px] font-bold text-accent transition-colors duration-300 group-hover:border-accent-line group-hover:bg-base-3">
                      {num}
                    </span>
                    <div className="pt-0.5">
                      <div className="mb-2 flex items-center gap-2">
                        <Icon className="size-4 shrink-0 text-accent" strokeWidth={1.75} aria-hidden="true" />
                        <h3 className="text-[15px] font-bold tracking-[-0.01em] text-ink">{title}</h3>
                      </div>
                      <p className="max-w-md text-[13.5px] leading-6 text-ink-3">{text}</p>
                    </div>
                  </div>
                </Reveal>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------- Comparison & Why Not */

interface ComparisonRow {
  dimension: string;
  cloudProxy: string;
  shadrox: string;
  cloudStatus: 'no' | 'partial';
}

const COMPARISON_ROWS: ComparisonRow[] = [
  {
    dimension: 'Pricing & billing',
    cloudProxy: '$20+/month recurring seat subscription',
    shadrox: '₹0 Free Forever BYOK · optional ₹649 one-time Starter',
    cloudStatus: 'no'
  },
  {
    dimension: 'API keys & token markup',
    cloudProxy: 'Proxied through vendor cloud with rate limits',
    shadrox: 'OS safeStorage (DPAPI) · direct to provider · ₹0 markup',
    cloudStatus: 'no'
  },
  {
    dimension: 'Source code privacy',
    cloudProxy: 'Repo files synced & indexed remotely',
    shadrox: '0 files synced to ShadRox cloud · 100% local disk',
    cloudStatus: 'no'
  },
  {
    dimension: 'Verification honesty',
    cloudProxy: 'Can report done without passing build or tests',
    shadrox: 'Verification Gates 0–6 enforced before claiming finish',
    cloudStatus: 'partial'
  },
  {
    dimension: 'Audit trail & staged diffs',
    cloudProxy: 'Opaque session logs with auto-applied rewrites',
    shadrox: 'Ed25519 + SHA-256 Proof Ledger & Auto-Save OFF staging bar',
    cloudStatus: 'partial'
  },
  {
    dimension: 'Local models (Ollama / LM Studio)',
    cloudProxy: 'Restricted or blocked behind cloud proxy tiers',
    shadrox: 'Native localhost OpenAI-compatible routing built in',
    cloudStatus: 'partial'
  }
];

const WORKFLOW_COMPARISONS = [
  {
    title: 'Aider · Cline',
    text: 'Strong terminal and extension agents, while your editor, browser preview, and Git UI live apart. ShadRox brings OryTree intel, 37 tools, Verification Gates 0–6, parallel shells, and live preview into one native app.'
  },
  {
    title: 'Multi-plugin editor stacks',
    text: 'Instead of wiring six extensions together, open a local folder and get CodeMirror 6, AI chat, Proof Ledger receipts, Git Sync, and preview console diagnostics ready together.'
  }
];

export function WhyNot() {
  return (
    <section id="why" className="border-b border-line bg-base-2 py-20 lg:py-28">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <p className="mb-3 text-center font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">Side-by-side comparison</p>
        </Reveal>
        <Reveal delay={80}>
          <h2 className="mx-auto mb-4 max-w-[860px] text-balance text-center font-display text-3xl font-bold leading-[1.08] tracking-[-0.03em] text-ink sm:text-4xl">
            Cloud-Proxy AI IDEs ($20/mo) <em className="font-normal italic text-accent">vs ShadRox.</em>
          </h2>
        </Reveal>
        <Reveal delay={160}>
          <p className="mx-auto mb-12 max-w-[660px] text-center text-[16px] leading-7 text-ink-3">
            Keep your keys, keep your code on disk, pay zero recurring subscription tax, and get
            cryptographically verifiable verification before edits land.
          </p>
        </Reveal>

        {/* Responsive comparison table: clean cards on mobile, 3-col hairline table on md+ */}
        <Reveal variant="scale">
          <div className="mx-auto max-w-5xl overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-panel)]">
            <div className="hidden border-b border-line bg-base-3 px-6 py-4 font-mono text-[11px] font-bold uppercase tracking-[0.14em] md:grid md:grid-cols-[1.1fr_1.2fr_1.3fr] md:gap-6">
              <span className="text-ink-3">Capability</span>
              <span className="text-ink-3">Cloud-Proxy AI IDEs ($20/mo)</span>
              <span className="text-accent">ShadRox (Free BYOK / ₹649 One-Time)</span>
            </div>

            <div className="divide-y divide-line">
              {COMPARISON_ROWS.map((row) => (
                <div
                  key={row.dimension}
                  className="grid gap-3 px-5 py-4 text-[13px] md:grid-cols-[1.1fr_1.2fr_1.3fr] md:items-center md:gap-6 md:px-6 md:py-4"
                >
                  <div className="font-semibold text-ink">{row.dimension}</div>
                  <div className="flex items-start gap-2 text-ink-3">
                    {row.cloudStatus === 'no' ? (
                      <X className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden="true" />
                    ) : (
                      <Minus className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
                    )}
                    <div>
                      <span className="block font-mono text-[10px] uppercase tracking-wider text-ink-4 md:hidden">Cloud-Proxy IDEs ($20/mo)</span>
                      <span>{row.cloudProxy}</span>
                    </div>
                  </div>
                  <div className="flex items-start gap-2 font-medium text-ink">
                    <Check className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden="true" />
                    <div>
                      <span className="block font-mono text-[10px] uppercase tracking-wider text-accent md:hidden">ShadRox (Free BYOK / ₹649)</span>
                      <span>{row.shadrox}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </Reveal>

        <div className="mx-auto mt-6 grid max-w-5xl gap-4 md:grid-cols-2">
          {WORKFLOW_COMPARISONS.map(({ title, text }, i) => (
            <Reveal key={title} delay={i * 90}>
              <div className="flex h-full gap-4 rounded-2xl border border-line bg-surface p-5 sm:p-6">
                <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-base-2 font-mono text-[10px] font-bold uppercase text-accent">vs</span>
                <div>
                  <h3 className="text-[14.5px] font-bold text-ink">{title}</h3>
                  <p className="mt-1.5 text-[13px] leading-6 text-ink-3">{text}</p>
                </div>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------- Preview Support */

const SUPPORTED = [
  'Static sites',
  'Vite & Next.js',
  'Nuxt · Astro · SvelteKit',
  'Angular · webpack · Parcel',
  'Node-based web projects',
  'Python · Go · PHP · Java · .NET'
];
const CAVEATS = [
  'Backend runtime must be installed on your machine',
  'Some external sites block embedded previews',
  'Click-to-source works for pages served by ShadRox'
];

export function PreviewSupport() {
  return (
    <section className="border-b border-line bg-base py-20 lg:py-28">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal variant="scale">
          <div className="relative overflow-hidden rounded-2xl border border-line bg-base-2 p-6 sm:p-10 lg:p-12">
            <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 size-80 rounded-full blur-3xl" style={{ background: 'radial-gradient(circle, var(--glow), transparent 70%)' }} />
            <div className="relative grid gap-10 lg:grid-cols-[1.1fr_.9fr] lg:items-end lg:gap-14">
              <div>
                <p className="mb-4 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">Preview support</p>
                <h2 className="max-w-xl font-display text-3xl font-bold leading-[1.12] tracking-[-0.03em] text-ink sm:text-4xl">
                  Preview the web projects <em className="font-normal italic text-accent">you are working on.</em>
                </h2>
                <p className="mt-4 max-w-xl text-[13.5px] leading-6 text-ink-3">
                  ShadRox can serve static sites and launch detected Node-based web projects with
                  supported package scripts. It detects Python, Go, PHP, Java, and .NET entry
                  points — the runtime itself must be installed on your machine. Opening a project
                  workspace automatically starts its detected preview script and may offer to
                  install missing dependencies.
                </p>

                <div className="mt-8 grid gap-6 sm:grid-cols-2">
                  <div>
                    <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-ok">Currently supported</p>
                    <ul className="space-y-1.5 border-t border-line pt-3">
                      {SUPPORTED.map((s) => (
                        <li key={s} className="flex items-center gap-2 text-[12.5px] font-medium text-ink-2">
                          <Check className="size-3.5 shrink-0 text-ok" aria-hidden="true" />
                          <span>{s}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-3">Good to know</p>
                    <ul className="space-y-1.5 border-t border-line pt-3">
                      {CAVEATS.map((s) => (
                        <li key={s} className="text-[12.5px] leading-5 text-ink-3">{s}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-xl border border-line bg-surface px-5 py-4 text-[13.5px] font-medium leading-6 text-ink shadow-[var(--shadow-panel)]">
                <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-base-2">
                  <Play className="size-4 text-accent" aria-hidden="true" />
                </div>
                Managed run actions, with your approval before anything installs or launches.
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- Privacy */

const PRIVACY_GUARANTEES = [
  {
    icon: FolderTree,
    title: 'Project files stay on your disk',
    text: 'ShadRox edits files locally. There is no ShadRox cloud project sync — the app opens the folder you pick.'
  },
  {
    icon: KeyRound,
    title: 'Keys encrypted on your device',
    text: 'Your Gemini, Groq, or compatible key lives in OS-backed encrypted storage. Requests go from your machine directly to the provider — ShadRox servers never receive the key.'
  },
  {
    icon: Eye,
    title: 'Only prompt + context go to AI',
    text: 'When you ask AI for help, the prompt and the context you choose are sent to the provider you selected. Point it at Ollama or LM Studio and the prompt stays on your PC.'
  },
  {
    icon: ShieldCheck,
    title: 'Guarded commands, default-deny',
    text: 'Every shell command — even npm test or git status — opens a native approval dialog with a plain-language risk notice, and the workspace is re-checked between approval and execution.'
  },
  {
    icon: Sparkles,
    title: 'Reviewable changes',
    text: 'Edits arrive as diffs. Unsafe patches are held for review instead of written in place, and file notes report the real apply outcome.'
  }
];

export function Privacy() {
  return (
    <section id="privacy" className="border-b border-line bg-base py-20 lg:py-28">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid items-start gap-12 lg:grid-cols-2 lg:gap-20">
          <Reveal>
            <div>
              <p className="mb-4 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">Privacy</p>
              <h2 className="max-w-lg font-display text-3xl font-bold leading-[1.1] tracking-[-0.03em] text-ink sm:text-4xl">
                Local project workflow, <em className="font-normal italic text-accent">clear AI data flow.</em>
              </h2>
              <p className="mt-5 max-w-xl text-sm leading-7 text-ink-3">
                Your project folder is opened and edited on your computer. When you send a message
                to AI, the prompt and the project context included with that request are sent to
                the provider you selected — and your key never touches ShadRox servers.
              </p>

              <div className="mt-8 flex items-center gap-3 rounded-xl border border-line bg-surface p-5">
                <div className="flex min-w-[80px] flex-col items-center gap-1.5 text-center">
                  <div className="grid size-12 place-items-center rounded-xl border border-line bg-base-2">
                    <FolderTree className="size-5 text-accent" aria-hidden="true" />
                  </div>
                  <p className="text-[11px] font-semibold text-ink">Your computer</p>
                  <p className="text-[10px] leading-3 text-ink-3">files · key · rules</p>
                </div>
                <div className="flex flex-1 flex-col items-center gap-1 px-1">
                  <svg width="100%" height="20" viewBox="0 0 80 20" fill="none" className="overflow-visible text-accent" aria-hidden="true">
                    <line x1="2" y1="10" x2="72" y2="10" stroke="currentColor" strokeWidth="1.5" strokeDasharray="6 6" />
                    <path d="M66 5L74 10L66 15" fill="none" stroke="currentColor" strokeWidth="1.5" />
                  </svg>
                  <span className="whitespace-nowrap font-mono text-[10px] text-ink-3">prompt + context</span>
                </div>
                <div className="flex min-w-[80px] flex-col items-center gap-1.5 text-center">
                  <div className="grid size-12 place-items-center rounded-xl border border-line bg-base-2">
                    <Bot className="size-5 text-cool" aria-hidden="true" />
                  </div>
                  <p className="text-[11px] font-semibold text-ink">AI provider</p>
                  <p className="text-[10px] leading-3 text-ink-3">Gemini · Groq · custom</p>
                </div>
              </div>
            </div>
          </Reveal>

          <Reveal variant="scale" delay={120}>
            <div className="grid gap-3">
              {PRIVACY_GUARANTEES.map(({ icon: Icon, title, text }) => (
                <div key={title} className="flex gap-4 rounded-xl border border-line bg-surface p-5 transition-colors duration-300 hover:border-accent-line">
                  <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-base-2">
                    <Icon className="size-4 text-accent" strokeWidth={1.75} aria-hidden="true" />
                  </div>
                  <div>
                    <h3 className="mb-1 text-sm font-bold text-ink">{title}</h3>
                    <p className="text-[13px] leading-5 text-ink-3">{text}</p>
                  </div>
                </div>
              ))}
              <div className="flex items-center gap-2 rounded-xl border border-line bg-base-2 px-5 py-3.5 text-sm font-semibold text-ink">
                <Check className="size-4 shrink-0 text-ok" aria-hidden="true" />
                Local files · Provider-powered AI · Guarded commands
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------- Feedback Note */

export function FeedbackNote() {
  return (
    <section id="feedback" className="border-b border-line bg-base-2 py-10 lg:py-12">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:gap-5">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-surface">
              <MessagesSquare className="size-4 text-accent" strokeWidth={1.75} aria-hidden="true" />
            </span>
            <div className="min-w-0 max-w-[760px]">
              <h2 className="text-[15px] font-bold tracking-[-0.01em] text-ink">Feedback goes straight to the maker.</h2>
              <p className="mt-1.5 text-[13.5px] leading-6 text-ink-3">
                The Feedback button sends only the message you type — marked as a bug or a feature —
                with the date, to a private Google Sheet. No email, no account details, no code or
                file names, no diagnostics.
              </p>
              <p className="mt-2 text-xs leading-5 text-ink-4">No ShadRox server sits in this path.</p>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------ Beta Honesty */

const BETA_POINTS = [
  'Review every AI diff and keep Git or backups for important work',
  'Google sign-in is required to enter the app',
  'The unified autonomous agent and its multi-step runs are evolving',
  'Preview support depends on your project and installed runtimes',
  'Free BYOK turns are neither metered nor capped; Starter adds a fixed one-time ₹649 pool that never renews'
];

export function BetaHonesty({ onNavigate }: { onNavigate: LandingNavigate }) {
  const go = useGo(onNavigate);
  return (
    <section id="beta" className="border-b border-line bg-base py-20 lg:py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal variant="scale">
          <div className="grid gap-10 rounded-2xl border border-line bg-surface p-7 sm:p-10 lg:grid-cols-2 lg:gap-14 lg:p-12">
            <div>
              <p className="mb-4 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">Beta status</p>
              <h2 className="font-display text-3xl font-bold leading-[1.12] tracking-[-0.03em] text-ink sm:text-4xl">
                Beta, and <em className="font-normal italic text-accent">honest</em> about it.
              </h2>
              <p className="mt-5 max-w-md text-sm leading-7 text-ink-3">
                ShadRox is beta software, not a mature replacement for a general-purpose IDE.
                Agent output and model-generated edits can be incorrect, so review changes and
                keep backups for important work.
              </p>
            </div>
            <div>
              <ul className="space-y-3.5">
                {BETA_POINTS.map((p) => (
                  <li key={p} className="flex gap-3 text-[13.5px] leading-6 text-ink-2">
                    <span className="mt-[9px] size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                    {p}
                  </li>
                ))}
              </ul>
              <a
                href="/download"
                onClick={(e) => go(e, '/download')}
                className="mt-7 inline-flex items-center gap-2 rounded-xl bg-accent-strong px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 cursor-pointer"
              >
                <Download className="size-4" aria-hidden="true" />
                Download for Windows
              </a>
              <p className="mt-3 text-xs leading-5 text-ink-4">
                Windows shows a SmartScreen warning for unsigned builds — More → Run anyway.
              </p>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------- FAQ */

export function Faq({ limit }: { limit?: number }) {
  const [open, setOpen] = useState<number | null>(0);
  const items = limit ? FAQS.slice(0, limit) : FAQS;

  return (
    <section id="faq" className="border-b border-line bg-base-2 py-20 lg:py-28">
      <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
        <Reveal className="mb-12 text-center">
          <p className="mb-4 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">Good to know</p>
          <h2 className="font-display text-3xl font-bold leading-[1.1] tracking-[-0.03em] text-ink sm:text-4xl">
            Questions, <em className="font-normal italic text-accent">answered.</em>
          </h2>
        </Reveal>

        <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
          {items.map((item, i) => {
            const isOpen = open === i;
            return (
              <Reveal key={item.q} delay={i * 50}>
                <div className={`px-5 py-1.5 transition-colors duration-200 sm:px-6 ${isOpen ? 'bg-base-2' : ''}`}>
                  <h3>
                    <button
                      type="button"
                      id={`faq-q-${i}`}
                      onClick={() => setOpen(isOpen ? null : i)}
                      className="flex min-h-[52px] w-full cursor-pointer items-center justify-between gap-4 py-3 text-left text-[15px] font-semibold leading-snug tracking-[-0.01em] text-ink transition-colors hover:text-accent"
                      aria-expanded={isOpen}
                      aria-controls={`faq-a-${i}`}
                    >
                      <span>{item.q}</span>
                      <ChevronDown
                        className={`size-4 shrink-0 text-ink-3 transition-transform duration-300 ${isOpen ? 'rotate-180 text-accent' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                  </h3>
                  <div
                    id={`faq-a-${i}`}
                    role="region"
                    aria-labelledby={`faq-q-${i}`}
                    aria-hidden={!isOpen}
                    className={`faq-panel ${isOpen ? 'open' : ''}`}
                  >
                    <div className="faq-inner">
                      <p className="max-w-2xl pb-4 pr-8 text-[13.5px] leading-6 text-ink-3">{item.a}</p>
                    </div>
                  </div>
                </div>
              </Reveal>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------- Starter Pricing */

export function StarterPricing({ onNavigate }: { onNavigate: LandingNavigate }) {
  const go = useGo(onNavigate);
  return (
    <section id="pricing" className="border-b border-line bg-base-2 py-20 lg:py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto mb-12 max-w-[740px] text-center">
          <Reveal><p className="mb-3 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">Transparent Pricing</p></Reveal>
          <Reveal delay={80}>
            <h2 className="text-balance font-display text-3xl font-bold leading-[1.1] tracking-[-0.03em] text-ink sm:text-4xl">
              Free forever with BYOK, or <em className="font-normal italic text-accent">₹649 one-time.</em>
            </h2>
          </Reveal>
          <Reveal delay={140}>
            <p className="mx-auto mt-4 max-w-[620px] text-pretty text-[16px] leading-7 text-ink-3">
              Zero recurring subscriptions. Bring your own keys at zero markup, or unlock ShadRox
              Starter for a fixed one-time 10M input + 3M output token pool with 90/10 smart routing.
            </p>
          </Reveal>
        </div>

        <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-2">
          <Reveal>
            <div className="flex h-full flex-col justify-between rounded-3xl border border-line bg-surface p-7 shadow-[var(--shadow-panel)] sm:p-8">
              <div>
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="text-xl font-bold text-ink">Free · True BYOK</h3>
                    <p className="mt-0.5 text-xs font-medium text-ink-3">Zero lock-in · Unlimited turns via your key</p>
                  </div>
                  <div className="text-right">
                    <span className="font-mono text-3xl font-bold tabular-nums text-ink">₹0</span>
                    <div className="font-mono text-[10px] uppercase tracking-wider text-ink-3">FOREVER</div>
                  </div>
                </div>
                <p className="mt-3 text-sm leading-6 text-ink-3">
                  Connect your own Gemini, Groq, Anthropic, OpenAI-compatible, or localhost Ollama
                  key encrypted in OS safeStorage with ₹0 platform markup.
                </p>
                <ul className="mt-6 space-y-2.5 text-sm text-ink-2">
                  <li className="flex items-center gap-2.5">
                    <Check className="size-4 shrink-0 text-ok" aria-hidden="true" />
                    Full desktop IDE, 37 agent tools, OryTree intel &amp; Verification Gates 0–6
                  </li>
                  <li className="flex items-center gap-2.5">
                    <Check className="size-4 shrink-0 text-ok" aria-hidden="true" />
                    Signed Proof Ledger (.shadrox/proof-ledgers/) &amp; Auto-Save OFF diff staging
                  </li>
                  <li className="flex items-center gap-2.5">
                    <Check className="size-4 shrink-0 text-ok" aria-hidden="true" />
                    Live preview, 2 parallel terminals &amp; Git Push / Pull / Sync
                  </li>
                </ul>
              </div>
              <div className="mt-8 flex flex-col gap-2.5 sm:flex-row">
                <a
                  href="/download"
                  onClick={(e) => go(e, '/download')}
                  className="inline-flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-line-2 bg-base-2 px-5 py-3 text-sm font-semibold text-ink transition-colors hover:border-accent-line"
                >
                  <Download className="size-4" aria-hidden="true" />
                  Download Free
                </a>
                <a
                  href="/auth"
                  onClick={(e) => go(e, '/auth')}
                  className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-line bg-surface px-4 py-3 text-sm font-semibold text-ink-2 transition-colors hover:border-line-2 hover:text-ink"
                >
                  Sign in
                </a>
              </div>
            </div>
          </Reveal>

          <Reveal delay={90}>
            <div className="flex h-full flex-col justify-between rounded-3xl border border-accent-line bg-surface p-7 shadow-[var(--shadow-panel)] sm:p-8">
              <div>
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="text-xl font-bold text-ink">ShadRox Starter</h3>
                    <p className="mt-0.5 text-xs font-semibold text-accent">One-time token pack · Never renews</p>
                  </div>
                  <div className="text-right">
                    <span className="font-mono text-3xl font-bold tabular-nums text-ink">₹649</span>
                    <div className="font-mono text-[10px] uppercase tracking-wider text-ink-3">ONE-TIME</div>
                  </div>
                </div>

                <div className="mt-5 space-y-2.5 rounded-2xl border border-line bg-base-2 p-4 text-xs">
                  <div className="flex items-center justify-between gap-2 font-mono tabular-nums">
                    <span className="inline-flex items-center gap-1.5 text-ink">
                      <Sparkles className="size-3.5 text-ok" aria-hidden="true" />
                      Input Pool
                    </span>
                    <span className="font-semibold text-ink-2">6M base + 4M GIFT = 10M</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 font-mono tabular-nums">
                    <span className="inline-flex items-center gap-1.5 text-ink">
                      <Cpu className="size-3.5 text-accent" aria-hidden="true" />
                      Output Pool
                    </span>
                    <span className="font-semibold text-ink-2">2M base + 1M GIFT = 3M</span>
                  </div>
                </div>

                <ul className="mt-5 space-y-2.5 text-sm text-ink-2">
                  <li className="flex items-center gap-2.5">
                    <Check className="size-4 shrink-0 text-ok" aria-hidden="true" />
                    Input models: Claude Haiku 5.5, Qwen3.7 Flash, GPT-6 Luna
                  </li>
                  <li className="flex items-center gap-2.5">
                    <Check className="size-4 shrink-0 text-ok" aria-hidden="true" />
                    90/10 output routing: Qwen 3.8 Flash &amp; DeepSeek V4.1 Flash
                  </li>
                  <li className="flex items-center gap-2.5">
                    <Check className="size-4 shrink-0 text-ok" aria-hidden="true" />
                    Cached prefix hits never drain your pool · BYOK always stays unlocked
                  </li>
                </ul>
              </div>

              <div className="mt-8 flex flex-col gap-2.5 sm:flex-row">
                <a
                  href="/dashboard"
                  onClick={(e) => go(e, '/dashboard')}
                  className="inline-flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-accent-strong px-5 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90"
                >
                  Get Starter — ₹649
                  <ArrowRight className="size-4" aria-hidden="true" />
                </a>
                <a
                  href="/pricing"
                  onClick={(e) => go(e, '/pricing')}
                  className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-line bg-base-2 px-4 py-3 text-sm font-semibold text-ink-2 transition-colors hover:border-line-2 hover:text-ink"
                >
                  Details
                </a>
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- Beta CTA */

export function BetaCta({ onNavigate }: { onNavigate: LandingNavigate }) {
  const go = useGo(onNavigate);
  return (
    <section id="get-shadrox" className="bg-base py-20 lg:py-28">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal variant="scale">
          <div className="relative mx-auto max-w-4xl overflow-hidden rounded-3xl border border-accent-line bg-surface text-center shadow-[var(--shadow-sheet)]">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-32 left-1/2 size-[28rem] -translate-x-1/2 rounded-full blur-[90px]"
              style={{ background: 'radial-gradient(closest-side, var(--glow), transparent)' }}
            />
            <div className="relative scroll-mt-28 px-6 py-12 sm:px-12 sm:py-14 lg:px-16 lg:py-16">
              <div className="mx-auto mb-6 grid size-12 place-items-center rounded-xl border border-line-2 bg-base-2">
                <Download className="size-5 text-accent" aria-hidden="true" />
              </div>
              <h2 className="mx-auto max-w-[560px] text-balance font-display text-3xl font-bold leading-[1.1] tracking-[-0.03em] text-ink sm:text-4xl">
                Download ShadRox for Windows.
              </h2>
              <p className="mx-auto mt-4 max-w-lg text-sm leading-6 text-ink-3">
                Version {APP_VERSION} for Windows 10 or 11 (64-bit). Free to download. Sign in with
                Google on launch, then connect your own Gemini, Groq, Ollama, or Starter key.
              </p>

              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <a
                  href="/download"
                  onClick={(e) => go(e, '/download')}
                  className="inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-accent-strong px-7 py-3 text-sm font-bold text-white shadow-[0_10px_28px_var(--glow)] transition-transform duration-200 hover:-translate-y-0.5 sm:w-auto"
                >
                  <Download className="size-4" aria-hidden="true" />
                  Download for Windows
                </a>
                <a
                  href="/releases"
                  onClick={(e) => go(e, '/releases')}
                  className="inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border border-line-2 bg-base-2 px-7 py-3 text-sm font-semibold text-ink transition-colors duration-200 hover:border-accent-line sm:w-auto"
                >
                  All releases
                  <ArrowRight className="size-4 text-accent" aria-hidden="true" />
                </a>
              </div>

              <p className="mt-5 text-xs leading-5 text-ink-3">
                Windows may warn about an unsigned installer — More → Run anyway.
                Verify SHA-512 checksums directly on the download page.
              </p>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ---------------------------------------------- 90/10 routing showcase */

export function RoutingShowcase() {
  return (
    <section id="routing" className="border-b border-line bg-base py-20">
      <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-2 lg:px-8">
        <div>
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">Intelligent Model Routing</p>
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
              <div className="text-xs font-semibold uppercase tracking-wider text-accent">Input Tier · 10M Pool (6M + 4M GIFT)</div>
              <div className="mt-2 flex flex-wrap gap-2">
                {STARTER_INPUT_MODELS.map((m) => (
                  <span key={m.id} className="rounded-lg border border-line bg-base-2 px-2.5 py-1 font-mono text-[11px] text-ink-2">{m.id}</span>
                ))}
              </div>
            </div>
            <div className="rounded-xl border border-line bg-surface p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-cool">Output Tier · 3M Pool (2M + 1M GIFT)</div>
              <div className="mt-2 flex flex-wrap gap-2">
                {STARTER_OUTPUT_MODELS.map((m) => (
                  <span key={m.id} className="rounded-lg border border-line bg-base-2 px-2.5 py-1 font-mono text-[11px] text-ink-2">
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
  );
}

/* ---------------------------------------------- Local enclave banner */

export function LocalEnclave({ onNavigate }: { onNavigate: LandingNavigate }) {
  const go = useGo(onNavigate);
  return (
    <section className="border-b border-line bg-base py-20">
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
              className="inline-flex items-center gap-2 rounded-xl bg-accent-strong px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 cursor-pointer"
            >
              <Download className="h-4 w-4" />
              Get ShadRox Now
            </a>
            <a
              href="/auth"
              onClick={(e) => go(e, '/auth')}
              className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-5 py-2.5 text-sm font-semibold text-ink transition-colors hover:border-line-2 cursor-pointer"
            >
              Sign in
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}