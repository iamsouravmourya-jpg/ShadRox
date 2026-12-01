import type { ReactNode } from 'react';
import {
  Archive,
  ArrowRight,
  BellRing,
  CalendarDays,
  Check,
  CheckCircle,
  Cloud,
  Cpu,
  Download,
  FileDiff,
  FileText,
  FolderOpen,
  GitCommitHorizontal,
  HardDrive,
  Info,
  KeyRound,
  Layers,
  LogIn,
  MessagesSquare,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Trash2,
  UserRound
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { APP_VERSION, INSTALLER_DOWNLOAD_URL } from '../../lib/landingContent';
import { Reveal } from './Reveal';
import type { LandingNavigate } from './HomeSections';

/* --------------------------------------------------------- Shared pieces */

export function PageHeader({
  eyebrow,
  title,
  accent,
  sub
}: {
  eyebrow: string;
  title: string;
  accent?: string;
  sub?: string;
}) {
  return (
    <header className="border-b border-line bg-base pb-10 pt-16 sm:pt-20 lg:pt-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <p className="mb-4 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">{eyebrow}</p>
        </Reveal>
        <Reveal delay={80}>
          <h1 className="max-w-[860px] font-display text-4xl font-bold leading-[1.06] tracking-[-0.04em] text-ink sm:text-5xl">
            {title}
            {accent && <> <em className="font-normal italic text-accent">{accent}</em></>}
          </h1>
        </Reveal>
        {sub && (
          <Reveal delay={160}>
            <p className="mt-5 max-w-[680px] text-pretty text-[16px] leading-7 text-ink-3">{sub}</p>
          </Reveal>
        )}
      </div>
    </header>
  );
}

export function SectionHead({
  eyebrow,
  title,
  accent,
  sub
}: {
  eyebrow: string;
  title: string;
  accent?: string;
  sub?: string;
}) {
  return (
    <div className="mx-auto mb-12 max-w-[720px] text-center">
      <Reveal><p className="mb-3 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">{eyebrow}</p></Reveal>
      <Reveal delay={80}>
        <h2 className="font-display text-3xl font-bold leading-[1.1] tracking-[-0.03em] text-ink sm:text-4xl">
          {title}
          {accent && <> <em className="font-normal italic text-accent">{accent}</em></>}
        </h2>
      </Reveal>
      {sub && (
        <Reveal delay={160}><p className="mx-auto mt-4 max-w-[600px] text-pretty text-[16px] leading-7 text-ink-3">{sub}</p></Reveal>
      )}
    </div>
  );
}

function PrimaryDownloadLink({ children = 'Download for Windows' }: { children?: ReactNode }) {
  return (
    <a
      href={INSTALLER_DOWNLOAD_URL}
      className="inline-flex items-center justify-center gap-2 rounded-full bg-[linear-gradient(110deg,var(--accent),var(--cool))] px-6 py-3 text-sm font-bold text-white shadow-[0_10px_28px_var(--glow)] transition hover:-translate-y-0.5 hover:shadow-[0_16px_36px_var(--glow)]"
    >
      <Download className="size-4" />
      {children}
    </a>
  );
}

/* --------------------------------------------------- Features page band */

const INCLUDED = [
  'Editor, a unified autonomous agent, live preview, Git and parallel terminals',
  'Free bring-your-own-key tier — ultra-lean token usage, ShadRox adds no cap',
  'Google sign-in at first launch, then your own provider key',
  '1-click checkpoints, Git Push/Pull/Sync, Ctrl+V image paste and inline SVG — included, still beta'
];

export function FeaturesCtaBand({ onNavigate }: { onNavigate: LandingNavigate }) {
  return (
    <section className="border-b border-line bg-base px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
      <div className="mx-auto max-w-[1180px]">
        <Reveal variant="scale">
          <div className="relative overflow-hidden rounded-3xl border border-line bg-base-2 px-6 py-12 sm:px-10 lg:px-14 lg:py-16">
            <div aria-hidden="true" className="pointer-events-none absolute -left-24 -top-28 size-72 rounded-full blur-3xl" style={{ background: 'radial-gradient(circle, var(--glow), transparent 70%)' }} />
            <div className="relative grid gap-10 lg:grid-cols-[1.05fr_.95fr] lg:items-center lg:gap-14">
              <div>
                <p className="mb-4 text-[11px] font-bold uppercase tracking-[0.18em] text-accent">Get ShadRox</p>
                <h2 className="max-w-[520px] font-display text-3xl font-bold leading-[1.12] tracking-[-0.03em] text-ink sm:text-4xl">
                  One download. <em className="font-normal italic text-accent">The whole workspace.</em>
                </h2>
                <p className="mt-4 max-w-[480px] text-sm leading-7 text-ink-3">
                  A native Windows app, not a browser tab. Open a project folder from your
                  computer and start editing, asking, running and committing from there.
                </p>
                <div className="mt-8">
                  <a
                    href="/download"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate('/download');
                    }}
                    className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-full bg-[linear-gradient(110deg,var(--accent),var(--cool))] px-6 py-3 text-sm font-bold text-white shadow-[0_10px_28px_var(--glow)] transition hover:-translate-y-0.5"
                  >
                    <Download className="size-4" />
                    Download for Windows
                  </a>
                </div>
                <p className="mt-5 text-xs leading-5 text-ink-4">
                  v{APP_VERSION} · Windows 10 or 11 (64-bit) · the installer is unsigned, so
                  Windows may warn — choose More → Run anyway.
                </p>
              </div>

              <div className="rounded-3xl border border-line bg-surface p-6 sm:p-8">
                <h3 className="text-[11px] font-bold uppercase tracking-[0.18em] text-ink">What you get on day one</h3>
                <ul className="mt-5 space-y-3.5">
                  {INCLUDED.map((line) => (
                    <li key={line} className="flex gap-3 text-[13px] leading-6 text-ink-2">
                      <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-base-2">
                        <Check className="size-2.5 text-accent" strokeWidth={3} />
                      </span>
                      {line}
                    </li>
                  ))}
                </ul>
                <div className="mt-6 border-t border-line pt-5">
                  <a
                    href="/releases"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate('/releases');
                    }}
                    className="group inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-semibold text-ink-3 transition hover:text-accent"
                  >
                    View release notes &amp; changelog
                    <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
                  </a>
                </div>
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ----------------------------------------------- How-it-works deep dive */

type SessionStep = { icon: LucideIcon; num: string; title: string; text: string; specs: string[] };

const SESSION_STEPS: SessionStep[] = [
  {
    icon: LogIn,
    num: '01',
    title: 'Sign in with Google',
    text: 'The first screen opens your browser to continue with Google, then returns you to the app. ShadRox stores only five things:',
    specs: ['email', 'name', 'avatar URL', 'app version', 'platform']
  },
  {
    icon: FolderOpen,
    num: '02',
    title: 'Open a local folder',
    text: 'Choose any project folder on your computer. ShadRox builds a compact repo map and loads your rule files automatically — no cloud sync, no upload.',
    specs: ['.cursorrules', 'AGENTS.md', 'SHADROX.md']
  },
  {
    icon: KeyRound,
    num: '03',
    title: 'Connect a provider',
    text: 'Add a Gemini, Groq, or OpenAI-compatible key — local runtimes work too, so Ollama and LM Studio can keep inference on your machine. Keys live in OS-backed encrypted storage.',
    specs: ['Gemini', 'Groq', 'OpenAI-compatible', 'Ollama', 'LM Studio']
  },
  {
    icon: MessagesSquare,
    num: '04',
    title: 'Ask, then review',
    text: 'Chat in plain language, @-mention exactly the context you want, or select code and press Ctrl+K. Every proposed change arrives as a diff you accept or reject.',
    specs: ['@file', '@folder', '@problems', '@git-changes', 'Ctrl+K']
  },
  {
    icon: GitCommitHorizontal,
    num: '05',
    title: 'Run, preview & commit',
    text: 'Launch a detected preview with your approval, watch console errors forward into the app, run verification in parallel terminals, and commit or Git Push / Pull / Sync with AI.',
    specs: ['live preview + console', 'parallel terminals', 'Git sync', 'AI commit message']
  }
];

const OWNERSHIP: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: HardDrive, title: 'Files on your disk', text: 'Your project is a plain folder. ShadRox reads and edits it in place — no cloud copy, no sync.' },
  { icon: KeyRound, title: 'Keys on your device', text: 'Provider keys live in OS-backed encrypted storage and are used only to call the provider you chose.' },
  { icon: FileDiff, title: 'Every edit reviewable', text: 'AI changes arrive as diffs. Nothing lands in your files until you accept it.' }
];

export function HowItWorksDeepDive() {
  return (
    <section className="border-b border-line bg-base px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
      <div className="mx-auto max-w-[1180px]">
        <div className="grid gap-12 lg:grid-cols-[.8fr_1.2fr] lg:gap-20">
          <div className="lg:sticky lg:top-28 lg:self-start">
            <Reveal><p className="mb-4 text-[11px] font-bold uppercase tracking-[0.18em] text-accent">Your first session</p></Reveal>
            <Reveal delay={80}>
              <h2 className="font-display text-3xl font-bold leading-[1.12] tracking-[-0.03em] text-ink sm:text-4xl">
                Five steps, <em className="font-normal italic text-accent">start to finish.</em>
              </h2>
            </Reveal>
            <Reveal delay={160}>
              <p className="mt-5 max-w-sm text-sm leading-7 text-ink-3">
                The flow above is the shape of it. Here is what actually happens at each
                step — what ShadRox stores, what it loads, and where you stay in the loop.
              </p>
            </Reveal>
            <Reveal delay={240}>
              <p className="mt-6 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-3 tabular-nums">
                v{APP_VERSION} · Windows 10 / 11 · 64-bit
              </p>
            </Reveal>
          </div>

          <div className="flex flex-col gap-5">
            {SESSION_STEPS.map(({ icon: Icon, num, title, text, specs }, i) => (
              <Reveal key={num} delay={i * 80}>
                <article className="rounded-3xl border border-line bg-surface p-6 sm:p-8">
                  <div className="flex items-start gap-4 sm:gap-5">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[linear-gradient(135deg,var(--accent),var(--cool))] font-mono text-xs font-bold tabular-nums text-white shadow-[0_6px_18px_var(--glow)]">
                      {num}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="mb-2 flex items-center gap-2">
                        <Icon className="size-4 shrink-0 text-accent opacity-80" strokeWidth={1.75} />
                        <h3 className="text-base font-bold text-ink">{title}</h3>
                      </div>
                      <p className="text-sm leading-6 text-ink-3">{text}</p>
                      <p className="mt-4 border-t border-line pt-3 font-mono text-[11px] leading-5 text-ink-3">{specs.join(' · ')}</p>
                    </div>
                  </div>
                </article>
              </Reveal>
            ))}

            <Reveal delay={120}>
              <div className="flex items-start gap-3 rounded-2xl border border-line bg-base-2 px-5 py-4">
                <Info className="mt-0.5 size-4 shrink-0 text-accent" strokeWidth={1.75} />
                <p className="text-xs leading-5 text-ink-3">
                  Your prompt and the context you attach are sent to the AI provider you
                  connect — that is how the model sees your code. Your files and keys are
                  not uploaded.
                </p>
              </div>
            </Reveal>
          </div>
        </div>
      </div>
    </section>
  );
}

export function OwnershipGrid() {
  return (
    <section className="border-b border-line bg-base-2 px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
      <div className="mx-auto max-w-[1180px]">
        <Reveal><p className="mb-3 text-center text-[11px] font-bold uppercase tracking-[0.18em] text-accent">Local-first</p></Reveal>
        <Reveal delay={80}>
          <h2 className="mx-auto mb-10 max-w-[640px] text-center font-display text-3xl font-bold leading-[1.12] tracking-[-0.03em] text-ink sm:text-4xl">
            What stays <em className="font-normal italic text-accent">yours.</em>
          </h2>
        </Reveal>
        <div className="grid gap-5 md:grid-cols-3">
          {OWNERSHIP.map(({ icon: Icon, title, text }, i) => (
            <Reveal key={title} delay={i * 100}>
              <div className="h-full rounded-3xl border border-line bg-surface p-6 sm:p-8">
                <span className="mb-5 grid size-11 place-items-center rounded-2xl border border-line bg-base-2 text-accent">
                  <Icon className="size-5" strokeWidth={1.75} />
                </span>
                <h3 className="mb-2 font-bold text-ink">{title}</h3>
                <p className="text-sm leading-6 text-ink-3">{text}</p>
              </div>
            </Reveal>
          ))}
        </div>
        <Reveal delay={200}>
          <p className="mx-auto mt-8 max-w-[620px] text-center text-xs leading-5 text-ink-3">
            The prompt and the context you choose go to your AI provider — files and keys do not.
          </p>
        </Reveal>
      </div>
    </section>
  );
}

/* ------------------------------------------------------- Privacy detail */

const PLACES: {
  icon: LucideIcon;
  tag: string;
  title: string;
  lead: string;
  rows: { label: string; text: string; specs?: string[] }[];
  note?: string;
}[] = [
  {
    icon: HardDrive,
    tag: 'stays local',
    title: 'On your computer',
    lead: 'Everything the app needs to open, edit, and run your project lives on this machine.',
    rows: [
      { label: 'Project files', text: 'Opened and edited locally. There is no ShadRox cloud project sync — the app works in the folder you pick.' },
      { label: 'Live preview & terminals', text: 'The preview server and parallel terminals run local scripts exclusively on your device with zero external API calls.' },
      { label: 'Provider keys & rules', text: 'Your Gemini, Groq or compatible key sits in OS-backed encrypted storage, and rule files stay inside your project folder.' }
    ]
  },
  {
    icon: Cloud,
    tag: 'per request',
    title: 'Sent to your AI provider',
    lead: 'An AI turn sends the request you made — not your whole disk.',
    rows: [
      { label: 'Your prompt', text: 'The message you write, sent to the provider configured for that request.' },
      { label: 'The context you choose', text: 'Only the project context you include with that request travels with it.' },
      { label: 'Their terms apply', text: 'AI providers process that data under their own data-handling terms.' }
    ],
    note: 'Point ShadRox at Ollama or LM Studio and the prompt stays on your PC.'
  },
  {
    icon: UserRound,
    tag: 'sign-in',
    title: 'ShadRox account',
    lead: 'Google sign-in is required to enter the web workspace and desktop app.',
    rows: [
      { label: 'Profile fields', text: 'The account record holds these five fields:', specs: ['email', 'name', 'avatar URL', 'app version', 'platform'] },
      { label: 'No password', text: 'Google handles the sign-in, so there is no ShadRox password to create.' },
      { label: 'Your provider key', text: 'Never sent to ShadRox. Requests go from your machine straight to the provider.' }
    ]
  }
];

const GUARDS: { icon: LucideIcon; title: string; text: string }[] = [
  {
    icon: ShieldCheck,
    title: 'Shell commands are risk-tiered',
    text: 'Every command is parsed with shell-quote before running. Mutating, network, and dangerous commands stop for a native approval dialog with a plain-language risk notice, and the workspace is re-checked between approval and execution.'
  },
  {
    icon: FileDiff,
    title: 'Edits arrive as diffs',
    text: 'File changes go through a patch, review and apply flow. Unsafe patches are held for review instead of written in place, and file notes report the real apply outcome.'
  },
  {
    icon: Trash2,
    title: 'Deleting a path needs proof',
    text: 'Removing a file or folder takes an explicit confirm, followed by a read that proves the path is actually gone.'
  }
];

const ASK_FIRST = ['npm test', 'pytest', 'python -m pytest', 'tsc --noEmit', 'npx tsc --noEmit', 'git diff', 'git status'];

export function PrivacyDetail() {
  return (
    <>
      <section className="border-b border-line bg-base-2 px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
        <div className="mx-auto max-w-[1180px]">
          <Reveal><p className="mb-4 text-[11px] font-bold uppercase tracking-[0.18em] text-accent">The detail</p></Reveal>
          <Reveal delay={80}>
            <h2 className="max-w-[720px] font-display text-3xl font-bold leading-[1.12] tracking-[-0.03em] text-ink sm:text-4xl">
              What is stored <em className="font-normal italic text-accent">where.</em>
            </h2>
          </Reveal>
          <Reveal delay={140}>
            <p className="mt-5 max-w-[640px] text-pretty text-sm leading-7 text-ink-3">
              Three places, three different rules. Your files and keys stay on your device, an AI
              request carries only what you put into it, and the account you sign in with holds a
              short profile record.
            </p>
          </Reveal>

          <div className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {PLACES.map(({ icon: Icon, tag, title, lead, rows, note }, i) => (
              <Reveal key={title} as="article" delay={i * 100} variant="scale" className="h-full">
                <div className="flex h-full flex-col rounded-3xl border border-line bg-surface p-6 sm:p-8">
                  <div className="mb-6 flex items-center justify-between gap-3">
                    <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-base-2">
                      <Icon className="size-5 text-accent" strokeWidth={1.75} />
                    </span>
                    <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">{tag}</span>
                  </div>
                  <h3 className="text-[19px] font-bold leading-snug tracking-[-0.02em] text-ink">{title}</h3>
                  <p className="mt-2.5 text-sm leading-6 text-ink-3">{lead}</p>
                  <ul className="mt-6 space-y-5 border-t border-line pt-6">
                    {rows.map((row) => (
                      <li key={row.label} className="flex gap-3">
                        <span aria-hidden="true" className="mt-[7px] size-1.5 shrink-0 rounded-full bg-accent" />
                        <div>
                          <b className="block text-[13px] font-bold text-ink">{row.label}</b>
                          <span className="mt-1 block text-[13px] leading-5 text-ink-3">{row.text}</span>
                          {row.specs && (
                            <span className="mt-2 block font-mono text-[11px] leading-5 text-ink-2">{row.specs.join(' · ')}</span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                  {note && (
                    <div className="mt-auto pt-6">
                      <p className="flex gap-2.5 rounded-2xl border border-line bg-base-2 p-4 text-[13px] leading-5 text-ink-2">
                        <Terminal className="mt-0.5 size-4 shrink-0 text-accent" strokeWidth={1.75} />
                        {note}
                      </p>
                    </div>
                  )}
                </div>
              </Reveal>
            ))}
          </div>

          <Reveal delay={120}>
            <p className="mt-10 max-w-[760px] border-t border-line pt-8 text-sm leading-7 text-ink-3">
              Feedback is the one thing you send on purpose. The Feedback button sends only the
              message you type — marked as a bug or a feature — plus the date, into the maker's
              private Google Sheet. Nothing else is attached, and no ShadRox server receives it.
            </p>
          </Reveal>
        </div>
      </section>

      <section className="border-b border-line bg-base px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
        <div className="mx-auto max-w-[1180px]">
          <div className="grid gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
            <Reveal>
              <div>
                <p className="mb-4 text-[11px] font-bold uppercase tracking-[0.18em] text-accent">Agent guardrails</p>
                <h2 className="max-w-sm font-display text-3xl font-bold leading-[1.12] tracking-[-0.03em] text-ink sm:text-4xl">
                  Guarded by <em className="font-normal italic text-accent">default.</em>
                </h2>
                <p className="mt-5 max-w-sm text-sm leading-7 text-ink-3">
                  The agent works inside your opened folder and asks before it acts. Inspection
                  tools are read-only, commands are approval-gated, and edits stay reviewable — so
                  an AI turn cannot quietly rewrite your project.
                </p>
                <p className="mt-4 max-w-sm text-xs leading-5 text-ink-4">
                  Agent and autonomous workflows are beta. Inspect the results and keep backups of
                  important work.
                </p>
              </div>
            </Reveal>

            <div className="grid gap-4">
              {GUARDS.map(({ icon: Icon, title, text }, i) => (
                <Reveal key={title} delay={i * 90}>
                  <div className="flex gap-4 rounded-2xl border border-line bg-surface p-5 transition-all duration-300 hover:translate-x-1.5 hover:border-accent-line hover:shadow-[4px_0_20px_var(--glow)] sm:p-6">
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-base-2">
                      <Icon className="size-4 text-accent" strokeWidth={1.75} />
                    </span>
                    <div>
                      <h3 className="mb-1.5 text-sm font-bold text-ink">{title}</h3>
                      <p className="text-[13px] leading-6 text-ink-3">{text}</p>
                    </div>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>

          <Reveal delay={120} variant="scale">
            <div className="mt-10 rounded-3xl border border-line bg-base-2 p-6 sm:p-8">
              <div className="flex items-center gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-surface">
                  <Terminal className="size-4 text-accent" strokeWidth={1.75} />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-ink">Risk-tiered shell guard</h3>
                  <p className="mt-0.5 text-xs leading-5 text-ink-3">Read-only checks &amp; tests stay confined; mutating, network, and dangerous commands ask first.</p>
                </div>
              </div>
              <p className="mt-5 border-t border-line pt-4 font-mono text-[11px] leading-6 text-ink-2">{ASK_FIRST.join(' · ')}</p>
            </div>
          </Reveal>
        </div>
      </section>
    </>
  );
}

/* --------------------------------------------------------- Beta terms */

const TERMS: { icon: LucideIcon; title: string; content: string[] }[] = [
  {
    icon: UserRound,
    title: 'Beta Program',
    content: [
      'ShadRox is currently an experimental beta for Windows 10 and 11 (64-bit), provided free of charge for testing and feedback. By downloading and using the beta, you agree to these terms.',
      'The beta is provided "as-is" and "as-available," without any promise of availability, correctness, security, or fitness for a particular purpose. We may change, suspend, or discontinue the beta at any time without notice.',
      'Beta features may contain bugs, incomplete functionality, or break without warning. Use it only with backups or source control and review all generated edits and commands before relying on them.'
    ]
  },
  {
    icon: CheckCircle,
    title: 'Acceptable Use',
    content: [
      'You may use ShadRox for lawful purposes only. Do not use the beta for safety-critical or regulated work, or to develop, distribute, or deploy malware, illegal content, or anything that violates applicable laws.',
      'Do not attempt to reverse-engineer, decompile, or modify the software except as permitted by law.',
      'Do not use the service to infringe on intellectual property rights, privacy rights, or other legal rights.',
      'You are responsible for your files, API keys, provider accounts, and any commands you approve. Keep keys secure and do not share them.'
    ]
  },
  {
    icon: Terminal,
    title: 'AI Provider Integration & BYOK Billing',
    content: [
      'ShadRox is free on the BYOK tier and runs on bring-your-own-key: your own provider key carries every request and your provider bills you directly. The optional Starter plan is a fixed ₹649 one-time token pool that never renews.',
      'ShadRox connects directly to the AI providers you configure (Gemini, Groq, OpenAI-compatible endpoints, or local models). Your prompts and project context sent to AI providers are processed under each provider\'s respective terms and privacy policies.',
      'ShadRox does not store your project files, prompts, or BYOK keys on ShadRox servers. Report defects or data-deletion requests through the beta support channels.',
      'AI-generated code and terminal commands may contain errors. Always review and test generated output before relying on it in production.'
    ]
  },
  {
    icon: FileText,
    title: 'Your Data and Projects',
    content: [
      'ShadRox is local-first. Your project files, API keys, and configuration stay on your computer and are not uploaded to ShadRox servers.',
      'We do not access, store, or transmit your project files or API keys.',
      'You retain all rights to your project code and files. ShadRox does not claim ownership of your work.',
      'You are responsible for backing up your projects. We are not liable for data loss.'
    ]
  },
  {
    icon: ShieldCheck,
    title: 'Security and Agent Guardrails',
    content: [
      'ShadRox includes agent guardrails: shell commands require approval, file edits go through review, and destructive operations require confirmation.',
      'These guardrails are designed to help you work safely but are not a substitute for your own judgment. Review all agent actions before approving them.',
      'You are responsible for the security of your local environment and the projects you work on.'
    ]
  },
  {
    icon: FileText,
    title: 'Intellectual Property',
    content: [
      'ShadRox, its source code, architecture, branding, and features are proprietary intellectual property owned exclusively by ShadRox and its founder, Sourav Maurya (Copyright © 2026, All Rights Reserved).',
      'You may not copy, modify, distribute, sell, reverse-engineer, or lease any part of the software without written permission from ShadRox / Sourav Maurya.',
      'Third-party libraries and dependencies remain subject to their own respective licenses.'
    ]
  },
  {
    icon: ShieldCheck,
    title: 'Limitations of Liability',
    content: [
      'To the maximum extent permitted by law, we are not liable for any indirect, incidental, special, consequential, or punitive damages, including loss of data, profits, or business.',
      'Our total liability for any claims arising from your use of the beta shall not exceed the amount you paid for the beta (which is currently ₹0 on the Free BYOK tier).',
      'We do not warrant that the beta will be uninterrupted, error-free, or free of harmful components.',
      'You use the beta at your own risk.'
    ]
  },
  {
    icon: FileText,
    title: 'Changes to Terms',
    content: [
      'We may update these terms at any time. We will notify you of material changes by posting the updated terms on this page or within the app.',
      'Your continued use of the beta after changes constitutes acceptance of the new terms.',
      'If you do not agree to the updated terms, you must stop using the beta.'
    ]
  },
  {
    icon: UserRound,
    title: 'Termination',
    content: [
      'You may stop using the beta at any time. We may suspend or terminate your access if you violate these terms.',
      'Upon termination, you must cease all use of the beta and delete any copies you have made.',
      'Sections that by their nature should survive termination (such as intellectual property and limitations of liability) will survive.'
    ]
  }
];

export function BetaTermsSections({ onNavigate }: { onNavigate: LandingNavigate }) {
  return (
    <>
      <section className="border-b border-line bg-base px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
        <div className="mx-auto max-w-[1180px]">
          <Reveal><p className="mb-4 text-[11px] font-bold uppercase tracking-[0.18em] text-accent">Effective date</p></Reveal>
          <Reveal delay={80}><p className="text-sm leading-6 text-ink-3">Last updated: November 2026</p></Reveal>

          <div className="mt-12 space-y-12">
            {TERMS.map(({ icon: Icon, title, content }, i) => (
              <Reveal key={title} delay={i * 80}>
                <div className="flex gap-4">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-base-2">
                    <Icon className="size-5 text-accent" strokeWidth={1.75} />
                  </span>
                  <div className="flex-1">
                    <h2 className="mb-4 text-xl font-bold tracking-[-0.02em] text-ink">{title}</h2>
                    <div className="space-y-3">
                      {content.map((paragraph, j) => (
                        <p key={j} className="text-sm leading-7 text-ink-3">{paragraph}</p>
                      ))}
                    </div>
                  </div>
                </div>
              </Reveal>
            ))}
          </div>

          <Reveal delay={120}>
            <div className="mt-16 border-t border-line pt-8">
              <p className="text-sm leading-6 text-ink-3">
                See our{' '}
                <a
                  href="/privacy"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate('/privacy');
                  }}
                  className="cursor-pointer text-accent underline"
                >
                  Privacy Policy
                </a>{' '}
                for details on how we handle your data.
              </p>
            </div>
          </Reveal>
        </div>
      </section>

      <PageCtaBand
        eyebrow="Ready to start?"
        title="Download the"
        accent="beta."
        sub={`Version ${APP_VERSION} for Windows 10 or 11 (64-bit). Free to download.`}
        onNavigate={onNavigate}
        secondary={{ label: 'Read Privacy Policy', href: '/privacy' }}
      />
    </>
  );
}

/* ------------------------------------------------------ Shared CTA band */

export function PageCtaBand({
  eyebrow,
  title,
  accent,
  sub,
  onNavigate,
  secondary
}: {
  eyebrow: string;
  title: string;
  accent?: string;
  sub?: string;
  onNavigate: LandingNavigate;
  secondary?: { label: string; href: string };
}) {
  return (
    <section className="border-b border-line bg-base-2 px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
      <div className="mx-auto max-w-[1180px]">
        <Reveal variant="scale">
          <div className="relative overflow-hidden rounded-3xl border border-line bg-surface p-8 sm:p-12">
            <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-28 size-72 rounded-full blur-3xl" style={{ background: 'var(--glow)' }} />
            <div className="relative flex flex-col gap-9 lg:flex-row lg:items-center lg:justify-between">
              <div className="max-w-xl">
                <p className="mb-4 text-[11px] font-bold uppercase tracking-[0.18em] text-accent">{eyebrow}</p>
                <h2 className="font-display text-3xl font-bold leading-[1.14] tracking-[-0.03em] text-ink">
                  {title}
                  {accent && <> <em className="font-normal italic text-accent">{accent}</em></>}
                </h2>
                {sub && <p className="mt-4 text-sm leading-7 text-ink-3">{sub}</p>}
              </div>

              <div className="flex shrink-0 flex-col gap-3 sm:flex-row sm:items-center">
                <a
                  href="/download"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate('/download');
                  }}
                  className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-full bg-[linear-gradient(110deg,var(--accent),var(--cool))] px-6 py-3 text-sm font-bold text-white shadow-[0_10px_28px_var(--glow)] transition hover:-translate-y-0.5"
                >
                  <Download className="size-4" />
                  Download for Windows
                </a>
                {secondary && (
                  <a
                    href={secondary.href}
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate(secondary.href);
                    }}
                    className="group inline-flex cursor-pointer items-center justify-center gap-2 rounded-full border border-line bg-base-2 px-6 py-3 text-sm font-semibold text-ink transition hover:border-accent-line hover:text-accent"
                  >
                    {secondary.label}
                    <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
                  </a>
                )}
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------- Releases */

const RELEASE_HIGHLIGHTS: { icon: LucideIcon; title: string; text: string }[] = [
  {
    icon: ShieldCheck,
    title: 'Enterprise security hardening',
    text: 'Hosted AI endpoint requests resolve DNS A/AAAA records upfront to block DNS-rebinding SSRF attacks, blob: popups run strictly sandboxed, and desktop builds exclude local .env files automatically.'
  },
  {
    icon: Cpu,
    title: 'Windows NTFS & process safety',
    text: 'Checkpoint rewinds reliably detect and refuse Windows NTFS hardlinks before restoring files, and stopped background jobs verify process-tree termination with taskkill/SIGKILL fallbacks.'
  },
  {
    icon: Layers,
    title: 'Modular architecture & agent polish',
    text: 'Domain-split Electron IPC and React workspace hooks cut monolith size cleanly while tightening autonomous milestone change verification, single-file milestone coalescing, and compact patch feedback.'
  }
];

const UPDATE_FLOW: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: RefreshCw, title: 'Checks on start', text: 'About 15 seconds after launch, and every 6 hours after that, ShadRox looks for a newer release.' },
  { icon: BellRing, title: 'A badge, nothing more', text: 'When an update exists you get a badge and the release notes. Nothing is downloaded or installed behind your back.' },
  { icon: Download, title: 'Install when you are ready', text: 'Download the installer from the release page and run it. Your settings and projects stay put.' }
];

export function ReleasesContent({ onNavigate }: { onNavigate: LandingNavigate }) {
  return (
    <>
      <section className="border-b border-line bg-base px-4 pb-16 pt-10 sm:px-6 lg:px-8 lg:pb-24">
        <div className="mx-auto max-w-[1180px]">
          <Reveal variant="scale">
            <article className="relative overflow-hidden rounded-3xl border border-line bg-surface p-6 sm:p-10">
              <div aria-hidden="true" className="pointer-events-none absolute -top-28 left-1/2 size-72 -translate-x-1/2 rounded-full blur-3xl" style={{ background: 'color-mix(in srgb, var(--accent) 16%, transparent)' }} />
              <div className="relative">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4 font-mono text-xs tabular-nums">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-bold text-accent">v{APP_VERSION}</span>
                    <span className="text-ink-4">/</span>
                    <span className="uppercase tracking-[0.16em] text-ink-2">Latest release</span>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-ink-3">
                    <CalendarDays className="size-3.5" />
                    November 2026
                  </span>
                </div>

                <h2 className="mt-6 max-w-[700px] font-display text-3xl font-bold leading-[1.1] tracking-[-0.03em] text-ink sm:text-4xl">
                  One autonomous agent, <em className="font-normal italic text-accent">ultra-lean and in control.</em>
                </h2>
                <p className="mt-4 max-w-[680px] text-sm leading-7 text-ink-3">
                  v{APP_VERSION} unifies the agent into a single auto-routed loop — conversational,
                  advisory, or execution — that keeps greetings tiny and only spends tokens when a
                  turn needs tools. Adds AI Studio-style 1-click checkpoints (↺ Restore), Git
                  Push / Pull / Sync with inline diffs, parallel terminals, Ctrl+V image paste, and
                  inline &lt;svg&gt; generation — still free, still BYOK, with zero billing.
                </p>

                <div className="mt-8 grid gap-[18px] md:grid-cols-3">
                  {RELEASE_HIGHLIGHTS.map(({ icon: Icon, title, text }) => (
                    <div key={title} className="h-full rounded-[22px] border border-line bg-base-2 p-5 sm:p-6">
                      <span className="mb-4 grid size-[42px] place-items-center rounded-[13px] bg-surface">
                        <Icon className="size-5 text-accent" strokeWidth={1.75} />
                      </span>
                      <h3 className="mb-2 text-[15px] font-bold leading-snug text-ink">{title}</h3>
                      <p className="text-[13px] leading-6 text-ink-3">{text}</p>
                    </div>
                  ))}
                </div>

                <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
                  <a
                    href={INSTALLER_DOWNLOAD_URL}
                    className="inline-flex items-center justify-center gap-2.5 rounded-full bg-[linear-gradient(110deg,var(--accent),var(--cool))] px-7 py-3.5 text-sm font-bold text-white shadow-[0_12px_36px_var(--glow)] transition hover:-translate-y-0.5"
                  >
                    <Download className="size-4" />
                    Download v{APP_VERSION}
                  </a>
                  <a
                    href="/download"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate('/download');
                    }}
                    className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full border border-line bg-surface px-7 py-3.5 text-sm font-semibold text-ink transition hover:border-accent-line hover:text-accent"
                  >
                    Verify SHA-512 checksum
                    <ArrowRight className="size-4 transition-transform hover:translate-x-0.5" />
                  </a>
                </div>
                <p className="mt-4 text-xs leading-5 text-ink-3">
                  Unsigned build — Windows SmartScreen may warn you; choose{' '}
                  <span className="font-semibold text-ink-2">More → Run anyway</span>.
                </p>
              </div>
            </article>
          </Reveal>
        </div>
      </section>

      <section className="border-b border-line bg-base-2 px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
        <div className="mx-auto max-w-[1180px]">
          <SectionHead eyebrow="Updates" title="How updates" accent="reach you." sub="A simple, predictable flow — ShadRox never downloads or installs anything without you." />
          <div className="grid gap-[18px] md:grid-cols-3">
            {UPDATE_FLOW.map(({ icon: Icon, title, text }, i) => (
              <Reveal key={title} delay={i * 100}>
                <article className="h-full rounded-3xl border border-line bg-surface p-6 sm:p-7">
                  <span className="mb-5 grid size-[46px] place-items-center rounded-[14px] bg-base-2">
                    <Icon className="size-[22px] text-accent" strokeWidth={1.75} />
                  </span>
                  <h3 className="mb-2 text-[17px] font-bold leading-snug text-ink">{title}</h3>
                  <p className="text-sm leading-6 text-ink-3">{text}</p>
                </article>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="border-b border-line bg-base px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
        <div className="mx-auto max-w-[1180px]">
          <SectionHead eyebrow="Archive" title="Where older" accent="versions went." />
          <Reveal variant="scale">
            <div className="mx-auto max-w-[860px] rounded-3xl border border-line bg-surface p-6 sm:p-8">
              <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
                <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-base-2">
                  <Archive className="size-5 text-accent" strokeWidth={1.75} />
                </span>
                <div>
                  <h3 className="text-lg font-bold tracking-[-0.02em] text-ink">Only the latest installer is kept.</h3>
                  <p className="mt-2 text-sm leading-7 text-ink-3">
                    ShadRox keeps only the current official installer available. When a new build
                    ships, older installers are rotated out — so this page documents the current
                    version directly without external mirrors.
                  </p>
                  <a
                    href="/download"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate('/download');
                    }}
                    className="group mt-5 inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-line bg-base-2 px-5 py-2.5 text-sm font-semibold text-ink transition hover:border-accent-line hover:text-accent"
                  >
                    Go to download &amp; install guide
                    <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
                  </a>
                </div>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      <PageCtaBand
        eyebrow="Get the current build"
        title="Get the"
        accent="current build."
        sub={`v${APP_VERSION} for Windows 10 / 11 (64-bit). Free during beta — unsigned, so SmartScreen will ask you to confirm.`}
        onNavigate={onNavigate}
        secondary={{ label: 'Install guide', href: '/download' }}
      />
    </>
  );
}