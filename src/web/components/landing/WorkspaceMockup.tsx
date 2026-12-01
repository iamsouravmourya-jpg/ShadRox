import { useRef, useState, type KeyboardEvent } from 'react';
import {
  Bot,
  Check,
  Cpu,
  Eye,
  FileCode2,
  FolderTree,
  GitBranch,
  KeyRound,
  Lock,
  Network,
  RotateCcw,
  ShieldCheck,
  Terminal
} from 'lucide-react';

export type ShowcaseTabId = 'agent' | 'proof' | 'orytree' | 'byok';

export interface ShowcaseTabMeta {
  id: ShowcaseTabId;
  label: string;
  shortLabel: string;
  summary: string;
}

export const SHOWCASE_TABS: readonly ShowcaseTabMeta[] = [
  {
    id: 'agent',
    label: 'Agent & 37 Tools',
    shortLabel: 'Agent · 37 Tools',
    summary: 'Auto-routed tool dispatch, Verification Gates 0–6, and Auto-Save OFF staging'
  },
  {
    id: 'proof',
    label: 'Proof Ledger',
    shortLabel: 'Proof Ledger',
    summary: 'Tamper-evident SHA-256 + Ed25519 receipts stored locally in .shadrox/proof-ledgers'
  },
  {
    id: 'orytree',
    label: 'OryTree Intel',
    shortLabel: 'OryTree Intel',
    summary: 'Domain-grouped codebase index, blast-radius callers, and corroborated Target Lock'
  },
  {
    id: 'byok',
    label: 'True BYOK',
    shortLabel: 'True BYOK',
    summary: 'OS safeStorage DPAPI key vault with direct routing and zero server markup'
  }
] as const;

type StagingState = 'staged' | 'accepted' | 'rejected';

const AGENT_TOOLS = [
  { name: 'read_files', detail: 'src/lib/auth.ts (142 lines)', status: 'OK' },
  { name: 'get_dependents', detail: 'verifySession -> 3 callers', status: 'OK' },
  { name: 'patch_lines', detail: 'src/lib/auth.ts:44–51', status: 'STAGED' },
  { name: 'verify_gates', detail: 'Gates 0–6 · typecheck + tests', status: 'PASS' }
];

const VERIFICATION_GATES = [
  { gate: 'Gate 0', name: 'Hygiene & Secrets', result: 'PASS' },
  { gate: 'Gate 1', name: 'TypeScript Check', result: '0 errors' },
  { gate: 'Gate 2', name: 'Production Bundle', result: 'PASS' },
  { gate: 'Gate 4', name: 'Unit Tests', result: '18 / 18' },
  { gate: 'Gate 6', name: 'Finish Honesty Clamp', result: 'PASS' }
];

const PROOF_RECEIPTS = [
  {
    seq: '#04',
    action: 'patch_lines',
    target: 'src/lib/auth.ts',
    digest: 'sha256:8f3a9c…e412',
    prev: '4b20d1…a09f',
    sig: 'ed25519:valid'
  },
  {
    seq: '#05',
    action: 'run_command',
    target: 'npm run typecheck (exit 0)',
    digest: 'sha256:2d19fa…b780',
    prev: '8f3a9c…e412',
    sig: 'ed25519:valid'
  },
  {
    seq: '#06',
    action: 'verify_gates',
    target: 'Gates 0–6 · secret-redacted',
    digest: 'sha256:c7041b…39f5',
    prev: '2d19fa…b780',
    sig: 'ed25519:valid'
  }
];

const ORYTREE_DOMAINS = [
  { domain: 'Auth & Session', files: 6, refs: 6, symbol: 'verifySession' },
  { domain: 'Agent Engine', files: 14, refs: 12, symbol: 'runToolLoop' },
  { domain: 'Verification Gates', files: 7, refs: 9, symbol: 'evaluateGates' },
  { domain: 'Web Platform', files: 11, refs: 5, symbol: 'WebPlatformApp' }
];

const BYOK_PROVIDERS = [
  { name: 'Google Gemini', route: 'Direct HTTPS · generativelanguage.googleapis.com', vault: 'OS safeStorage' },
  { name: 'Groq Cloud', route: 'Direct HTTPS · api.groq.com/openai/v1', vault: 'OS safeStorage' },
  { name: 'Ollama Local', route: 'Localhost LAN · 127.0.0.1:11434', vault: 'Local Runtime' }
];

export function WorkspaceMockup() {
  const [activeTab, setActiveTab] = useState<ShowcaseTabId>('agent');
  const [staging, setStaging] = useState<StagingState>('staged');
  const tabRefs = useRef<Record<ShowcaseTabId, HTMLButtonElement | null>>({
    agent: null,
    proof: null,
    orytree: null,
    byok: null
  });

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % SHOWCASE_TABS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + SHOWCASE_TABS.length) % SHOWCASE_TABS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = SHOWCASE_TABS.length - 1;
    if (nextIndex === null) return;

    event.preventDefault();
    const nextTab = SHOWCASE_TABS[nextIndex];
    setActiveTab(nextTab.id);
    tabRefs.current[nextTab.id]?.focus();
  };

  return (
    <div
      aria-label="Interactive ShadRox desktop IDE showcase"
      className="relative overflow-hidden rounded-2xl border border-line-2 bg-surface text-ink shadow-[var(--shadow-sheet)]"
    >
      {/* Top IDE titlebar + interactive 4-tab bar */}
      <div className="flex flex-col gap-2 border-b border-line bg-base-2 px-3 py-2.5 sm:px-4 md:flex-row md:items-center md:justify-between">
        <div className="flex min-w-0 items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2 font-mono text-[11px] text-ink-2">
            <Terminal className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
            <span className="truncate font-semibold">ShadRox · workspace/auth-service</span>
          </div>
          <span className="shrink-0 font-mono text-[10px] text-ink-3 md:hidden">Ctrl+K</span>
        </div>

        <div
          role="tablist"
          aria-label="ShadRox IDE capability tabs"
          className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-surface p-1 sm:flex sm:flex-wrap sm:items-center"
        >
          {SHOWCASE_TABS.map((tab, idx) => {
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                type="button"
                role="tab"
                id={`showcase-tab-${tab.id}`}
                aria-selected={isSelected}
                aria-controls={`showcase-panel-${tab.id}`}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={`cursor-pointer whitespace-nowrap rounded-lg px-2.5 py-1.5 text-center font-mono text-[11px] font-semibold transition-colors duration-150 focus-visible:outline-none ${
                  isSelected
                    ? 'bg-accent-strong text-white shadow-sm'
                    : 'text-ink-3 hover:bg-base-2 hover:text-ink'
                }`}
              >
                <span className="sm:hidden">{tab.shortLabel}</span>
                <span className="hidden sm:inline">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="hidden items-center gap-2 font-mono text-[10px] text-ink-3 md:flex">
          <span>Auto-Save: OFF</span>
          <span aria-hidden="true" className="text-line-2">·</span>
          <span>Ctrl+K</span>
        </div>
      </div>

      {/* Tabpanel: Agent & 37 Tools */}
      <div
        role="tabpanel"
        id="showcase-panel-agent"
        aria-labelledby="showcase-tab-agent"
        hidden={activeTab !== 'agent'}
        className={activeTab === 'agent' ? 'grid min-w-0 md:grid-cols-[175px_minmax(0,1fr)_270px]' : 'hidden'}
      >
        {/* Explorer */}
        <aside className="hidden border-r border-line bg-base-2 p-3 font-mono text-[11px] text-ink-3 md:block">
          <p className="mb-2.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-4">Explorer</p>
          <p className="mb-1.5 truncate font-semibold text-ink">workspace</p>
          <p className="mb-1 truncate pl-2 text-ink-2">src/lib</p>
          <p className="mb-1 truncate rounded-md bg-accent-soft px-2 py-1 font-medium text-accent">auth.ts · M</p>
          <p className="mb-1 truncate px-2 py-0.5 text-ink-3">sessionStore.ts</p>
          <p className="mb-1 truncate px-2 py-0.5 text-ink-3">api/_routes.ts</p>
          <p className="mt-3 truncate border-t border-line pt-2.5 text-[10px] text-ink-4">Git: main · 1 file staged</p>
        </aside>

        {/* Code + Pending Changes Bar */}
        <div className="flex min-w-0 flex-col justify-between bg-surface">
          <div>
            <div className="flex h-9 items-center justify-between gap-2 border-b border-line bg-base-2/60 px-3 font-mono text-[11px] sm:px-4">
              <div className="flex min-w-0 items-center gap-3">
                <span className="inline-flex items-center gap-1.5 truncate font-semibold text-ink">
                  <FileCode2 className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                  src/lib/auth.ts
                </span>
                <span className="hidden text-ink-4 sm:inline">sessionStore.ts</span>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] text-accent">
                <Eye className="size-3" aria-hidden="true" /> Preview :3000
              </span>
            </div>

            <div className="space-y-1 overflow-x-auto px-3 py-4 font-mono text-[11px] leading-5 sm:px-5">
              <p className="whitespace-nowrap text-ink-3">
                <span className="mr-3 inline-block w-4 select-none text-right text-ink-4">42</span>
                <span className="text-[var(--syn-class)]">export async function</span>{' '}
                <span className="text-[var(--syn-interface)]">verifySession</span>(token: string) {'{'}
              </p>
              <p className="whitespace-nowrap text-ink-3">
                <span className="mr-3 inline-block w-4 select-none text-right text-ink-4">43</span>
                {'  '}const claims = <span className="text-[var(--syn-enum)]">decodeJwt</span>(token);
              </p>
              {staging !== 'accepted' && (
                <p className={`whitespace-nowrap rounded px-1.5 ${staging === 'rejected' ? 'text-ink-3' : 'bg-danger/10 text-danger'}`}>
                  <span className="mr-3 inline-block w-4 select-none text-right opacity-70">44</span>
                  {staging === 'rejected' ? '  ' : '- '}if (!claims) return null;
                </p>
              )}
              {staging !== 'rejected' && (
                <p className="whitespace-nowrap rounded bg-ok/10 px-1.5 text-ok">
                  <span className="mr-3 inline-block w-4 select-none text-right opacity-70">
                    44
                  </span>
                  {staging === 'accepted' ? '  ' : '+ '}if (!claims || claims.exp &lt;= Date.now()) return null;
                </p>
              )}
              {staging !== 'rejected' && (
                <p className="whitespace-nowrap rounded bg-ok/10 px-1.5 text-ok">
                  <span className="mr-3 inline-block w-4 select-none text-right opacity-70">
                    45
                  </span>
                  {staging === 'accepted' ? '  ' : '+ '}await assertRevocationClean(claims.jti);
                </p>
              )}
              <p className="whitespace-nowrap text-ink-3">
                <span className="mr-3 inline-block w-4 select-none text-right text-ink-4">46</span>
                {'  '}<span className="text-[var(--syn-class)]">return</span> claims;
              </p>
              <p className="whitespace-nowrap text-ink-3">
                <span className="mr-3 inline-block w-4 select-none text-right text-ink-4">47</span>
                {'}'}
              </p>
            </div>
          </div>

          {/* Cursor-style Pending Changes Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-base-2 px-3 py-2.5 font-mono text-[11px] sm:px-4">
            <div className="min-w-0">
              {staging === 'staged' && (
                <span className="text-ink-2">
                  Pending changes · <span className="text-ok">+2</span> / <span className="text-danger">-1</span> in 1 file
                </span>
              )}
              {staging === 'accepted' && (
                <span className="inline-flex items-center gap-1.5 text-ok">
                  <Check className="size-3.5" aria-hidden="true" />
                  Flushed to disk atomically · Gates 0–6 PASS
                </span>
              )}
              {staging === 'rejected' && (
                <span className="text-ink-3">Staged diff discarded · working tree unchanged</span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {staging === 'staged' ? (
                <>
                  <button
                    type="button"
                    onClick={() => setStaging('rejected')}
                    className="cursor-pointer rounded-lg border border-line bg-surface px-2.5 py-1 text-[10px] font-semibold text-ink-2 transition-colors hover:border-line-2 hover:text-ink"
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    onClick={() => setStaging('accepted')}
                    className="cursor-pointer rounded-lg bg-accent-strong px-2.5 py-1 text-[10px] font-semibold text-white transition-opacity hover:opacity-90"
                  >
                    Accept All
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setStaging('staged')}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-[10px] font-semibold text-ink-2 transition-colors hover:border-accent-line hover:text-ink"
                >
                  <RotateCcw className="size-3" aria-hidden="true" />
                  Reset Demo
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Agent + Verification Gates 0–6 rail */}
        <aside className="border-t border-line bg-base-2 p-3.5 text-left md:border-l md:border-t-0">
          <div className="flex items-center justify-between border-b border-line pb-2.5">
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-ink">
              <Bot className="size-3.5 text-accent" aria-hidden="true" />
              Unified Agent
            </span>
            <span className="font-mono text-[10px] text-accent">37 tools</span>
          </div>

          <div className="mt-3 space-y-1.5">
            {AGENT_TOOLS.map((tool) => (
              <div key={tool.name} className="rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-[10px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold text-ink">{tool.name}</span>
                  <span className={tool.status === 'PASS' || tool.status === 'OK' ? 'text-ok' : 'text-warn'}>
                    {tool.status}
                  </span>
                </div>
                <p className="truncate text-ink-3">{tool.detail}</p>
              </div>
            ))}
          </div>

          <div className="mt-3 rounded-xl border border-accent-line bg-surface p-2.5">
            <div className="mb-1.5 flex items-center justify-between font-mono text-[10px]">
              <span className="font-semibold text-ink">Verification Gates 0–6</span>
              <span className="font-bold text-ok">PASS</span>
            </div>
            <div className="space-y-1 font-mono text-[10px]">
              {VERIFICATION_GATES.map((g) => (
                <div key={g.gate} className="flex items-center justify-between gap-2 text-ink-3">
                  <span className="truncate">{g.gate} · {g.name}</span>
                  <span className="shrink-0 text-ok">{g.result}</span>
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>

      {/* Tabpanel: Proof Ledger */}
      <div
        role="tabpanel"
        id="showcase-panel-proof"
        aria-labelledby="showcase-tab-proof"
        hidden={activeTab !== 'proof'}
        className={activeTab === 'proof' ? 'grid min-w-0 gap-4 bg-surface p-4 sm:p-6 md:grid-cols-[240px_minmax(0,1fr)]' : 'hidden'}
      >
        <div className="flex flex-col justify-between rounded-xl border border-line bg-base-2 p-4 text-left">
          <div>
            <div className="flex items-center gap-2 font-mono text-xs font-semibold text-ok">
              <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
              Chain Integrity: VALID
            </div>
            <p className="mt-2 text-xs leading-5 text-ink-3">
              Every agent tool call, diff, and verification gate emits a SHA-256 hash-chained receipt signed locally with Ed25519.
            </p>
            <dl className="mt-4 space-y-2 border-t border-line pt-3 font-mono text-[11px] tabular-nums">
              <div className="flex justify-between gap-2">
                <dt className="text-ink-3">Ledger path</dt>
                <dd className="truncate text-ink">.shadrox/proof-ledgers/</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-3">Secrets</dt>
                <dd className="text-ok">Redacted at write</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-3">verify:proofs</dt>
                <dd className="text-ok">Fail-closed PASS</dd>
              </div>
            </dl>
          </div>
          <p className="mt-4 border-t border-line pt-3 font-mono text-[10px] text-ink-3">
            0 receipts synced to cloud servers
          </p>
        </div>

        <div className="min-w-0 space-y-2.5 text-left">
          <div className="flex items-center justify-between font-mono text-[11px] text-ink-3">
            <span>run-2026-12-01.receipts.json</span>
            <span className="text-accent">Ed25519 + SHA-256</span>
          </div>
          {PROOF_RECEIPTS.map((entry) => (
            <div key={entry.seq} className="rounded-xl border border-line bg-base-2 p-3 font-mono text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-ink">
                  <span className="text-accent">{entry.seq}</span> · {entry.action}
                </span>
                <span className="text-ok">{entry.sig}</span>
              </div>
              <p className="mt-1 text-ink-2">{entry.target}</p>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-2 text-[10px] text-ink-3 tabular-nums">
                <span>hash: {entry.digest}</span>
                <span>prev: {entry.prev}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Tabpanel: OryTree Intel */}
      <div
        role="tabpanel"
        id="showcase-panel-orytree"
        aria-labelledby="showcase-tab-orytree"
        hidden={activeTab !== 'orytree'}
        className={activeTab === 'orytree' ? 'grid min-w-0 gap-4 bg-surface p-4 sm:p-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]' : 'hidden'}
      >
        <div className="rounded-xl border border-line bg-base-2 p-4 text-left">
          <div className="flex items-center justify-between border-b border-line pb-2.5 font-mono text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
              <FolderTree className="size-3.5 text-accent" aria-hidden="true" />
              OryTree Domain Index
            </span>
            <span className="text-ink-3">buildOryTree()</span>
          </div>
          <div className="mt-3 space-y-2 font-mono text-[11px]">
            {ORYTREE_DOMAINS.map((item) => (
              <div key={item.domain} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-ink">{item.domain}</p>
                  <p className="truncate text-[10px] text-ink-3">{item.symbol} · {item.files} files</p>
                </div>
                <span className="shrink-0 text-[10px] font-semibold text-accent tabular-nums">
                  [refs: {item.refs}]
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-accent-line bg-base-2 p-4 text-left">
          <div>
            <div className="flex items-center justify-between border-b border-line pb-2.5 font-mono text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                <Network className="size-3.5 text-accent" aria-hidden="true" />
                Corroborated Target Lock
              </span>
              <span className="text-ok">CONFIDENCE: HIGH</span>
            </div>
            <div className="mt-3 rounded-lg border border-line bg-surface p-3 font-mono text-[11px]">
              <p className="text-ink-3">Locked Symbol</p>
              <p className="mt-0.5 font-semibold text-ink">verifySession(token) @ src/lib/auth.ts:42</p>
            </div>
            <div className="mt-3 space-y-1.5 font-mono text-[11px]">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-3">Downstream Dependents (3)</p>
              <div className="flex items-center justify-between rounded-lg border border-line bg-surface px-3 py-1.5 text-ink-2">
                <span>api/_routes.ts</span>
                <span className="text-ok">compatible</span>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-line bg-surface px-3 py-1.5 text-ink-2">
                <span>src/middleware.ts</span>
                <span className="text-ok">compatible</span>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-line bg-surface px-3 py-1.5 text-ink-2">
                <span>src/lib/sessionStore.ts</span>
                <span className="text-ok">compatible</span>
              </div>
            </div>
          </div>
          <p className="mt-3 font-mono text-[10px] text-ink-3">
            Target Lock prevents blind edits outside inspected dependency scope.
          </p>
        </div>
      </div>

      {/* Tabpanel: True BYOK */}
      <div
        role="tabpanel"
        id="showcase-panel-byok"
        aria-labelledby="showcase-tab-byok"
        hidden={activeTab !== 'byok'}
        className={activeTab === 'byok' ? 'grid min-w-0 gap-4 bg-surface p-4 sm:p-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]' : 'hidden'}
      >
        <div className="rounded-xl border border-line bg-base-2 p-4 text-left">
          <div className="flex items-center justify-between border-b border-line pb-2.5 font-mono text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
              <KeyRound className="size-3.5 text-accent" aria-hidden="true" />
              Encrypted Key Vault
            </span>
            <span className="inline-flex items-center gap-1 text-ok">
              <Lock className="size-3" aria-hidden="true" /> Windows DPAPI
            </span>
          </div>
          <div className="mt-3 space-y-2">
            {BYOK_PROVIDERS.map((p) => (
              <div key={p.name} className="rounded-lg border border-line bg-surface px-3 py-2.5 font-mono text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{p.name}</span>
                  <span className="text-[10px] text-ok">{p.vault}</span>
                </div>
                <p className="mt-0.5 truncate text-[10px] text-ink-3">{p.route}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-line bg-base-2 p-4 text-left">
          <div>
            <div className="flex items-center justify-between border-b border-line pb-2.5 font-mono text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                <Cpu className="size-3.5 text-accent" aria-hidden="true" />
                Zero-Proxy Architecture
              </span>
              <span className="text-accent">₹0 Markup</span>
            </div>
            <dl className="mt-3 space-y-2.5 font-mono text-[11px] tabular-nums">
              <div className="flex items-center justify-between rounded-lg border border-line bg-surface px-3 py-2">
                <dt className="text-ink-3">ShadRox server key storage</dt>
                <dd className="font-semibold text-ok">0 bytes</dd>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-line bg-surface px-3 py-2">
                <dt className="text-ink-3">Conversational turn cost</dt>
                <dd className="font-semibold text-ok">&lt; 800 tokens</dd>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-line bg-surface px-3 py-2">
                <dt className="text-ink-3">Optional Starter pack</dt>
                <dd className="font-semibold text-ink">₹649 one-time · 90/10 route</dd>
              </div>
            </dl>
          </div>
          <p className="mt-3 flex items-center gap-2 font-mono text-[10px] text-ink-3">
            <GitBranch className="size-3 text-accent" aria-hidden="true" />
            Direct desktop-to-provider HTTPS · never proxied through ShadRox
          </p>
        </div>
      </div>
    </div>
  );
}