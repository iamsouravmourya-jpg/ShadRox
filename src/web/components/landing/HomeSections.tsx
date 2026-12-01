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
  FolderTree,
  GitBranch,
  GitCompareArrows,
  History,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  LogIn,
  MessagesSquare,
  MousePointerClick,
  Play,
  Replace,
  SearchCode,
  ShieldCheck,
  Sparkles,
  Terminal,
  TerminalSquare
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

  const trust = ['Local files on disk', 'BYOK · Gemini, Groq, Ollama', '1-click checkpoints', 'Google sign-in'];

  return (
    <section className="relative overflow-hidden border-b border-line bg-base pb-16 pt-16 sm:pt-20 lg:pb-24 lg:pt-24">
      <img
        src="/images/hero-atmosphere.jpg"
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-20 dark:opacity-30"
      />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-gradient-to-b from-base/60 via-base/75 to-base" />

      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-[860px] text-center">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">
            Desktop beta <span className="text-line-2">/</span> Windows 10 &amp; 11 <span className="text-line-2">/</span> v{APP_VERSION}
          </p>

          <h1 className="font-display mt-5 text-[clamp(2.35rem,6vw,4.5rem)] font-bold leading-[1.04] tracking-[-0.04em] text-ink">
            <span className="block">Your project, code, AI and preview</span>
            <span className="text-gradient block">in one workspace.</span>
          </h1>

          <p className="mx-auto mt-6 max-w-[620px] text-pretty text-[16px] leading-relaxed text-ink-3 sm:text-lg">
            Open a project folder and work with its files, code editor, a unified autonomous AI
            agent, live preview with console error forwarding, Git source control, and a parallel
            terminal in one desktop app. Your code stays on your computer.
          </p>

          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <a
              href="/download"
              onClick={(e) => go(e, '/download')}
              className="inline-flex w-full shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-accent-strong px-6 py-3.5 text-sm font-semibold text-white shadow-lg transition-opacity hover:opacity-90 sm:w-auto cursor-pointer"
            >
              <Download className="h-4 w-4" />
              Download for Windows
            </a>
            <a
              href="/features"
              onClick={(e) => go(e, '/features')}
              className="inline-flex w-full shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-line-2 bg-surface px-6 py-3.5 text-sm font-semibold text-ink transition-colors hover:border-accent-line sm:w-auto cursor-pointer"
            >
              Explore Features
              <ArrowRight className="h-4 w-4 text-accent" />
            </a>
          </div>

          <div className="mx-auto mt-10 max-w-md rounded-2xl border border-accent-line bg-surface p-6 text-left shadow-[var(--shadow-panel)]">
            <div className="border-b border-line pb-4">
              <h3 className="font-display text-base font-bold text-ink">Get Started Instantly</h3>
              <p className="text-xs text-ink-3">Continue with Google to sign in or create your account.</p>
            </div>
            <button
              type="button"
              onClick={() => void handleGoogleSignIn()}
              disabled={inlineBusy}
              className="mt-4 flex w-full items-center justify-center gap-3 rounded-xl bg-[var(--text)] px-4 py-3 text-sm font-semibold text-[var(--bg)] shadow-[0_1px_2px_rgba(0,0,0,0.25),inset_0_1px_0_rgba(255,255,255,0.08)] transition-[opacity,transform] duration-150 ease-out hover:opacity-90 active:scale-[0.99] disabled:opacity-50 cursor-pointer"
            >
              {inlineBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <GoogleIcon />}
              {inlineBusy ? 'Waiting for your browser…' : 'Continue with Google'}
            </button>
            {inlineError && (
              <div role="alert" className="mt-3 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
                {inlineError}
              </div>
            )}
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-ink-3">
            <span className="inline-flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-ok" />Zero login needed to download</span>
            <span className="inline-flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-ok" />BYOK always allowed</span>
            <span className="inline-flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-ok" />10M input + 3M output Starter pool</span>
          </div>
        </div>

        <div className="relative mx-auto mt-14 max-w-5xl lg:mt-20">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-10 top-8 -z-10 h-full rounded-[32px] blur-3xl"
            style={{ background: 'radial-gradient(ellipse at center, var(--glow), transparent 70%)' }}
          />
          <div className="rounded-[22px] border border-line-2 bg-base-2 p-1.5 shadow-[var(--shadow-sheet)] ring-1 ring-white/5 sm:p-2">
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
          Beta software · Review AI diffs before accepting and keep Git backups for important work.
        </p>
      </div>
    </section>
  );
}

/* ----------------------------------------------------------------- Stats */

const STATS = [
  { value: 0, lead: true, label: 'project files synced to cloud storage — your workspace stays on your disk' },
  { value: 3, label: 'AI provider families: Gemini, Groq, OpenAI-compatible (Ollama & LM Studio)' },
  { value: 3, label: 'auto-routed turn types: conversational, advisory, and execution — no mode switcher' },
  { value: 2, label: 'parallel terminals side by side, plus live preview with console error forwarding and 1-click checkpoints' }
];

function CountUp({ target }: { target: number }) {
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
          const p = Math.min(1, (now - t0) / 900);
          setValue(Math.round(target * (1 - Math.pow(1 - p, 3))));
          if (p < 1) raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
      },
      { threshold: 0.4 }
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [target]);

  return <span ref={ref}>{value}</span>;
}

export function Stats() {
  return (
    <section aria-label="ShadRox by the numbers" className="border-b border-line bg-base py-16 lg:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal variant="scale">
          <div className="grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
            {STATS.map(({ value, label, lead }) => (
              <div
                key={label}
                className={`flex flex-col gap-2 p-6 sm:p-7 ${
                  lead
                    ? 'bg-[linear-gradient(135deg,var(--accent-strong),var(--accent))] text-white'
                    : 'bg-surface text-ink'
                }`}
              >
                <b className={`text-[clamp(2rem,3.4vw,2.75rem)] font-bold leading-none tracking-[-0.04em] tabular-nums ${lead ? 'text-white' : 'text-gradient'}`}>
                  <CountUp target={value} />
                </b>
                <span className={`text-[12px] leading-5 ${lead ? 'text-white' : 'text-ink-3'}`}>{label}</span>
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
  { icon: FolderTree, label: 'Local project files' },
  { icon: FileCode2, label: 'CodeMirror 6 editor' },
  { icon: MessagesSquare, label: 'BYOK AI chat & queue' },
  { icon: Bot, label: 'Unified autonomous agent' },
  { icon: Eye, label: 'Live preview + console' },
  { icon: TerminalSquare, label: 'Parallel terminals' },
  { icon: GitBranch, label: 'Git Push · Pull · Sync' },
  { icon: Command, label: 'Command palette' },
  { icon: KeyRound, label: 'Gemini · Groq · Ollama' },
  { icon: ImageIcon, label: 'Ctrl+V image paste' },
  { icon: Replace, label: 'Workspace search & replace' },
  { icon: History, label: '1-click checkpoints' }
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
    kicker: '01. Unified agent',
    title: 'One autonomous agent, auto-routed',
    text: 'No mode switcher to manage. ShadRox classifies every turn and routes it automatically — a greeting sends a tiny prompt with zero tools, while a build request unlocks reads, edits, preview, Git, and guarded commands. Inline <svg> generation is built in.'
  },
  {
    icon: ShieldCheck,
    kicker: '02. Security',
    title: 'Enterprise hardening & NTFS safety',
    text: 'Custom AI endpoints verify DNS A/AAAA records against SSRF rebinding, popup windows run strictly sandboxed, .env secrets are excluded from packaging, and Windows NTFS rewinds plus process trees clean up reliably.'
  },
  {
    icon: GitCompareArrows,
    kicker: '03. Source control',
    title: 'Git Push / Pull / Sync + 1-click restore',
    text: 'Review inline diffs, then Push, Pull, or Sync without leaving the app. AI Studio-style checkpoints add a one-click ↺ Restore that rewinds files and your local Git position when a turn goes sideways.'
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
          <h2 className="mx-auto mb-4 max-w-[820px] text-center font-display text-3xl font-bold leading-[1.08] tracking-[-0.03em] text-ink sm:text-4xl">
            New in v{APP_VERSION} — <em className="font-normal italic text-accent">sharper under pressure.</em>
          </h2>
        </Reveal>
        <Reveal delay={160}>
          <p className="mx-auto mb-12 max-w-[640px] text-center text-[16px] leading-7 text-ink-3">
            One auto-routed autonomous agent, ultra-lean BYOK token usage, hardened desktop
            security, and one-click checkpoints with Git Push / Pull / Sync built in.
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
            <span>Risk-tiered shell guard with plain-language risk notices. Still free, still BYOK.</span>
            <a
              href="/releases"
              onClick={(e) => go(e, '/releases')}
              className="whitespace-nowrap font-semibold text-accent underline-offset-2 hover:underline cursor-pointer"
            >
              Read full v{APP_VERSION} release notes →
            </a>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------- Features */

const FEATURES = [
  {
    icon: MessagesSquare,
    title: 'AI chat & autonomous queue',
    text: 'Use Gemini, Groq, or any OpenAI-compatible endpoint (including Ollama and LM Studio) with your own BYOK key. Queue follow-up messages while a turn runs, review proposed diffs before applying, and escalate multi-file goals to verified milestones.',
    wide: true
  },
  {
    icon: ImageIcon,
    title: 'Paste screenshots · Ctrl+V',
    text: 'Drop or paste an image straight into chat with Ctrl+V. ShadRox attaches the screenshot so the agent can read UI bugs and mockups visually.'
  },
  {
    icon: FileCode2,
    title: 'Editor & Markdown',
    text: 'CodeMirror 6 with split editor groups, pinned and reorderable tabs, quick open, file outline, inline AI completions, and a one-click Markdown source/preview toggle.'
  },
  {
    icon: SearchCode,
    title: 'Code navigation',
    text: 'TypeScript diagnostics, go-to-definition, find references, rename symbols, quick fixes, semantic highlighting, and workspace symbol search.'
  },
  {
    icon: Command,
    title: 'Palette & Ctrl+K',
    text: 'Fuzzy-find files, workspace symbols, and commands from one palette. Select any code and press Ctrl+K for an inline AI edit with ghost-text completions.'
  },
  {
    icon: Eye,
    title: 'Local preview + console',
    text: 'Preview static sites, Vite, Next.js, Nuxt, Astro, Angular, SvelteKit, and Node projects with runtime error capture, console error forwarding, and click-to-source jump.'
  },
  {
    icon: Terminal,
    title: 'Parallel terminals',
    text: 'Run two terminal sessions side by side with resizable split panes rooted in your workspace. Assistant-initiated commands use a separate risk-tiered approval gate.'
  },
  {
    icon: GitBranch,
    title: 'Source control',
    text: 'Inspect staged and unstaged changes with inline diffs, then Git Push, Pull, or Sync and commit with AI-generated messages.',
    wide: true
  },
  {
    icon: Replace,
    title: 'Search & replace',
    text: 'Search files on disk and in open buffers with case-sensitive, whole-word, or regex controls, and replace selected or all occurrences.'
  },
  {
    icon: History,
    title: 'Signed edit receipts',
    text: 'Every agent mutation is recorded in a hash-chained local proof ledger with atomic rollback support if an experiment goes sideways.'
  }
];

export function Features({ onNavigate }: { onNavigate: LandingNavigate }) {
  const go = useGo(onNavigate);
  return (
    <section id="features" className="border-b border-line bg-base py-20 lg:py-28">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <p className="mb-3 text-center font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">Everything in one place</p>
        </Reveal>
        <Reveal delay={80}>
          <h2 className="mx-auto mb-4 max-w-[820px] text-center font-display text-3xl font-bold leading-[1.08] tracking-[-0.03em] text-ink sm:text-4xl">
            Stop switching windows. <em className="font-normal italic text-accent">Start shipping.</em>
          </h2>
        </Reveal>
        <Reveal delay={160}>
          <p className="mx-auto mb-14 max-w-[620px] text-center text-[16px] leading-7 text-ink-3">
            Editor, a unified autonomous AI agent, live preview, Git tools, and parallel terminals
            live side by side in one local-first workspace.
          </p>
        </Reveal>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(({ icon: Icon, title, text, wide }, i) => (
            <Reveal key={title} as="article" delay={(i % 3) * 80} className={`h-full ${wide ? 'md:col-span-2' : ''}`}>
              <div className="flex h-full flex-col rounded-2xl border border-line bg-surface p-6 sm:p-7">
                <span className="grid size-11 place-items-center rounded-xl border border-line bg-base-2">
                  <Icon className="size-5 text-accent" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <h3 className="mt-5 text-[16px] font-bold leading-snug tracking-[-0.02em] text-ink">{title}</h3>
                <p className="mt-2 max-w-[56ch] text-[13.5px] leading-6 text-ink-3">{text}</p>
              </div>
            </Reveal>
          ))}

          <Reveal delay={80} className="h-full md:col-span-2 lg:col-span-1">
            <a
              href="/features"
              onClick={(e) => go(e, '/features')}
              className="group flex h-full flex-col justify-between rounded-2xl border border-line bg-base-2 p-6 transition-colors hover:border-accent-line sm:p-7 cursor-pointer"
            >
              <span className="grid size-11 place-items-center rounded-xl border border-line bg-surface">
                <ArrowRight className="size-5 text-accent transition-transform duration-300 group-hover:translate-x-0.5" strokeWidth={1.75} aria-hidden="true" />
              </span>
              <div className="mt-8">
                <h3 className="text-[16px] font-bold leading-snug tracking-[-0.02em] text-ink">See every capability</h3>
                <p className="mt-2 text-[13.5px] leading-6 text-ink-3">The full, itemised breakdown grouped by how you build.</p>
                <span className="mt-4 inline-flex items-center gap-1.5 text-[13px] font-semibold text-accent">
                  Browse features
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

/* --------------------------------------------------------------- Why Not */

const COMPARISONS = [
  {
    title: 'Aider · Cline',
    text: 'Aider drives from a terminal and Cline is a plugin inside another editor — strong agents, but the workspace lives somewhere else. ShadRox keeps the same bounded, review-and-accept loop and adds the explorer, preview, Git tools and terminal in one app.'
  },
  {
    title: 'Cloud AI editors',
    text: 'Requests go from your machine to the provider you configure — not through a ShadRox server, and your key is never sent to one. Point it at Ollama or LM Studio and the prompt stays on your PC.'
  },
  {
    title: 'Editor + plugin stacks',
    text: 'One native app instead of six extensions. Open a folder and the explorer, chat, preview and shell are already wired together.'
  }
];

export function WhyNot() {
  return (
    <section id="why" className="border-b border-line bg-base-2 py-20 lg:py-28">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <p className="mb-3 text-center font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">Why not just…</p>
        </Reveal>
        <Reveal delay={80}>
          <h2 className="mx-auto mb-4 max-w-[860px] text-center font-display text-3xl font-bold leading-[1.08] tracking-[-0.03em] text-ink sm:text-4xl">
            Aider and Cline are <em className="font-normal italic text-accent">powerful.</em>
            <br className="hidden sm:block" /> Neither one is the whole workspace.
          </h2>
        </Reveal>
        <Reveal delay={160}>
          <p className="mx-auto mb-12 max-w-[640px] text-center text-[16px] leading-7 text-ink-3">
            Same review-and-accept discipline and bring-your-own-key pricing — plus the editor,
            live preview, Git UI and terminal in the same window.
          </p>
        </Reveal>

        <div className="mx-auto grid max-w-[860px] overflow-hidden rounded-2xl border border-line bg-surface">
          {COMPARISONS.map(({ title, text }, i) => (
            <Reveal key={title} delay={i * 100} className="border-b border-line last:border-b-0">
              <div className="flex gap-5 p-6 transition-colors duration-300 hover:bg-base-2 sm:p-7">
                <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-base-2 font-mono text-[11px] font-bold uppercase text-accent">vs</span>
                <div>
                  <h3 className="mb-1.5 text-[15px] font-bold tracking-[-0.01em] text-ink">{title}</h3>
                  <p className="text-[13.5px] leading-6 text-ink-3">{text}</p>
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
          <Reveal><p className="mb-3 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">Pricing</p></Reveal>
          <Reveal delay={80}>
            <h2 className="font-display text-3xl font-bold leading-[1.1] tracking-[-0.03em] text-ink sm:text-4xl">
              Free forever with BYOK, or <em className="font-normal italic text-accent">₹649 one-time.</em>
            </h2>
          </Reveal>
          <Reveal delay={140}>
            <p className="mx-auto mt-4 max-w-[600px] text-pretty text-[16px] leading-7 text-ink-3">
              Download with zero sign-in on Free BYOK, or unlock ShadRox Starter for a fixed one-time
              token pool with 90/10 smart model routing and no recurring subscription.
            </p>
          </Reveal>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Reveal>
            <div className="flex h-full flex-col justify-between rounded-3xl border border-line bg-surface p-7 sm:p-8">
              <div>
                <div className="flex items-center justify-between">
                  <h3 className="text-xl font-bold text-ink">Free · BYOK</h3>
                  <span className="font-mono text-2xl font-bold tabular-nums text-ink">₹0</span>
                </div>
                <p className="mt-2 text-sm text-ink-3">
                  No sign-in needed to download. Bring your own Gemini, Groq, Anthropic, OpenAI, or Ollama key.
                </p>
                <ul className="mt-6 space-y-2.5 text-sm text-ink-2">
                  <li className="flex items-center gap-2.5">
                    <Check className="size-4 shrink-0 text-ok" aria-hidden="true" />
                    Full desktop editor, live preview, Git diff review &amp; terminal
                  </li>
                  <li className="flex items-center gap-2.5">
                    <Check className="size-4 shrink-0 text-ok" aria-hidden="true" />
                    0 managed tokens — unlimited local turns via your own key
                  </li>
                </ul>
              </div>
              <a
                href="/download"
                onClick={(e) => go(e, '/download')}
                className="mt-8 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-line bg-base-2 px-5 py-3 text-sm font-semibold text-ink transition-colors hover:border-accent-line cursor-pointer"
              >
                <Download className="size-4" aria-hidden="true" />
                Download Free (No Login)
              </a>
            </div>
          </Reveal>

          <Reveal delay={90}>
            <div className="flex h-full flex-col justify-between rounded-3xl border border-accent-line bg-surface p-7 sm:p-8">
              <div>
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xl font-bold text-ink">ShadRox Starter</h3>
                    <p className="mt-0.5 text-xs font-semibold text-accent">One-time purchase · Never renews</p>
                  </div>
                  <div className="text-right">
                    <span className="font-mono text-3xl font-bold tabular-nums text-ink">₹649</span>
                    <div className="font-mono text-[10px] uppercase tracking-wider text-ink-3">ONE-TIME</div>
                  </div>
                </div>

                <div className="mt-5 space-y-3 rounded-2xl border border-line bg-base-2 p-4 text-xs">
                  <div className="flex items-center justify-between font-mono tabular-nums">
                    <span className="inline-flex items-center gap-1.5 text-ink">
                      <Sparkles className="size-3.5 text-ok" aria-hidden="true" />
                      Input Pool
                    </span>
                    <span className="text-ink-2">6M base + 4M GIFT = 10M</span>
                  </div>
                  <div className="flex items-center justify-between font-mono tabular-nums">
                    <span className="inline-flex items-center gap-1.5 text-ink">
                      <Cpu className="size-3.5 text-accent" aria-hidden="true" />
                      Output Pool
                    </span>
                    <span className="text-ink-2">2M base + 1M GIFT = 3M</span>
                  </div>
                </div>

                <ul className="mt-5 space-y-2 text-sm text-ink-2">
                  <li className="flex items-center gap-2.5">
                    <Check className="size-4 shrink-0 text-ok" aria-hidden="true" />
                    Input models: Claude Haiku 5.5, Qwen3.7 Flash, GPT-6 Luna
                  </li>
                  <li className="flex items-center gap-2.5">
                    <Check className="size-4 shrink-0 text-ok" aria-hidden="true" />
                    90/10 output routing: Qwen3.8 Flash &amp; DeepSeek V4.1 Flash
                  </li>
                  <li className="flex items-center gap-2.5">
                    <Check className="size-4 shrink-0 text-ok" aria-hidden="true" />
                    No agents, no team seats · BYOK always stays unlocked
                  </li>
                </ul>
              </div>

              <a
                href="/dashboard"
                onClick={(e) => go(e, '/dashboard')}
                className="mt-8 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-accent-strong px-5 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90 cursor-pointer"
              >
                Get Starter — ₹649
                <ArrowRight className="size-4" aria-hidden="true" />
              </a>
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
          <div
            className="relative mx-auto max-w-4xl overflow-hidden rounded-3xl border border-white/10 text-center"
            style={{
              background: 'linear-gradient(160deg, #0b1020 0%, #171a3a 48%, #0b1020 100%)',
              boxShadow: 'inset 0 1px 0 rgb(255 255 255 / 0.08), 0 40px 90px -40px rgba(15,23,42,0.6)'
            }}
          >
            <div aria-hidden="true" className="pointer-events-none absolute -top-32 left-1/2 size-[28rem] -translate-x-1/2 rounded-full blur-[90px]" style={{ background: 'radial-gradient(closest-side, color-mix(in srgb, var(--accent) 55%, transparent), transparent)' }} />
            <div className="relative scroll-mt-28 px-6 py-12 sm:px-12 sm:py-14 lg:px-16 lg:py-16">
              <div className="mx-auto mb-6 grid size-12 place-items-center rounded-xl border border-white/15 bg-white/[0.06]">
                <Download className="size-5 text-white" aria-hidden="true" />
              </div>
              <h2 className="mx-auto max-w-[560px] font-display text-3xl font-bold leading-[1.1] tracking-[-0.03em] text-white sm:text-4xl">
                Download ShadRox for Windows.
              </h2>
              <p className="mx-auto mt-4 max-w-lg text-sm leading-6 text-white/75">
                Version {APP_VERSION} for Windows 10 or 11 (64-bit). Free to download. On first
                launch the app asks you to sign in with Google, then you connect your own Gemini,
                Groq, or compatible provider key.
              </p>

              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <a
                  href="/download"
                  onClick={(e) => go(e, '/download')}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-white px-7 py-3 text-sm font-bold text-[#1e1b4b] shadow-[0_2px_4px_rgba(0,0,0,0.2),0_16px_36px_-12px_rgba(0,0,0,0.55)] transition-transform duration-300 hover:-translate-y-0.5 sm:w-auto cursor-pointer"
                >
                  <Download className="size-4" aria-hidden="true" />
                  Download for Windows
                </a>
                <a
                  href="/releases"
                  onClick={(e) => go(e, '/releases')}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-1.5 rounded-full border border-white/20 bg-white/[0.04] px-7 py-3 text-sm font-semibold text-white transition-colors duration-300 hover:border-white/40 hover:bg-white/10 sm:w-auto cursor-pointer"
                >
                  All releases
                  <ArrowRight className="size-4" aria-hidden="true" />
                </a>
              </div>

              <p className="mt-5 text-xs leading-5 text-white/65">
                Windows may warn about an unsigned installer — More → Run anyway.
                The app checks for newer releases when it starts.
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