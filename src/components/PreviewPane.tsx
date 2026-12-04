import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  FolderOpen,
  Laptop,
  Loader2,
  Maximize2,
  Minimize2,
  Plus,
  RefreshCw,
  Play,
  Square,
  Smartphone,
  Tablet,
  Terminal,
  X
} from 'lucide-react';
import type { ViewportSize } from '../lib/types';
import type { PreviewDocument } from '../lib/preview';
import { parseRevealMessage, type RevealSourceTarget } from '../lib/previewSource';
import { PREVIEW_AGENT_CONTROL_EVENT, type DesktopPreviewOutput, type DesktopPreviewState, type PreviewProjectCandidate } from '../lib/desktop';
import { BackendPreview } from './BackendPreview';
import type { BehaviorEvent, PreviewRect } from '../lib/behavior/types';
import { createBehaviorEvent } from '../lib/behavior/recorder';
import { setPreviewConsoleEntries } from '../lib/previewConsoleStore';
import {
  closeTabInList,
  createPreviewTab,
  formatConsoleClock,
  formatTabLabel,
  isExternalTabUrl,
  isHttpUrl,
  mergePreviewConsoleEntries,
  navigateTabInList,
  previewPortOf,
  resolveTabUrl,
  stepTabHistory,
  syncProjectTabOnDefaultChange,
  workspaceSlug,
  type ConsoleEntry,
  type PreviewTab
} from '../lib/preview/browserTabs';

interface PreviewPaneProps {
  document: PreviewDocument | null;
  capabilityMessage: string;
  viewport: ViewportSize;
  onViewportChange: (viewport: ViewportSize) => void;
  runtimeError: string | null;
  onDismissError: () => void;
  onRuntimeError: (message: string) => void;
  isBundling?: boolean;
  bundleError?: string | null;
  localPreviewAvailable?: boolean;
  localPreviewState?: DesktopPreviewState;
  localPreviewLogs?: DesktopPreviewOutput[];
  onStartLocalPreview?: () => void;
  onStopLocalPreview?: () => void;
  onClearLocalPreviewLogs?: () => void;
  previewProjects?: PreviewProjectCandidate[];
  onChoosePreviewProject?: (project: PreviewProjectCandidate) => void;
  onCancelProjectSelection?: () => void;
  /** Bumped externally when a watched file changes and the preview should reload. */
  reloadKey?: number;
  autoReload?: boolean;
  onToggleAutoReload?: () => void;
  lastReloadAt?: number | null;
  /**
   * Called when a click inside the static preview maps to an element in the
   * served HTML file, so the host can open it and reveal the line.
   */
  onRevealSource?: (target: RevealSourceTarget) => void;
  onBehaviorEvent?: (event: BehaviorEvent) => void;
  /** Browser console errors captured from the preview iframe — added to agent context. */
  onBrowserConsoleLog?: (entries: { type: string; message: string }[]) => void;
  /**
   * Fires when the preview frame finishes loading a document, with the frame's
   * box. An acceptance check waits on this so it never grades the page from
   * before a patch, and grabs only the preview instead of the whole window.
   */
  onFramePaint?: (rect?: PreviewRect | null) => void;
  /**
   * Enables the backend preview companion. Omit it to keep the original
   * single-preview layout untouched.
   */
  workspaceId?: string | null;
  /** Open workspace display name, used to build the idle `shadrox://<slug>/ready` address. */
  workspaceName?: string | null;
  /** Mount the backend companion; false keeps runtime detection asleep. */
  backendEnabled?: boolean;
  /** Current full-screen state, controlled by the host. */
  fullscreen?: boolean;
  onToggleFullscreen?: () => void;
  /** Controlled bottom-dock console state. */
  isConsoleOpen?: boolean;
  onToggleConsole?: () => void;
  onOpenConsole?: () => void;
  consoleClearKey?: number;
  /** Always present so the pane can be closed without the keyboard. */
  onClose?: () => void;
}

const VIEWPORT_MAX_WIDTHS: Record<ViewportSize, number> = {
  desktop: Number.POSITIVE_INFINITY,
  tablet: 768,
  mobile: 390
};

const VIEWPORT_ICONS: Record<ViewportSize, typeof Laptop> = {
  desktop: Laptop,
  tablet: Tablet,
  mobile: Smartphone
};

interface PreviewIframeProps {
  mode: 'local' | 'static' | 'external';
  isActive: boolean;
  reloadKey: string;
  url?: string | null;
  srcDocHtml?: string;
  frameRef: (node: HTMLIFrameElement | null) => void;
  onFramePaint?: (rect?: PreviewRect | null) => void;
}

const PreviewIframe = memo(
  function PreviewIframe({ mode, isActive, reloadKey, url, srcDocHtml, frameRef, onFramePaint }: PreviewIframeProps) {
    const localNodeRef = useRef<HTMLIFrameElement | null>(null);
    const paintCbRef = useRef(onFramePaint);
    paintCbRef.current = onFramePaint;

    const assignRef = useCallback(
      (node: HTMLIFrameElement | null) => {
        localNodeRef.current = node;
        frameRef(node);
      },
      [frameRef]
    );

    if (mode === 'local') {
      return (
        <iframe
          key={reloadKey}
          ref={assignRef}
          title="ShadRox Local Project Preview"
          data-shadrox-local-preview={isActive ? 'true' : undefined}
          src={url ?? undefined}
          sandbox="allow-scripts allow-forms allow-modals allow-popups allow-same-origin"
          className="block shrink-0 border-0 bg-base shadow-2xl"
          style={{ width: '100%', height: '100%' }}
          onLoad={() => {
            const box = localNodeRef.current?.getBoundingClientRect();
            paintCbRef.current?.(
              box && box.width > 0 && box.height > 0
                ? { x: box.x, y: box.y, width: box.width, height: box.height }
                : null
            );
          }}
        />
      );
    }

    if (mode === 'external') {
      // A user-opened external tab. No `data-shadrox-local-preview` marker and no
      // allow-same-origin, so the agent's preview_inspect (bound to the project
      // origin) can never reach this frame.
      return (
        <iframe
          key={reloadKey}
          ref={assignRef}
          title="ShadRox External Preview"
          src={url ?? undefined}
          sandbox="allow-scripts allow-forms allow-modals allow-popups"
          className="block shrink-0 border-0 bg-base shadow-2xl"
          style={{ width: '100%', height: '100%' }}
        />
      );
    }

    return (
      <iframe
        key={reloadKey}
        title="ShadRox Live Preview"
        srcDoc={srcDocHtml}
        ref={assignRef}
        sandbox="allow-scripts allow-forms allow-modals allow-popups"
        className="block shrink-0 border-0 bg-base shadow-2xl"
        style={{ width: '100%', height: '100%' }}
      />
    );
  },
  (prev, next) =>
    prev.mode === next.mode &&
    prev.isActive === next.isActive &&
    prev.reloadKey === next.reloadKey &&
    prev.url === next.url &&
    prev.srcDocHtml === next.srcDocHtml
);

export const PreviewPane = memo(function PreviewPane({
  document,
  capabilityMessage,
  viewport,
  onViewportChange,
  runtimeError,
  onDismissError,
  onRuntimeError,
  isBundling = false,
  bundleError = null,
  localPreviewAvailable = false,
  localPreviewState = { status: 'idle', url: null },
  localPreviewLogs = [],
  onStartLocalPreview,
  onStopLocalPreview,
  onClearLocalPreviewLogs,
  previewProjects = [],
  onChoosePreviewProject,
  onCancelProjectSelection,
  reloadKey = 0,
  autoReload = true,
  onToggleAutoReload,
  lastReloadAt = null,
  onRevealSource,
  onBehaviorEvent,
  onBrowserConsoleLog,
  onFramePaint,
  workspaceId = null,
  workspaceName = null,
  backendEnabled = true,
  fullscreen = false,
  onToggleFullscreen,
  isConsoleOpen = false,
  onToggleConsole,
  onOpenConsole,
  consoleClearKey = 0,
  onClose
}: PreviewPaneProps) {
  const [manualReloadKey, setManualReloadKey] = useState(0);
  const effectiveReloadKey = `${reloadKey}:${manualReloadKey}`;

  // ---- Multi-tab preview browser state -------------------------------------
  const projectUrl = localPreviewState.status === 'ready' ? localPreviewState.url : null;
  const projectPort = previewPortOf(localPreviewState.url);
  const slug = workspaceSlug(workspaceName);
  const defaultTabUrl = projectUrl ?? (projectPort ? `http://localhost:${projectPort}/` : `shadrox://${slug}/ready`);
  const [tabs, setTabs] = useState<PreviewTab[]>(() => [createPreviewTab(defaultTabUrl, 'project')]);
  const [activeTabId, setActiveTabId] = useState<string>('project');
  const [addressDraft, setAddressDraft] = useState<string>(defaultTabUrl);
  const prevDefaultTabUrlRef = useRef<string>(defaultTabUrl);

  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? tabs[0];

  // Sync only the existing `'project'` tab when `defaultTabUrl` transitions (e.g.
  // idle -> ready or port change). Never resurrect a closed `'project'` tab or
  // clobber user-navigated routes/external tabs.
  useEffect(() => {
    const prevDefault = prevDefaultTabUrlRef.current;
    if (prevDefault === defaultTabUrl) return;
    prevDefaultTabUrlRef.current = defaultTabUrl;
    setTabs((previous) => syncProjectTabOnDefaultChange(previous, prevDefault, defaultTabUrl, slug));
  }, [defaultTabUrl, slug]);

  // Mirror only committed tab switches / navigations into the editable URL bar;
  // never clobber addressDraft on background server ticks while the user types.
  useEffect(() => {
    if (activeTab?.url !== undefined) {
      setAddressDraft(activeTab.url);
    }
  }, [activeTabId, activeTab?.url]);

  const navigateActiveTab = useCallback((rawUrl: string) => {
    const resolved = resolveTabUrl(rawUrl, projectUrl, projectPort, slug);
    setTabs((previous) => navigateTabInList(previous, activeTabId, resolved));
    setAddressDraft(resolved);
  }, [activeTabId, projectUrl, projectPort, slug]);

  const goBack = useCallback(() => {
    setTabs((previous) => stepTabHistory(previous, activeTabId, -1));
  }, [activeTabId]);

  const goForward = useCallback(() => {
    setTabs((previous) => stepTabHistory(previous, activeTabId, 1));
  }, [activeTabId]);

  const reloadActiveTab = useCallback(() => {
    setTabs((previous) => previous.map((tab) => (tab.id === activeTabId ? { ...tab, reload: tab.reload + 1 } : tab)));
    setManualReloadKey((key) => key + 1);
  }, [activeTabId]);

  const openNewTab = useCallback(() => {
    const fresh = createPreviewTab(defaultTabUrl);
    setTabs((previous) => [...previous, fresh]);
    setActiveTabId(fresh.id);
  }, [defaultTabUrl]);

  const closeTab = useCallback((tabId: string) => {
    setTabs((previous) => {
      const next = closeTabInList(previous, activeTabId, tabId, defaultTabUrl);
      if (next.activeTabId !== activeTabId) {
        setActiveTabId(next.activeTabId);
      }
      return next.tabs;
    });
  }, [activeTabId, defaultTabUrl]);

  // A tab is "external" when it is an http(s) URL outside the managed project
  // origin (normalizing localhost and 127.0.0.1 on the same port as equivalent).
  const activeTabIsExternal = isExternalTabUrl(activeTab?.url, projectUrl, projectPort);
  const canGoBack = Boolean(activeTab && activeTab.index > 0);
  const canGoForward = Boolean(activeTab && activeTab.index < activeTab.history.length - 1);

  // The agent's preview_control "reload" remounts the iframe (via the key) so the
  // live page reloads WITHOUT tearing down the dev-server process — localStorage
  // and session state on the preview origin survive the remount.
  useEffect(() => {
    const onAgentControl = (event: Event) => {
      const action = (event as CustomEvent<{ action?: string }>).detail?.action;
      if (action === 'reload') setManualReloadKey((key) => key + 1);
    };
    window.addEventListener(PREVIEW_AGENT_CONTROL_EVENT, onAgentControl);
    return () => window.removeEventListener(PREVIEW_AGENT_CONTROL_EVENT, onAgentControl);
  }, []);

  const [logs, setLogs] = useState<ConsoleEntry[]>([]);
  useEffect(() => {
    if (consoleClearKey > 0) setLogs([]);
  }, [consoleClearKey]);
  useEffect(() => {
    setLogs([]);
  }, [workspaceId]);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const previewStageRef = useRef<HTMLDivElement>(null);
  const previewFrameRef = useRef<HTMLIFrameElement>(null);
  const framesByTabRef = useRef<Map<string, HTMLIFrameElement>>(new Map());
  const setTabFrameRef = useCallback((tabId: string, node: HTMLIFrameElement | null, isActive: boolean) => {
    if (node) {
      framesByTabRef.current.set(tabId, node);
      if (isActive) {
        previewFrameRef.current = node;
        if (!localPreviewAvailable) iframeRef.current = node;
      }
    } else {
      framesByTabRef.current.delete(tabId);
      if (previewFrameRef.current === null || isActive) {
        previewFrameRef.current = null;
        if (!localPreviewAvailable) iframeRef.current = null;
      }
    }
  }, [localPreviewAvailable]);

  const safeLocalLogs = Array.isArray(localPreviewLogs) ? localPreviewLogs : [];
  const safePreviewProjects = Array.isArray(previewProjects) ? previewProjects : [];
  const displayedLogs = useMemo(
    () => mergePreviewConsoleEntries(localPreviewAvailable, safeLocalLogs, logs),
    [localPreviewAvailable, safeLocalLogs, logs]
  );
  const previewStartMessage = [...safeLocalLogs].reverse().find((entry) => entry.type === 'status')?.message;

  // Mirror the console output to the shared store so the bottom dock shows
  // `Preview Console`. Keyed on a content signature to avoid redundant emits.
  const consoleSignature = displayedLogs.map((log) => `${log.type}\u0000${log.timestamp}\u0000${log.message}`).join('\u0001');
  useEffect(() => {
    setPreviewConsoleEntries(displayedLogs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consoleSignature]);

  // Drives the split layout. BackendPreview owns runtime detection and reports
  // whether a backend plan exists; the frontend preview stays full-width until
  // one is found.
  const [backendAvailable, setBackendAvailable] = useState(false);
  useEffect(() => {
    setBackendAvailable(false);
  }, [workspaceId]);

  const prevBundleErrorRef = useRef<string | null>(null);
  useEffect(() => {
    if (!bundleError) {
      prevBundleErrorRef.current = null;
      return;
    }
    if (prevBundleErrorRef.current === bundleError) return;
    prevBundleErrorRef.current = bundleError;
    const timestamp = formatConsoleClock(Date.now());
    setLogs((previous) => [...previous.slice(-99), { type: 'error', message: bundleError, timestamp }]);
    onOpenConsole?.();
  }, [bundleError, onOpenConsole]);

  const prevPreviewStatusRef = useRef(localPreviewState.status);
  useEffect(() => {
    const prev = prevPreviewStatusRef.current;
    prevPreviewStatusRef.current = localPreviewState.status;
    if (localPreviewState.status === 'error' && prev !== 'error') {
      onOpenConsole?.();
    }
  }, [localPreviewState.status, onOpenConsole]);

  // Listen to iframe error and console bridge across any mounted preview tab frame.
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || data.source !== 'shadrox-preview' || typeof data.type !== 'string') return;
      const mountedFrames = [...framesByTabRef.current.values()];
      const frame =
        mountedFrames.find((candidate) => candidate.contentWindow === event.source) ??
        (iframeRef.current?.contentWindow === event.source ? iframeRef.current : null) ??
        (previewFrameRef.current?.contentWindow === event.source ? previewFrameRef.current : null);
      if (!frame) return;

      if (data.type === 'reveal-source') {
        const target = parseRevealMessage(data);
        if (target) {
          onRevealSource?.(target);
          onBehaviorEvent?.(createBehaviorEvent('click', {
            target: `<${target.tag}${target.id ? `#${target.id}` : ''}>`,
            path: target.path
          }));
        }
        return;
      }

      const time = formatConsoleClock(Date.now());
      if (data.type === 'console-log' || data.type === 'console-info') {
        const message = typeof data.message === 'string' ? data.message : String(data.message ?? '');
        setLogs((prev) => [...prev.slice(-99), { type: 'log', message, timestamp: time }]);
      } else if (data.type === 'console-warn') {
        const message = typeof data.message === 'string' ? data.message : String(data.message ?? '');
        setLogs((prev) => [...prev.slice(-99), { type: 'warn', message, timestamp: time }]);
      } else if (data.type === 'console-error' || data.type === 'error') {
        const rawMessage = typeof data.message === 'string' ? data.message : 'Runtime error';
        let route = typeof data.route === 'string' && data.route.trim() ? data.route.trim() : '';
        if (!route) {
          try {
            const loc = frame.contentWindow?.location;
            if (loc && typeof loc.pathname === 'string' && loc.pathname && loc.pathname !== 'blank') {
              route = `${loc.pathname}${loc.search || ''}`;
            }
          } catch {
            route = '';
          }
        }
        const message = route && !/^\[Route:/i.test(rawMessage) ? `[Route: ${route}] ${rawMessage}` : rawMessage;
        setLogs((prev) => [...prev.slice(-99), { type: 'error', message, timestamp: time }]);
        onOpenConsole?.();
        onRuntimeError(message);
        onBehaviorEvent?.(createBehaviorEvent('error', { target: 'preview', message }));
        onBrowserConsoleLog?.([{ type: 'error', message }]);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onBehaviorEvent, onBrowserConsoleLog, onOpenConsole, onRuntimeError, onRevealSource]);

  // Percentages can go stale in Electron when the panel resizes or loses a
  // scrollbar, so mirror the panel's content box onto the active preview frame.
  useEffect(() => {
    const activeNode = framesByTabRef.current.get(activeTabId) ?? null;
    if (activeNode) {
      previewFrameRef.current = activeNode;
      if (!localPreviewAvailable) iframeRef.current = activeNode;
    }

    const stage = previewStageRef.current;
    if (!stage) return;

    let animationFrame = 0;
    const syncFrameSize = () => {
      const frame = framesByTabRef.current.get(activeTabId) ?? previewFrameRef.current;
      if (!frame) return;

      const { width, height } = stage.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;

      const maxWidth = VIEWPORT_MAX_WIDTHS[viewport];
      frame.style.width = `${Math.max(1, Math.round(Math.min(width, maxWidth)))}px`;
      frame.style.height = `${Math.max(1, Math.round(height))}px`;
    };

    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(animationFrame);
      animationFrame = requestAnimationFrame(syncFrameSize);
    });
    observer.observe(stage);
    syncFrameSize();

    return () => {
      cancelAnimationFrame(animationFrame);
      observer.disconnect();
    };
  }, [activeTabId, activeTab?.url, document, localPreviewAvailable, localPreviewState.status, localPreviewState.url, effectiveReloadKey, viewport]);

  const ViewportIcon = VIEWPORT_ICONS[viewport];
  const localReadyPort = localPreviewState.status === 'ready' ? previewPortOf(localPreviewState.url) : null;
  const renderLocalFrames = localPreviewAvailable && localPreviewState.status === 'ready';
  const renderStaticFrames = !localPreviewAvailable && !bundleError && Boolean(document);

  const previewSurface = (
    <div className="@container flex-1 min-h-0 flex flex-col bg-base">
      {/* Browser-style tab strip */}
      <div className={`flex h-8 shrink-0 items-end gap-1 border-b border-line bg-base/40 px-2 pt-1 ${fullscreen ? 'pr-36 lg:pr-40' : ''}`}>
        <div className="flex min-w-0 flex-1 items-end gap-1 overflow-x-auto">
          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            const label = formatTabLabel(tab.url);
            return (
              <div
                key={tab.id}
                className={`group flex h-6 min-w-0 max-w-[180px] items-center gap-1 rounded-t-md border border-b-0 px-2 text-[10.5px] cursor-pointer ${
                  isActive
                    ? 'border-line bg-base text-ink'
                    : 'border-transparent bg-base/30 text-ink-3 hover:bg-base/60'
                }`}
                onClick={() => setActiveTabId(tab.id)}
              >
                <span className="truncate font-mono">{label}</span>
                <button
                  type="button"
                  aria-label={`Close tab ${label}`}
                  title="Close tab"
                  onClick={(event) => { event.stopPropagation(); closeTab(tab.id); }}
                  className="ml-0.5 shrink-0 rounded p-0.5 text-ink-4 opacity-60 hover:text-ink group-hover:opacity-100 cursor-pointer"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </div>
            );
          })}
        </div>
        <button
          type="button"
          onClick={openNewTab}
          title="Open a new preview tab"
          aria-label="Open a new preview tab"
          className="mb-0.5 shrink-0 rounded-md border border-line p-1 text-ink-4 transition-colors hover:border-line-2 hover:text-ink cursor-pointer"
        >
          <Plus className="h-3 w-3" />
        </button>
      </div>

      {/* Top Navigation & Controls Toolbar */}
      <div className={`h-10 shrink-0 flex items-center justify-between px-3 border-b border-line bg-base/50 gap-2 ${fullscreen ? 'pr-36 lg:pr-40' : ''}`}>
        {/* Left: Compact server status pill and live address bar */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {(isBundling || localPreviewAvailable) && (
            <span className="flex items-center gap-1.5 text-[11px] font-mono text-ink-3 shrink-0">
              {isBundling && <Loader2 className="w-3 h-3 animate-spin text-accent shrink-0" />}
              {localPreviewAvailable && localPreviewState.status === 'ready' && (
                <span
                  title={[
                    localReadyPort !== null ? `Listening on port ${localReadyPort}` : 'Local server ready',
                    localPreviewState.mode === 'dev' && localPreviewState.hmr !== false ? 'HMR active' : null,
                    typeof localPreviewState.owned === 'boolean'
                      ? (localPreviewState.owned ? 'Owned by ShadRox' : 'External/reused server')
                      : null
                  ].filter(Boolean).join(' · ')}
                  className="inline-flex items-center gap-1.5 rounded-full border border-ok/30 bg-ok/[.08] px-2 py-0.5 text-[10px] font-mono text-ok shrink-0"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-ok animate-pulse" />
                  {localReadyPort !== null ? `:${localReadyPort}` : 'Ready'}
                </span>
              )}
              {localPreviewAvailable && localPreviewState.status === 'starting' && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-accent-line bg-accent-soft px-2 py-0.5 text-[10px] font-mono text-accent shrink-0">
                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                  Starting
                </span>
              )}
              {localPreviewAvailable && localPreviewState.status === 'idle' && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-overlay px-2 py-0.5 text-[10px] font-mono text-ink-4 shrink-0">
                  <span className="h-1.5 w-1.5 rounded-full bg-ink-5" />
                  Idle
                </span>
              )}
              {localPreviewAvailable && localPreviewState.status === 'error' && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-danger/40 bg-danger/10 px-2 py-0.5 text-[10px] font-mono text-danger shrink-0">
                  <span className="h-1.5 w-1.5 rounded-full bg-danger" />
                  Error
                </span>
              )}
            </span>
          )}

          {/* Editable address bar with per-tab Back / Forward / Reload */}
          <div className="flex items-center gap-1 flex-1 min-w-0">
            <button
              type="button"
              onClick={goBack}
              disabled={!canGoBack}
              title="Back"
              aria-label="Back"
              className="rounded-md border border-line p-1 text-ink-4 transition-colors hover:border-line-2 hover:text-ink disabled:opacity-30 cursor-pointer shrink-0"
            >
              <ArrowLeft className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={goForward}
              disabled={!canGoForward}
              title="Forward"
              aria-label="Forward"
              className="rounded-md border border-line p-1 text-ink-4 transition-colors hover:border-line-2 hover:text-ink disabled:opacity-30 cursor-pointer shrink-0"
            >
              <ArrowRight className="h-3 w-3" />
            </button>
            <form
              className="flex flex-1 min-w-0 items-center rounded-lg border border-line bg-overlay px-2.5 py-1 text-[11px] font-mono focus-within:border-accent-line"
              onSubmit={(event) => { event.preventDefault(); navigateActiveTab(addressDraft); }}
            >
              <input
                type="text"
                value={addressDraft}
                onChange={(event) => setAddressDraft(event.target.value)}
                onFocus={(event) => event.target.select()}
                spellCheck={false}
                aria-label="Preview address"
                placeholder={defaultTabUrl}
                className="min-w-0 flex-1 bg-transparent text-ink-3 outline-none placeholder:text-ink-5"
              />
            </form>
          </div>
        </div>

        {/* Right: Console dock toggle, compact Viewport selector, Reload/Start, Fullscreen, Close */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onToggleConsole?.()}
            aria-pressed={isConsoleOpen}
            title="Toggle Preview Console"
            className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-mono transition-colors cursor-pointer ${
              isConsoleOpen
                ? 'border-accent-line bg-accent-soft text-accent'
                : 'border-line text-ink-3 hover:border-line-2 hover:text-ink'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span className="hidden @sm:inline">Console</span>
            {displayedLogs.length > 0 && (
              <span className="ml-0.5 text-[10px] text-ink-3">({displayedLogs.length})</span>
            )}
          </button>

          {/* Compact viewport selector */}
          <div className="relative flex items-center shrink-0">
            <ViewportIcon className="pointer-events-none absolute left-2 w-3.5 h-3.5 text-ink-3" />
            <select
              aria-label="Viewport size"
              title="Preview viewport size"
              value={viewport}
              onChange={(event) => onViewportChange(event.target.value as ViewportSize)}
              className="h-7 appearance-none rounded-lg border border-line bg-overlay pl-7 pr-6 text-[11px] font-mono text-ink-3 outline-none transition-colors hover:border-line-2 hover:text-ink focus:border-accent-line cursor-pointer"
            >
              <option value="desktop">Desktop</option>
              <option value="tablet">Tablet</option>
              <option value="mobile">Mobile</option>
            </select>
            <ChevronDown className="pointer-events-none absolute right-1.5 w-3 h-3 text-ink-4" />
          </div>

          <button
            type="button"
            onClick={() => {
              if (!localPreviewAvailable || localPreviewState.status === 'ready' || activeTabIsExternal) {
                reloadActiveTab();
                if (!localPreviewAvailable) onDismissError();
              } else {
                onStartLocalPreview?.();
              }
            }}
            title={!localPreviewAvailable || localPreviewState.status === 'ready' || activeTabIsExternal ? 'Reload Preview' : 'Run Local Project'}
            disabled={localPreviewAvailable && localPreviewState.status === 'starting' && !activeTabIsExternal}
            className="rounded-lg border border-line p-1.5 text-ink-4 transition-colors hover:border-line-2 hover:text-ink cursor-pointer"
          >
            {!localPreviewAvailable || localPreviewState.status === 'ready' || activeTabIsExternal
              ? <RefreshCw className="w-3.5 h-3.5" />
              : <Play className="w-3.5 h-3.5" />}
          </button>
          {localPreviewAvailable && (localPreviewState.status === 'ready' || localPreviewState.status === 'starting') && (
            <button
              type="button"
              onClick={onStopLocalPreview}
              title={localPreviewState.status === 'starting'
                ? 'Cancel project startup'
                : localPreviewState.owned === false ? 'Detach external server (left running)' : 'Stop owned local project'}
              aria-label={localPreviewState.status === 'starting'
                ? 'Cancel project startup'
                : localPreviewState.owned === false ? 'Detach external server' : 'Stop local project'}
              className="rounded-lg border border-line p-1.5 text-ink-4 transition-colors hover:border-danger/40 hover:text-danger cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onToggleFullscreen}
            title={fullscreen ? 'Exit full screen (Esc)' : 'Full screen preview'}
            aria-pressed={fullscreen}
            className="rounded-lg border border-line p-1.5 text-ink-4 transition-colors hover:border-line-2 hover:text-ink cursor-pointer"
          >
            {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Close preview"
              aria-label="Close preview"
              className="rounded-lg border border-line p-1.5 text-ink-4 transition-colors hover:border-line-2 hover:text-ink cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Runtime Error Bar */}
      {runtimeError && (
        <div className="shrink-0 flex items-start gap-2 border-b border-danger/30 bg-danger/[.08] px-3 py-2">
          <AlertTriangle className="w-3.5 h-3.5 text-danger mt-0.5 shrink-0" />
          <code className="flex-1 text-[11px] text-danger font-mono break-all">{runtimeError}</code>
          <button
            type="button"
            onClick={onDismissError}
            className="text-danger hover:text-danger cursor-pointer"
            aria-label="Dismiss error"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Preview Container */}
      <div
        ref={previewStageRef}
        className="relative flex-1 min-h-0 min-w-0 overflow-hidden flex justify-center bg-[repeating-linear-gradient(45deg,var(--bg)_0,var(--bg)_10px,var(--bg-2)_10px,var(--bg-2)_20px)]"
      >
        {/* Keep mounted iframes per tab (external tabs always render, local/static tabs render when ready)
            so tab state, scroll position, and forms survive tab switching. */}
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          const tabIsExternal = isExternalTabUrl(tab.url, projectUrl, projectPort);
          if (tabIsExternal) {
            return (
              <div key={tab.id} className={isActive ? 'flex h-full w-full justify-center' : 'hidden'}>
                <PreviewIframe
                  mode="external"
                  isActive={isActive}
                  reloadKey={`ext:${tab.id}:${tab.reload}:${effectiveReloadKey}`}
                  url={tab.url}
                  frameRef={(node) => setTabFrameRef(tab.id, node, isActive)}
                />
              </div>
            );
          }
          if (renderLocalFrames) {
            return (
              <div key={tab.id} className={isActive ? 'flex h-full w-full justify-center' : 'hidden'}>
                <PreviewIframe
                  mode="local"
                  isActive={isActive}
                  reloadKey={`local:${tab.id}:${tab.reload}:${effectiveReloadKey}`}
                  url={tab.url && isHttpUrl(tab.url) ? tab.url : localPreviewState.url}
                  frameRef={(node) => setTabFrameRef(tab.id, node, isActive)}
                  onFramePaint={isActive ? onFramePaint : undefined}
                />
              </div>
            );
          }
          if (renderStaticFrames && document) {
            return (
              <div key={tab.id} className={isActive ? 'flex h-full w-full justify-center' : 'hidden'}>
                <PreviewIframe
                  mode="static"
                  isActive={isActive}
                  reloadKey={`static:${tab.id}:${tab.reload}:${effectiveReloadKey}`}
                  srcDocHtml={document.html}
                  frameRef={(node) => setTabFrameRef(tab.id, node, isActive)}
                />
              </div>
            );
          }
          return null;
        })}

        {!activeTabIsExternal && localPreviewAvailable && localPreviewState.status !== 'ready' && safePreviewProjects.length > 0 ? (
          <div className="w-full max-w-xl self-center px-6 py-8">
            <div className="flex items-center gap-2 text-sm text-ink font-medium">
              <FolderOpen className="w-4 h-4 text-accent" />
              Choose a folder to preview
            </div>
            <p className="mt-2 text-xs text-ink-4">
              {safePreviewProjects[0]?.kind === 'static'
                ? 'Choose the nested static website folder to serve through ShadRox.'
                : 'More than one runnable app was found in this workspace.'}
            </p>
            <div className="mt-4 space-y-2">
              {safePreviewProjects.map((project) => {
                const missingDeps = project.kind === 'node' && Array.isArray(project.missingDependencies)
                  ? project.missingDependencies
                  : [];
                return (
                <button
                  key={`${project.kind}:${project.projectPath}`}
                  type="button"
                  onClick={() => onChoosePreviewProject?.(project)}
                  className="w-full rounded-xl border border-line bg-overlay p-3 text-left transition-colors hover:border-accent-line hover:bg-overlay cursor-pointer"
                >
                  <span className="block text-xs text-ink font-mono">{project.projectPath}</span>
                  {project.kind === 'node' ? (
                    <>
                      <span className="mt-1 block text-[11px] text-ink-3">
                        {project.packageManager} run {project.scriptName} · {project.scriptCommand}
                      </span>
                      <span className="mt-1 block text-[10px] text-ink-4">
                        {missingDeps.length > 0
                          ? `${missingDeps.length} dependency package(s) will be installed when it starts`
                          : 'Dependencies appear to be installed'}
                      </span>
                    </>
                  ) : (
                    <span className="mt-1 block text-[11px] text-ink-3">Static website · served locally without running a project script</span>
                  )}
                </button>
                );
              })}
            </div>
            <button type="button" onClick={onCancelProjectSelection} className="mt-3 text-[11px] text-ink-4 hover:text-ink">Cancel</button>
          </div>
        ) : !activeTabIsExternal && localPreviewAvailable && localPreviewState.status === 'starting' ? (
          <div className="self-center px-6 py-8 text-center">
            <Loader2 className="w-6 h-6 text-accent mx-auto animate-spin" />
            <p className="mt-3 text-xs text-ink-3 font-medium">Starting project inside ShadRox...</p>
            <p className="mt-1 max-w-xl text-[11px] text-ink-4">
              {previewStartMessage || 'Installing dependencies if needed, then launching its local server'}
            </p>
          </div>
        ) : !activeTabIsExternal && localPreviewAvailable && localPreviewState.status !== 'ready' ? (
          <div className="max-w-md self-center px-6 py-8 text-center">
            <Play className="w-5 h-5 text-accent mx-auto" />
            <p className="mt-3 text-xs text-ink-2 font-medium">
              {localPreviewState.status === 'error' ? 'Preview failed to start' : 'Run this project locally in ShadRox'}
            </p>
            <p className="mt-2 text-[11px] text-ink-4">
              {localPreviewState.status === 'error'
                ? 'The project server reported the error below. Fix it in the code and run the preview again.'
                : 'ShadRox starts the project server automatically and installs any missing dependencies before it runs.'}
            </p>
            {localPreviewState.status === 'error' && (
              <pre className="mt-3 rounded-xl border border-danger/30 bg-danger/[.06] p-3 text-left font-mono text-[11px] leading-relaxed text-danger whitespace-pre-wrap break-words">
                {localPreviewState.message}
              </pre>
            )}
            <button
              type="button"
              onClick={onStartLocalPreview}
              className="mt-4 inline-flex items-center gap-2 rounded-xl border border-accent-line bg-accent-soft px-3 py-2 text-xs text-accent transition-colors hover:bg-accent-soft cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Run project
            </button>
          </div>
        ) : !activeTabIsExternal && !localPreviewAvailable && bundleError ? (
          <div className="w-full max-w-2xl self-center px-6 py-8">
            <div className="flex items-center gap-2 text-danger">
              <AlertTriangle className="w-4 h-4" />
              <span className="text-xs font-semibold">Build Error</span>
            </div>
            <pre className="mt-3 rounded-xl border border-danger/30 bg-danger/[.06] p-3 font-mono text-[11px] leading-relaxed text-danger whitespace-pre-wrap break-words">
              {bundleError}
            </pre>
            <p className="mt-3 text-[11px] text-ink-4">
              Fix the reported build issue in the code editor, then retry the preview.
            </p>
          </div>
        ) : !activeTabIsExternal && !localPreviewAvailable && !document && isBundling ? (
          <div className="self-center px-6 py-8 text-center">
            <Loader2 className="w-6 h-6 text-accent mx-auto animate-spin" />
            <p className="mt-3 text-xs text-ink-3 font-medium">Preparing one-click preview...</p>
            <p className="mt-1 text-[11px] text-ink-4">Compiling project & resolving browser dependencies</p>
          </div>
        ) : !activeTabIsExternal && !localPreviewAvailable && !document ? (
          <div className="max-w-sm self-center px-6 py-8 text-center">
            <AlertTriangle className="w-5 h-5 text-ink-5 mx-auto" />
            <p className="mt-3 text-xs text-ink-3 leading-relaxed">{capabilityMessage}</p>
          </div>
        ) : null}
      </div>
    </div>
  );

  // No workspace id means no backend companion exists: keep the original
  // single-preview tree exactly as it was. Runtime detection is also skipped
  // until a preview run is actually engaged; mounting it on every folder open
  // was a measurable part of the startup stall.
  if (!workspaceId || !backendEnabled) return previewSurface;

  return (
    <div
      className={`flex-1 min-h-0 bg-base ${
        backendAvailable
          ? 'grid grid-cols-1 grid-rows-[minmax(0,1fr)_minmax(0,1fr)] lg:grid-cols-2 lg:grid-rows-1'
          : 'flex flex-col'
      }`}
    >
      <div className="flex-1 min-h-0 min-w-0 flex flex-col">
        {backendAvailable && (
          <div className="flex h-7 shrink-0 items-center gap-1.5 border-b border-line bg-base px-3 text-[10px] font-semibold uppercase tracking-wider text-ink-4">
            <Laptop className="w-3 h-3" aria-hidden="true" />
            Frontend
          </div>
        )}
        {previewSurface}
      </div>
      {/* Kept mounted so runtime detection keeps running, but hidden until a
          backend plan exists — otherwise the empty placeholder bar eats space. */}
      <div
        className={`min-w-0 ${
          backendAvailable
            ? 'min-h-0 flex flex-col border-t border-line lg:border-l lg:border-t-0'
            : 'hidden'
        }`}
      >
        <BackendPreview
          key={workspaceId}
          workspaceId={workspaceId}
          onRevealSource={onRevealSource}
          onAvailabilityChange={setBackendAvailable}
        />
      </div>
    </div>
  );
});
