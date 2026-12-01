import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bug,
  ChevronRight,
  Circle,
  FileCode2,
  Folder,
  FolderOpen,
  GitBranch,
  Image as ImageIcon,
  KeyRound,
  Moon,
  Play,
  Search,
  Settings,
  Sun,
  Terminal,
  X
} from 'lucide-react';
import { ShadRoxLogo } from '../../components/Logo';
import { cycleThemeMode, getResolvedTheme, subscribeTheme, type ResolvedTheme } from '../../lib/theme';

interface WebIdeDemoProps {
  onBack: () => void;
}

const DUMMY_FILES: Array<{ name: string; indent: number; kind: 'folder' | 'file'; active?: boolean }> = [
  { name: 'src', indent: 0, kind: 'folder' },
  { name: 'App.tsx', indent: 1, kind: 'file' },
  { name: 'components', indent: 1, kind: 'folder' },
  { name: 'ChatPanel.tsx', indent: 2, kind: 'file' },
  { name: 'CodeEditor.tsx', indent: 2, kind: 'file', active: true },
  { name: 'PreviewPane.tsx', indent: 2, kind: 'file' },
  { name: 'hooks', indent: 1, kind: 'folder' },
  { name: 'useWorkspace.ts', indent: 2, kind: 'file' },
  { name: 'lib', indent: 1, kind: 'folder' },
  { name: 'agent', indent: 2, kind: 'folder' },
  { name: 'index.css', indent: 1, kind: 'file' },
  { name: 'package.json', indent: 0, kind: 'file' },
  { name: 'README.md', indent: 0, kind: 'file' }
];

const DUMMY_CODE: Array<Array<{ text: string; tone?: 'kw' | 'str' | 'fn' | 'type' | 'com' | 'num' }>> = [
  [{ text: '// ShadRox — local-first AI coding workspace', tone: 'com' }],
  [{ text: 'import', tone: 'kw' }, { text: ' { useState } ' }, { text: 'from', tone: 'kw' }, { text: " 'react'", tone: 'str' }],
  [{ text: 'import', tone: 'kw' }, { text: ' { ChatPanel } ' }, { text: 'from', tone: 'kw' }, { text: " './components/ChatPanel'", tone: 'str' }],
  [],
  [{ text: 'export', tone: 'kw' }, { text: ' ' }, { text: 'function', tone: 'kw' }, { text: ' ' }, { text: 'CodeEditor', tone: 'fn' }, { text: '({' }],
  [{ text: '  value', tone: 'type' }, { text: ', ' }, { text: 'onChange', tone: 'type' }, { text: ' }: ' }, { text: 'CodeEditorProps', tone: 'type' }, { text: ') {' }],
  [{ text: '  ' }, { text: 'const', tone: 'kw' }, { text: ' [dirty, setDirty] = ' }, { text: 'useState', tone: 'fn' }, { text: '(' }, { text: 'false', tone: 'num' }, { text: ');' }],
  [],
  [{ text: '  ' }, { text: 'return', tone: 'kw' }, { text: ' (' }],
  [{ text: '    <' }, { text: 'div', tone: 'type' }, { text: ' className=' }, { text: '"editor"', tone: 'str' }, { text: '>' }],
  [{ text: '      <' }, { text: 'ChatPanel', tone: 'fn' }, { text: ' value={value} onChange={onChange} />' }],
  [{ text: '    </' }, { text: 'div', tone: 'type' }, { text: '>' }],
  [{ text: '  );' }],
  [{ text: '}' }]
];

function toneClass(tone?: 'kw' | 'str' | 'fn' | 'type' | 'com' | 'num'): string {
  switch (tone) {
    case 'kw':
      return 'text-accent';
    case 'str':
      return 'text-emerald-500';
    case 'fn':
      return 'text-cool';
    case 'type':
      return 'text-[color:var(--syn-type)]';
    case 'com':
      return 'text-ink-4 italic';
    case 'num':
      return 'text-warn';
    default:
      return 'text-ink-2';
  }
}

/**
 * Static, view-only mock of the ShadRox desktop workspace. Rendered in the
 * browser at /ide so visitors can see what the app looks like without any of
 * the real (desktop-only) functionality. The only live control is "Back to
 * website".
 */
export function WebIdeDemo({ onBack }: WebIdeDemoProps) {
  const [theme, setTheme] = useState<ResolvedTheme>(() => getResolvedTheme());

  useEffect(() => subscribeTheme(() => setTheme(getResolvedTheme())), []);

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-base text-ink">
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface/95 px-3 shadow-[0_1px_0_var(--line)] backdrop-blur-xl">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-6 shrink-0 place-items-center rounded-lg border border-accent-line bg-accent-soft shadow-[0_0_16px_var(--glow)]">
            <ShadRoxLogo className="h-3.5 w-3.5 text-accent" />
          </span>
          <span className="truncate text-xs font-semibold tracking-[-0.02em] text-ink">ShadRox</span>
          <span className="hidden font-mono text-[10px] tabular-nums text-ink-4 sm:inline">v0.1.4</span>
          <span className="rounded-md border border-line bg-surface-2 px-1.5 py-px font-mono text-[9.5px] uppercase tracking-wide text-ink-4">
            Demo · view only
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => cycleThemeMode()}
            aria-label="Toggle theme"
            className="apple-btn-icon rounded-lg border border-transparent p-1.5 text-ink-3 hover:border-line hover:bg-surface-2 hover:text-ink cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent-strong px-3 py-1.5 text-[11px] font-semibold text-white transition-opacity hover:opacity-90 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to website
          </button>
        </div>
      </header>

      <div
        className="flex min-h-0 flex-1 flex-col md:grid"
        style={{ gridTemplateColumns: '48px minmax(0, 1fr) clamp(320px, 26vw, 376px)' }}
      >
        {/* Activity rail */}
        <div className="hidden w-12 shrink-0 flex-col items-center gap-1 border-r border-line bg-surface/60 py-2 md:flex">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-accent-soft text-accent">
            <FileCode2 className="h-4 w-4" />
          </span>
          <span className="grid h-9 w-9 place-items-center rounded-lg text-ink-3">
            <Search className="h-4 w-4" />
          </span>
          <span className="grid h-9 w-9 place-items-center rounded-lg text-ink-3">
            <GitBranch className="h-4 w-4" />
          </span>
          <span className="grid h-9 w-9 place-items-center rounded-lg text-ink-3">
            <Play className="h-4 w-4" />
          </span>
          <span className="mt-auto grid h-9 w-9 place-items-center rounded-lg text-ink-3">
            <Settings className="h-4 w-4" />
          </span>
        </div>

        {/* Editor + file tree */}
        <div className="order-last flex min-h-0 flex-1 flex-col border-t border-line md:order-none md:min-w-0 md:border-l md:border-t-0">
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-line bg-surface/70 px-3">
            <div className="flex items-center gap-2 text-[11px] text-ink-2">
              <FileCode2 className="h-3.5 w-3.5 text-accent" />
              <span className="font-medium text-ink">CodeEditor.tsx</span>
              <Circle className="h-2 w-2 fill-warn text-warn" />
            </div>
            <div className="flex items-center gap-2 text-ink-4">
              <Terminal className="h-3.5 w-3.5" />
              <Bug className="h-3.5 w-3.5" />
            </div>
          </div>

          <div className="flex min-h-0 flex-1">
            <div className="hidden w-52 shrink-0 flex-col gap-0.5 overflow-hidden border-r border-line bg-base-2/60 py-2 sm:flex">
              <div className="mb-1 flex items-center gap-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-ink-4">
                <ChevronRight className="h-3 w-3" />
                Explorer
              </div>
              {DUMMY_FILES.map((entry) => (
                <div
                  key={`${entry.name}-${entry.indent}`}
                  className={`flex items-center gap-1.5 py-1 pr-2 text-[11px] ${
                    entry.active ? 'bg-accent-soft text-accent' : 'text-ink-3'
                  }`}
                  style={{ paddingLeft: 8 + entry.indent * 12 }}
                >
                  {entry.kind === 'folder' ? (
                    entry.indent === 0 ? (
                      <FolderOpen className="h-3.5 w-3.5 shrink-0 text-cool" />
                    ) : (
                      <Folder className="h-3.5 w-3.5 shrink-0 text-cool" />
                    )
                  ) : (
                    <FileCode2 className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="truncate">{entry.name}</span>
                </div>
              ))}
            </div>

            <div className="min-w-0 flex-1 overflow-auto bg-[var(--editor-bg)] py-2 font-mono text-[12px] leading-6">
              {DUMMY_CODE.map((line, i) => (
                <div key={i} className="flex px-3">
                  <span className="w-8 shrink-0 select-none pr-3 text-right text-ink-5">{i + 1}</span>
                  <span className="whitespace-pre">
                    {line.length === 0 ? ' ' : line.map((tok, j) => (
                      <span key={j} className={toneClass(tok.tone)}>
                        {tok.text}
                      </span>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Chat panel */}
        <div className="order-first flex min-h-0 flex-1 flex-col border-line bg-base md:order-none md:h-full md:flex-none md:border-l">
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-line bg-surface/70 px-3 text-[11px] font-medium text-ink-2">
            <span className="flex items-center gap-1.5">
              <Sparkle />
              Agent
            </span>
            <X className="h-3.5 w-3.5 text-ink-4" />
          </div>

          <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3">
            <div className="rounded-xl border border-line bg-surface-2/60 p-2.5 text-[11.5px] leading-relaxed text-ink-2">
              <div className="mb-1 flex items-center gap-1.5 font-semibold text-ink">
                <ImageIcon className="h-3.5 w-3.5 text-accent" />
                You
              </div>
              Refactor the editor to support split panes and keep the preview in sync.
            </div>
            <div className="rounded-xl border border-accent-line bg-accent-soft/60 p-2.5 text-[11.5px] leading-relaxed text-ink-2">
              <div className="mb-1 flex items-center gap-1.5 font-semibold text-ink">
                <ShadRoxLogo className="h-3.5 w-3.5 text-accent" />
                ShadRox
              </div>
              On it. I&apos;ll split the editor group, wire the preview reload, and run a type check.
              <div className="mt-2 flex items-center gap-1.5 text-[10px] font-medium text-cool">
                <KeyRound className="h-3 w-3" />
                Preview · terminal · Git ready
              </div>
            </div>

            {/* Token usage — high contrast box (day: black, night: white) */}
            <div
              className="rounded-xl border border-line p-3 shadow-lg"
              style={{ background: 'var(--usage-bg)', color: 'var(--usage-fg)' }}
            >
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold">Token usage</span>
                <span
                  className="rounded-md px-1.5 py-px font-mono text-[9.5px] uppercase tracking-wide"
                  style={{ background: 'color-mix(in srgb, var(--usage-fg) 14%, transparent)' }}
                >
                  Starter
                </span>
              </div>

              <div className="mt-2.5 space-y-2">
                <UsageBar label="Input" used={4.2} total={10} />
                <UsageBar label="Output" used={1.1} total={3} />
              </div>

              <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                <Stat label="Reasoning" value="320K" />
                <Stat label="Cache read" value="750K" />
                <Stat label="Cache write" value="100K" />
                <Stat label="Remaining" value="58%" />
              </div>
            </div>
          </div>

          <div className="shrink-0 border-t border-line p-2.5">
            <div className="rounded-xl border border-line bg-surface-2/60 px-3 py-2 text-[11.5px] text-ink-4">
              Ask ShadRox to edit, run, or explain… (demo)
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Sparkle() {
  return <ShadRoxLogo className="h-3.5 w-3.5 text-accent" />;
}

function UsageBar({ label, used, total }: { label: string; used: number; total: number }) {
  const pct = Math.min(100, Math.round((used / total) * 100));
  return (
    <div>
      <div className="flex items-center justify-between text-[11px]">
        <span>{label}</span>
        <span className="font-mono tabular-nums">
          {used}M / {total}M
        </span>
      </div>
      <div
        className="mt-1 h-1.5 w-full overflow-hidden rounded-full"
        style={{ background: 'color-mix(in srgb, var(--usage-fg) 18%, transparent)' }}
      >
        <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="opacity-70">{label}</span>
      <span className="font-mono tabular-nums">{value}</span>
    </div>
  );
}