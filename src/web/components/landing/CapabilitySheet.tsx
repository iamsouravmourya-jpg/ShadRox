import type { MouseEvent } from 'react';
import {
  AtSign,
  BookOpen,
  Bot,
  FileCode2,
  GitBranch,
  GitPullRequest,
  History,
  Info,
  ListChecks,
  Plug,
  RefreshCw,
  Rocket,
  SearchCode,
  ShieldCheck,
  SquareTerminal,
  Terminal,
  TriangleAlert,
  Command,
  Replace,
  Eye,
  Image as ImageIcon
} from 'lucide-react';
import { Reveal } from './Reveal';

type Capability = {
  icon: typeof FileCode2;
  title: string;
  text: string;
  specs: string[];
  beta?: boolean;
  note?: string;
};

type Group = {
  id: string;
  index: string;
  label: string;
  icon: typeof FileCode2;
  headline: string;
  tagline: string;
  note?: string;
  items: Capability[];
};

const GROUPS: Group[] = [
  {
    id: 'edit',
    index: '01',
    label: 'Edit',
    icon: FileCode2,
    headline: 'Write and navigate.',
    tagline: 'The editor stays at the centre of the window. Everything else arranges itself around the file you are in.',
    items: [
      {
        icon: FileCode2,
        title: 'Editor & Markdown',
        text: 'CodeMirror 6 with split editor groups, plus pinned and reorderable tabs so the files you live in stay where you put them.',
        specs: ['CodeMirror 6', 'split groups', 'pinned tabs']
      },
      {
        icon: SearchCode,
        title: 'Code navigation',
        text: 'TypeScript diagnostics, go-to-definition and find references — follow a symbol through the project instead of guessing where it lives.',
        specs: ['diagnostics', 'definition', 'references']
      },
      {
        icon: Command,
        title: 'Command palette · Ctrl+K',
        text: 'Fuzzy-find files and commands from one palette. Select any code and press Ctrl+K to ask for an inline AI edit on just that selection.',
        specs: ['Ctrl+K', 'fuzzy find', 'inline AI selection']
      },
      {
        icon: Replace,
        title: 'Search & replace',
        text: 'Search across files on disk and open buffers, review the result list first, then replace the occurrences you actually meant.',
        specs: ['files + buffers', 'review first']
      }
    ]
  },
  {
    id: 'ai',
    index: '02',
    label: 'AI',
    icon: Bot,
    headline: 'Context you choose.',
    tagline: 'Bring your own provider key and attach exactly what a request needs — a file, a folder, the current problems, or your uncommitted work.',
    note: 'Your prompt and the project context included with that request are sent to the AI provider you selected.',
    items: [
      {
        icon: AtSign,
        title: '@-mention context',
        text: 'Type @ to pull real project context into the request: a single file, a whole folder, the diagnostics panel, or your Git changes.',
        specs: ['@api/auth.ts', '@folder', '@problems', '@git-changes']
      },
      {
        icon: ListChecks,
        title: 'Unified autonomous agent',
        text: 'One agent classifies every turn and auto-routes it — conversational, advisory, or execution — with no mode switcher. Greetings stay tiny and cheap; build requests unlock the full toolkit.',
        specs: ['auto-routed', 'conversational · advisory · execution', 'ultra-lean BYOK'],
        beta: true
      },
      {
        icon: ImageIcon,
        title: 'Image paste & inline SVG',
        text: 'Paste a screenshot with Ctrl+V to attach it to a message, and the agent authors crisp inline <svg> logos, icons, and brand marks instead of broken image URLs.',
        specs: ['Ctrl+V paste', 'inline <svg>']
      },
      {
        icon: Plug,
        title: 'MCP servers',
        text: 'Connect Model Context Protocol servers to give the assistant external tools. Every tool call waits for your approval before it runs.',
        specs: ['Model Context Protocol', 'approval-gated']
      },
      {
        icon: BookOpen,
        title: 'Rules & skills',
        text: 'Teach the assistant your conventions once. Rule files load from the project, and reusable skills carry a workflow between sessions.',
        specs: ['SHADROX.md', 'AGENTS.md', '.cursorrules']
      }
    ]
  },
  {
    id: 'run',
    index: '03',
    label: 'Run',
    icon: SquareTerminal,
    headline: 'Run, preview, and rewind.',
    tagline: 'A real shell with parallel terminals, live preview with console error forwarding, OS-encrypted secret protection, real Git, and a way back when an experiment goes sideways.',
    items: [
      {
        icon: Terminal,
        title: 'Parallel terminals',
        text: 'Run two interactive shells side by side in resizable splits rooted in your workspace. PowerShell and bash report live cwd and exit codes back to the panel.',
        specs: ['2 parallel sessions', 'PowerShell', 'bash', 'exit codes']
      },
      {
        icon: Eye,
        title: 'Live preview + console',
        text: 'Preview static sites and detected Node, Python, Go, PHP, Java, and .NET projects with runtime error capture and console error forwarding — click any error to jump to source.',
        specs: ['live preview', 'console forwarding', 'click-to-source']
      },
      {
        icon: ShieldCheck,
        title: 'Secret & env scrubbing',
        text: 'Credential-shaped environment variables are stripped from terminals and logs, .env files are masked during reads, and provider keys stay OS-encrypted.',
        specs: ['OS-encrypted keys', '.env masking', 'log redaction']
      },
      {
        icon: GitBranch,
        title: 'Source control & Proof Ledger',
        text: 'Stage diffs, switch branches, write AI commit messages, and audit every edit with tamper-evident Ed25519 + SHA-256 receipts under .shadrox/proof-ledgers/.',
        specs: ['stage diffs', 'branches', 'signed proof ledger'],
        note: 'Installed packages, running terminals, and remote effects require manual cleanup.'
      }
    ]
  },
  {
    id: 'ship',
    index: '04',
    label: 'Ship',
    icon: Rocket,
    headline: 'Get it out the door.',
    tagline: 'Push, pull, and sync the work, track desktop releases, and roll back with one click — without switching to another app.',
    items: [
      {
        icon: GitPullRequest,
        title: 'GitHub Push / Pull / Sync',
        text: 'Validate a GitHub token inside the app, review inline diffs, then push, pull, or sync your commits straight from the workspace — no separate Git client needed.',
        specs: ['validate token', 'push · pull · sync', 'inline diff']
      },
      {
        icon: RefreshCw,
        title: 'Update checks',
        text: 'ShadRox checks the official ShadRox release feed on start and every 6 hours, showing a badge when a new installer is ready — nothing downloads without you.',
        specs: ['checks on start', 'badge only', 'manual install']
      },
      {
        icon: History,
        title: 'Verification Gates 0–6',
        text: 'Every code-editing turn must clear compiler, test, bundle, and preview checks before claiming completion — blocking false finished claims automatically.',
        specs: ['Gates 0–6', 'honest finish clamp']
      },
      {
        icon: History,
        title: 'Auto-Save OFF staging & atomic edits',
        text: 'Hold AI diffs in the Pending Changes Bar above the composer to Accept All or Reject per file, backed by NTFS-safe atomic writes.',
        specs: ['Accept All / Reject', 'atomic writes']
      }
    ]
  }
];

function trackGlow(e: MouseEvent<HTMLElement>) {
  const rect = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--x', `${e.clientX - rect.left}px`);
  e.currentTarget.style.setProperty('--y', `${e.clientY - rect.top}px`);
}

export function CapabilitySheet() {
  return (
    <section id="capability-sheet" className="scroll-mt-28 border-b border-line bg-base-2 px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
      <div className="mx-auto max-w-[1180px]">
        <Reveal>
          <p className="mb-3 text-center font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">Capability sheet</p>
        </Reveal>
        <Reveal delay={80}>
          <h2 className="mx-auto mb-4 max-w-[760px] text-center font-display text-3xl font-bold leading-[1.1] tracking-[-0.03em] text-ink sm:text-4xl">
            The specifics, <em className="font-normal italic text-accent">grouped by the job.</em>
          </h2>
        </Reveal>
        <Reveal delay={150}>
          <p className="mx-auto max-w-[620px] text-center text-[16px] leading-7 text-ink-3">
            Four groups — edit, AI, run and ship — with the details that actually
            decide whether a workspace fits the way you work.
          </p>
        </Reveal>
        <Reveal delay={220}>
          <p className="mx-auto mt-5 text-center font-mono text-[11px] text-ink-3">
            <span className="font-bold uppercase tracking-[0.14em] text-warn">Beta</span>{' '}
            marks evolving workflows — always review diffs before accepting.
          </p>
        </Reveal>

        <div className="mt-14 space-y-14 lg:mt-16 lg:space-y-16">
          {GROUPS.map((group, gi) => {
            const GroupIcon = group.icon;
            return (
              <div key={group.id} id={group.id} className="scroll-mt-28">
                <Reveal delay={40}>
                  <div className="mb-6 flex flex-col gap-5 border-b border-line pb-6 lg:flex-row lg:items-end lg:justify-between lg:gap-10">
                    <div className="flex items-center gap-4">
                      <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-[linear-gradient(135deg,var(--accent),var(--cool))] text-white shadow-[0_10px_26px_var(--glow)]">
                        <GroupIcon className="size-[22px]" strokeWidth={1.75} />
                      </span>
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-accent">
                          <span className="font-mono tabular-nums">{group.index}</span> · {group.label}
                        </p>
                        <h3 className="mt-1.5 text-2xl font-bold leading-tight tracking-[-0.03em] text-ink sm:text-[28px]">{group.headline}</h3>
                      </div>
                    </div>
                    <p className="max-w-[420px] text-sm leading-6 text-ink-3 lg:text-right">{group.tagline}</p>
                  </div>
                </Reveal>

                {group.note && (
                  <Reveal delay={80}>
                    <p className="mb-5 flex items-start gap-2.5 rounded-2xl border border-line bg-surface px-4 py-3 text-[12px] leading-5 text-ink-3">
                      <Info className="mt-0.5 size-3.5 shrink-0 text-accent" strokeWidth={2} />
                      {group.note}
                    </p>
                  </Reveal>
                )}

                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
                  {group.items.map((item, i) => {
                    const Icon = item.icon;
                    return (
                      <Reveal key={item.title} as="article" delay={(i % 4) * 80 + gi * 20}>
                        <div
                          onMouseMove={trackGlow}
                          className="group relative flex h-full flex-col overflow-hidden rounded-3xl border border-line bg-surface p-6"
                        >
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
                            style={{ background: 'radial-gradient(340px circle at var(--x,50%) var(--y,50%), var(--glow), transparent 62%)' }}
                          />
                          <div className="relative flex h-full flex-col">
                            <div className="mb-4 flex items-center justify-between gap-3">
                              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-base-2 motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:-rotate-6 motion-safe:group-hover:scale-110">
                                <Icon className="size-[19px] text-accent" strokeWidth={1.75} />
                              </span>
                              {item.beta && (
                                <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-warn">Beta</span>
                              )}
                            </div>
                            <h4 className="text-[15px] font-bold leading-snug text-ink">{item.title}</h4>
                            <p className="mt-2 text-[13px] leading-6 text-ink-3">{item.text}</p>
                            {item.note && (
                              <p className="mt-3 flex items-start gap-2 rounded-xl border border-warn/25 bg-warn/[.07] px-3 py-2 text-[11px] leading-5 text-warn">
                                <TriangleAlert className="mt-0.5 size-3 shrink-0" strokeWidth={2} />
                                {item.note}
                              </p>
                            )}
                            <p className="mt-auto border-t border-line pt-3.5 font-mono text-[11px] leading-5 text-ink-3">
                              {item.specs.join(' · ')}
                            </p>
                          </div>
                        </div>
                      </Reveal>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}