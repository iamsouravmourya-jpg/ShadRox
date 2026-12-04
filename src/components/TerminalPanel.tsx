import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import { ChevronDown, ChevronUp, Columns, Eraser, Plus, RotateCcw, Rows, Search, X } from 'lucide-react';
import type { ShadRoxDesktopAPI, TerminalOutput } from '../lib/desktop';
import { subscribeTheme, terminalPalette } from '../lib/theme';
import {
  MAX_TERMINAL_SESSIONS,
  activeTerminalSession,
  createTerminalSessions,
  recallWorkspaceSessions,
  rememberWorkspaceSessions,
  terminalSessionsReducer
} from '../lib/terminal/sessions';
import type { PaneLayout, PaneNode } from '../lib/terminal/panes';
import {
  createInitialLayout,
  nearestKey,
  paneCount,
  paneSessionKeys,
  removePane,
  setRatioDeep,
  splitPane
} from '../lib/terminal/panes';
import type { TerminalSession, TerminalSessionStatus } from '../lib/terminal/sessions';
import {
  appendTerminalTranscript,
  dropTerminalTranscript,
  takeTerminalTranscript,
  terminalTranscriptKey
} from '../lib/terminal/ringBuffer';
import {
  HUNG_THRESHOLD_CHOICES,
  readHungThresholdSetting,
  terminalStateManager,
  writeHungThresholdSetting
} from '../lib/terminal/state';
import {
  formatInjectionOutcome,
  injectStdinWithApproval,
  setTerminalDockMounted
} from '../lib/terminal/injectStdin';
import { formatCommandFailureLine } from '../lib/autoFix';
import {
  TERMINAL_MIN_HEIGHT,
  clampTerminalHeight,
  readTerminalHeight,
  terminalHeightFromDrag,
  terminalHeightFromKey,
  writeTerminalHeight
} from '../lib/terminal/dockHeight';
import { formatTerminalDockEvent, isSafeCommandLine, setTerminalRunRouter, subscribeTerminalDockEvents } from '../lib/terminal/echoChannel';
import type { TerminalDockEvent } from '../lib/terminal/echoChannel';

/**
 * Renderer-side write pacing for the pty stream.
 *
 * xterm's internal write buffer is unbounded: under a heavy build (npm install
 * logs) IPC chunks arrive faster than they parse, the buffer grows without
 * limit and the whole dock — typing included — freezes. This queue keeps at
 * most MAX_TERMINAL_WRITE_QUEUE_BYTES pending, writes one coalesced batch at a
 * time and only starts the next batch from the previous write's callback, so
 * the event loop (keyboard, IPC, painting) always gets a turn. A tiny write
 * arriving on an idle queue — an interactive prompt — is written synchronously
 * and never waits behind a timer or a batch. If a producer outruns even that,
 * the OLDEST queued bytes are dropped (scrollback is bounded anyway) and a
 * visible marker reports how much was skipped; nothing is dropped silently.
 *
 * Written in plain JS syntax (types live in the callers) so the regression
 * tests can extract and evaluate it without a DOM, like main.test.cjs does.
 */
export const MAX_TERMINAL_WRITE_QUEUE_BYTES = 512 * 1024;
export const TERMINAL_WRITE_BATCH_BYTES = 64 * 1024;
/** The transcript ring scans each push per line; keep pushes small so a coalesced burst stays cheap. */
const TRANSCRIPT_RECORD_SLICE = 4096;

export function createTerminalWriteQueue(options) {
  const write = options.write;
  const record = options.record || (() => {});
  const onExit = options.onExit || (() => {});
  const schedule = options.schedule || ((fn) => setTimeout(fn, 0));
  const maxQueueBytes = options.maxQueueBytes ?? MAX_TERMINAL_WRITE_QUEUE_BYTES;
  const batchBytes = options.batchBytes ?? TERMINAL_WRITE_BATCH_BYTES;
  const queue = [];
  let queuedBytes = 0;
  let droppedBytes = 0;
  let inFlight = false;
  let exitAfterWrite = null;
  let disposed = false;

  const finishWrite = () => {
    inFlight = false;
    if (exitAfterWrite) {
      const exit = exitAfterWrite;
      exitAfterWrite = null;
      if (!disposed) onExit(exit.exitCode);
    }
    if (!disposed && queue.length > 0) schedule(drain);
  };

  const writeNow = (text) => {
    inFlight = true;
    record(text);
    write(text, finishWrite);
  };

  const drain = () => {
    if (disposed || inFlight || queue.length === 0) return;
    let text = '';
    if (droppedBytes > 0) {
      text += `\r\n\x1b[90m[shadrox] skipped ${droppedBytes} bytes of output to keep the terminal responsive\x1b[0m\r\n`;
      droppedBytes = 0;
    }
    while (queue.length > 0 && typeof queue[0] === 'string' && text.length < batchBytes) {
      const chunk = queue.shift();
      queuedBytes -= chunk.length;
      text += chunk;
    }
    if (queue.length > 0 && typeof queue[0] !== 'string') exitAfterWrite = queue.shift();
    if (text) { writeNow(text); return; }
    if (exitAfterWrite) {
      const exit = exitAfterWrite;
      exitAfterWrite = null;
      onExit(exit.exitCode);
    }
    if (queue.length > 0) schedule(drain);
  };

  return {
    push(data) {
      if (disposed || typeof data !== 'string' || data.length === 0) return;
      // Fast path: an idle queue writes immediately, so a prompt with no
      // trailing newline reaches the screen in the same turn it arrived.
      if (!inFlight && queue.length === 0) { writeNow(data); return; }
      queue.push(data);
      queuedBytes += data.length;
      while (queuedBytes > maxQueueBytes && queue.length > 1) {
        const oldest = queue.shift();
        if (typeof oldest === 'string') {
          queuedBytes -= oldest.length;
          droppedBytes += oldest.length;
        }
      }
    },
    pushExit(exitCode) {
      if (disposed) return;
      queue.push({ exitCode: exitCode ?? null });
      if (!inFlight) schedule(drain);
    },
    drain,
    stats() { return { queuedBytes, droppedBytes, items: queue.length, inFlight }; },
    clear() { queue.length = 0; queuedBytes = 0; droppedBytes = 0; exitAfterWrite = null; },
    dispose() { disposed = true; queue.length = 0; queuedBytes = 0; }
  };
}

interface TerminalSurfaceHandle {
  terminal: XTerm;
  search: SearchAddon;
  /** Prints text in the transcript without touching the shell. */
  echo(text: string): void;
  /** Types a command into the shell and acknowledges the actual PTY write. */
  run(command: string): Promise<boolean>;
  restart(): void;
  kill(): void;
  focus(): void;
  copySelection(): void;
  pasteClipboard(): void;
}

interface PanelKeyHandlers {
  cycle(delta: number): void;
  openFind(): void;
}

interface TerminalSurfaceProps {
  desktop: ShadRoxDesktopAPI;
  workspaceId: string;
  session: TerminalSession;
  active: boolean;
  onStatus(sessionKey: string, status: TerminalSessionStatus): void;
  onRegister(sessionKey: string, handle: TerminalSurfaceHandle | null): void;
  keyHandlers: React.RefObject<PanelKeyHandlers>;
}

function TerminalSurface({
  desktop,
  workspaceId,
  session,
  active,
  onStatus,
  onRegister,
  keyHandlers
}: TerminalSurfaceProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const transcriptKey = terminalTranscriptKey(workspaceId, session.key);
    let disposed = false;
    let ptySessionId: string | null = null;
    let resizeFrame = 0;
    let spawnSequence = 0;
    const pendingOutput: TerminalOutput[] = [];
    let pendingBytes = 0;
    // Output can start streaming before createTerminal resolves; keep that
    // window bounded too so a shell that floods at birth cannot grow it forever.
    const holdPending = (output: TerminalOutput) => {
      pendingOutput.push(output);
      if (output.type === 'data' && output.data) pendingBytes += output.data.length;
      while (pendingBytes > MAX_TERMINAL_WRITE_QUEUE_BYTES && pendingOutput.length > 1) {
        const oldest = pendingOutput.shift();
        if (oldest?.type === 'data' && oldest.data) pendingBytes -= oldest.data.length;
      }
    };

    const terminal = new XTerm({
      allowProposedApi: false,
      convertEol: true,
      cursorBlink: true,
      fontFamily: '"JetBrains Mono", Consolas, monospace',
      fontSize: 12,
      scrollback: 5000,
      theme: terminalPalette()
    });
    const fit = new FitAddon();
    const search = new SearchAddon({ highlightLimit: 500 });
    terminal.loadAddon(fit);
    terminal.loadAddon(search);
    terminal.loadAddon(new WebLinksAddon((event, uri) => {
      event.preventDefault();
      if (!desktop.openTerminalLink) return;
      void desktop.openTerminalLink(uri).catch(() => {
        terminal.write(`\r\n\x1b[31m[ShadRox refused to open that link]\x1b[0m\r\n`);
      });
    }));
    terminal.open(host);

    // xterm cannot read CSS variables, so theme changes push a concrete palette
    // into the live instance instead of recreating it (which would drop the pty).
    const unsubscribeTheme = subscribeTheme(() => {
      terminal.options.theme = terminalPalette();
    });

    const restored = takeTerminalTranscript(transcriptKey);
    if (restored) {
      terminal.write(restored);
      terminal.write('\x1b[90m[scrollback restored]\x1b[0m\r\n');
    }

    // The shell-integration parser is fed for STATE only (cwd, running command,
    // exit codes, silence). Its cleanText must never drive the display: it holds
    // back any trailing ESC fragment that lacks a BEL/ST terminator — including
    // complete CSI sequences like a colour reset or cursor move — until the NEXT
    // chunk arrives. An interactive prompt ("enter first digit: ", "Overwrite?
    // [y/N]") is exactly such a tail, and the next chunk never comes while the
    // program waits on stdin, so the prompt stayed invisible. xterm's own parser
    // handles those sequences correctly and silently consumes OSC 133/633/7, so
    // the raw pty bytes go straight to the screen and the transcript.
    const recordOutput = (text: string) => {
      if (disposed) return;
      terminalStateManager.feed(session.key, text);
      for (let offset = 0; offset < text.length; offset += TRANSCRIPT_RECORD_SLICE) {
        appendTerminalTranscript(transcriptKey, text.slice(offset, offset + TRANSCRIPT_RECORD_SLICE));
      }
    };

    const applyExit = (exitCode: number | null) => {
      if (disposed) return;
      const line = `\r\n\x1b[90m[process exited with code ${exitCode ?? 'unknown'}]\x1b[0m\r\n`;
      appendTerminalTranscript(transcriptKey, line);
      terminal.write(line);
      // The shell is gone: keep its id and every later keystroke is written to
      // a dead session, which prints an error line forever. Restart re-spawns.
      ptySessionId = null;
      onStatus(session.key, 'exited');
    };

    const writeQueue = createTerminalWriteQueue({
      write: (text: string, done: () => void) => {
        if (disposed) { done(); return; }
        terminal.write(text, done);
      },
      record: recordOutput,
      onExit: applyExit,
      schedule: (fn: () => void) => { window.setTimeout(fn, 0); }
    });

    // main keys its pty map by this tab's own id, so output can be matched early.
    const unsubscribe = desktop.onTerminalOutput((output) => {
      if (disposed || output.workspaceId !== workspaceId || output.sessionId !== session.key) return;
      if (!ptySessionId) {
        holdPending(output);
        return;
      }
      if (output.type === 'data' && output.data) writeQueue.push(output.data);
      else if (output.type === 'exit') writeQueue.pushExit(output.exitCode ?? null);
    });

    const input = terminal.onData((data) => {
      if (!ptySessionId || disposed) return;
      void desktop.writeTerminal(workspaceId, ptySessionId, data).catch((error) => {
        terminal.write(`\r\n\x1b[31m[terminal input failed: ${error instanceof Error ? error.message : String(error)}]\x1b[0m\r\n`);
      });
    });

    const fitAndResize = () => {
      if (disposed || host.clientWidth <= 0 || host.clientHeight <= 0) return;
      try {
        fit.fit();
        if (ptySessionId) void desktop.resizeTerminal(workspaceId, ptySessionId, terminal.cols, terminal.rows).catch(() => {});
      } catch {
        // xterm can briefly measure zero while its dock is opening or resizing.
      }
    };
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(fitAndResize);
    });
    observer.observe(host);

    const spawn = () => {
      const sequence = ++spawnSequence;
      onStatus(session.key, 'starting');
      void desktop.createTerminal(workspaceId, terminal.cols, terminal.rows, session.mode, session.key).then((created) => {
        if (disposed || sequence !== spawnSequence) {
          void desktop.closeTerminal(workspaceId, created.sessionId).catch(() => {});
          return;
        }
        ptySessionId = created.sessionId;
        onStatus(session.key, 'connected');
        terminal.write(`\x1b[32m${created.label}\x1b[0m · ${created.title}\r\n`);
        const waiting = pendingOutput.splice(0, pendingOutput.length);
        pendingBytes = 0;
        for (const output of waiting) {
          if (output.type === 'data' && output.data) writeQueue.push(output.data);
          else if (output.type === 'exit') writeQueue.pushExit(output.exitCode ?? null);
        }
        fitAndResize();
      }).catch((error) => {
        if (disposed || sequence !== spawnSequence) return;
        onStatus(session.key, 'failed');
        terminal.write(`\x1b[31mCould not start terminal: ${error instanceof Error ? error.message : String(error)}\x1b[0m\r\n`);
      });
    };
    spawn();

    terminal.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown' || !event.ctrlKey || event.altKey) return true;
      if (event.shiftKey && event.code === 'KeyC') {
        handle.copySelection();
        return false;
      }
      if (event.shiftKey && event.code === 'KeyV') {
        handle.pasteClipboard();
        return false;
      }
      if (event.code === 'Tab') {
        keyHandlers.current?.cycle(event.shiftKey ? -1 : 1);
        return false;
      }
      if (event.code === 'KeyF') {
        keyHandlers.current?.openFind();
        return false;
      }
      return true;
    });

    // Right-click pastes; when text is selected it copies instead, so the gesture
    // never silently replaces a selection the user was about to copy.
    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      if (terminal.hasSelection()) handle.copySelection();
      else handle.pasteClipboard();
    };
    host.addEventListener('contextmenu', onContextMenu);

    const copySelection = () => {
      const text = terminal.getSelection();
      if (!text) return;
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
        return;
      }
      fallbackCopy(text);
    };

    const pasteClipboard = () => {
      if (!navigator.clipboard?.readText) return;
      void navigator.clipboard.readText().then((text) => {
        if (text) terminal.paste(text);
      }).catch(() => {
        terminal.write('\r\n\x1b[31m[clipboard is unavailable]\x1b[0m\r\n');
      });
    };

    const restart = () => {
      const previous = ptySessionId;
      ptySessionId = null;
      spawnSequence += 1;
      terminal.reset();
      terminalStateManager.resetSession(session.key);
      // The old shell's queued output must not print into the new one.
      writeQueue.clear();
      pendingOutput.length = 0;
      pendingBytes = 0;
      dropTerminalTranscript(transcriptKey);
      // Reset first, then respawn: create is idempotent per tab key, so the old
      // shell has to be gone before the same key can mean a new one.
      void (previous ? desktop.closeTerminal(workspaceId, previous) : Promise.resolve())
        .catch(() => {})
        .then(() => {
          if (!disposed) spawn();
        });
    };

    const kill = () => {
      const previous = ptySessionId;
      ptySessionId = null;
      spawnSequence += 1;
      terminalStateManager.dropSession(session.key);
      dropTerminalTranscript(transcriptKey);
      if (previous) void desktop.closeTerminal(workspaceId, previous).catch(() => {});
    };

    const handle: TerminalSurfaceHandle = {
      terminal,
      search,
      echo(text) {
        appendTerminalTranscript(transcriptKey, text);
        terminal.write(text);
      },
      async run(command) {
        const targetSessionId = ptySessionId;
        if (!targetSessionId || disposed) return false;
        try {
          await desktop.writeTerminal(workspaceId, targetSessionId, `${command}\r`);
          return true;
        } catch {
          return false;
        }
      },
      restart,
      kill,
      focus() {
        if (activeRef.current) terminal.focus();
      },
      copySelection,
      pasteClipboard
    };
    onRegister(session.key, handle);
    if (active) terminal.focus();

    return () => {
      disposed = true;
      spawnSequence += 1;
      cancelAnimationFrame(resizeFrame);
      observer.disconnect();
      unsubscribe();
      unsubscribeTheme();
      input.dispose();
      writeQueue.dispose();
      host.removeEventListener('contextmenu', onContextMenu);
      // The shell itself stays alive while only the dock is hidden, so switching
      // back reattaches to the same session; a closed tab was killed by kill().
      onRegister(session.key, null);
      terminal.dispose();
    };
  }, [desktop, workspaceId, session.key, session.mode, onStatus, onRegister, keyHandlers]);

  useEffect(() => {
    if (active) hostRef.current?.querySelector('textarea')?.focus();
  }, [active]);

  return (
    <div
      ref={hostRef}
      className="absolute inset-0 px-2 py-1"
      aria-hidden={!active}
      style={{ opacity: active ? 1 : 0, pointerEvents: active ? 'auto' : 'none' }}
    />
  );
}

function fallbackCopy(text: string): void {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  try {
    document.execCommand('copy');
  } finally {
    document.body.removeChild(area);
  }
}

function createTabKey(): string {
  const random = globalThis.crypto;
  if (random?.randomUUID) return random.randomUUID();
  return `tab-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

const STATUS_TONE: Record<TerminalSessionStatus, string> = {
  starting: 'bg-warn',
  connected: 'bg-ok',
  exited: 'bg-ink-5',
  failed: 'bg-danger'
};

const STATUS_LABEL: Record<TerminalSessionStatus, string> = {
  starting: 'Starting',
  connected: 'Connected',
  exited: 'Exited',
  failed: 'Unavailable'
};

interface TerminalPanelProps {
  desktop: ShadRoxDesktopAPI;
  workspaceId: string;
  workspaceName: string;
  onClose: () => void;
  embeddedInDock?: boolean;
}

export function TerminalPanel({ desktop, workspaceId, workspaceName, onClose, embeddedInDock = false }: TerminalPanelProps) {
  const [sessionsState, dispatch] = useReducerCompat(workspaceId);
  const containerRef = useRef<HTMLElement>(null);
  const surfacesRef = useRef(new Map<string, TerminalSurfaceHandle>());
  const [height, setHeight] = useState(() => readTerminalHeight(getStorage(), window.innerHeight));
  const [isFindOpen, setIsFindOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [findResult, setFindResult] = useState({ index: -1, count: 0 });
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<{ pointerId: number; startY: number; startHeight: number } | null>(null);
  const heightRef = useRef(height);
  heightRef.current = height;

  // Split pane layout: sits on top of the session list. The first session starts
  // as a single pane; splitting adds a sibling and the tree grows from there.
  const [paneLayout, setPaneLayout] = useState<PaneLayout | null>(null);
  const paneLayoutRef = useRef<PaneLayout | null>(null);
  paneLayoutRef.current = paneLayout;

  // Initialise the pane layout once a first session exists.
  useEffect(() => {
    if (paneLayout || sessionsState.sessions.length === 0) return;
    setPaneLayout(createInitialLayout(sessionsState.sessions[0].key));
  }, [paneLayout, sessionsState.sessions]);

  // When a session is closed, also remove its pane. When the layout empties,
  // reset so the next "new terminal" starts fresh.
  useEffect(() => {
    if (!paneLayout) return;
    const liveKeys = new Set(sessionsState.sessions.map((s) => s.key));
    const paneKeys = new Set(paneSessionKeys(paneLayout.root));
    let changed = false;
    for (const key of paneKeys) {
      if (!liveKeys.has(key)) {
        const next = removePane(paneLayout.root, key);
        if (next === null) {
          setPaneLayout(null);
        } else {
          const fallback = nearestKey(paneLayout.root, key);
          setPaneLayout({ root: next, activeKey: paneLayout.activeKey === key ? fallback : paneLayout.activeKey });
        }
        changed = true;
        break;
      }
    }
    if (!changed && paneLayout.activeKey && !liveKeys.has(paneLayout.activeKey)) {
      const fallback = nearestKey(paneLayout.root, paneLayout.activeKey);
      setPaneLayout({ ...paneLayout, activeKey: fallback });
    }
  }, [sessionsState.sessions]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = activeTerminalSession(sessionsState);
  const activeHandle = active ? surfacesRef.current.get(active.key) ?? null : null;

  const registerSurface = useCallback((sessionKey: string, handle: TerminalSurfaceHandle | null) => {
    if (handle) surfacesRef.current.set(sessionKey, handle);
    else surfacesRef.current.delete(sessionKey);
  }, []);

  const setStatus = useCallback((sessionKey: string, status: TerminalSessionStatus) => {
    dispatch({ type: 'status', key: sessionKey, status });
  }, [dispatch]);

  const keyHandlers = useRef<PanelKeyHandlers>({
    cycle: (delta) => dispatch({ type: 'cycle', delta }),
    openFind: () => {
      setIsFindOpen(true);
      requestAnimationFrame(() => findInputRef.current?.focus());
    }
  });

  useEffect(() => {
    terminalStateManager.setActiveSession(active?.key ?? null);
  }, [active?.key]);

  // ── hung watch ──────────────────────────────────────────────────────────────
  // Silence drives the countdown; revisions refresh output and lifecycle state.
  const [hungThresholdSeconds, setHungThresholdSeconds] = useState(() => readHungThresholdSetting(getStorage()));
  const [quietTick, setQuietTick] = useState(0);
  const observedRevisionRef = useRef(0);
  const [hungNotice, setHungNotice] = useState<string | null>(null);
  const [answerDraft, setAnswerDraft] = useState('');
  const [isAnswerOpen, setIsAnswerOpen] = useState(false);
  const answerInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    terminalStateManager.setHungThresholdSeconds(hungThresholdSeconds);
    writeHungThresholdSetting(getStorage(), hungThresholdSeconds);
  }, [hungThresholdSeconds]);

  // Refresh after exit too, so an answered prompt cannot leave a stale panel.
  useEffect(() => {
    observedRevisionRef.current = terminalStateManager.getRevision(active?.key ?? null);
  }, [active?.key]);

  useEffect(() => {
    const id = window.setInterval(() => {
      const sessionKey = active?.key ?? null;
      const revision = terminalStateManager.getRevision(sessionKey);
      const changed = revision !== observedRevisionRef.current;
      observedRevisionRef.current = revision;
      if (changed || terminalStateManager.getSummaryFor(sessionKey).isExecuting) setQuietTick((tick) => tick + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [active?.key]);

  // Injection travels through the echo channel, which needs this panel mounted to
  // reach a PTY. Announcing that lets `injectStdinWithApproval` refuse instead of
  // queueing an approved answer for a shell that no longer exists.
  useEffect(() => {
    setTerminalDockMounted(true);
    return () => setTerminalDockMounted(false);
  }, []);

  const summary = terminalStateManager.getSummaryFor(active?.key ?? null);

  useEffect(() => {
    const sessionKey = active?.key ?? null;
    if (!sessionKey) {
      setHungNotice((current) => (current === null ? current : null));
      return;
    }
    const live = terminalStateManager.getSummaryFor(sessionKey);
    if (!live.isHung) {
      // Output resumed or the command exited: the notice is gone, and the next
      // silent run gets its own.
      setHungNotice((current) => (current === null ? current : null));
      setIsAnswerOpen((open) => (live.isExecuting ? open : false));
      return;
    }
    if (!terminalStateManager.consumeHungNotice(sessionKey)) return;
    const message = `no output for ${live.hungSeconds}s while running ${live.activeCommand ?? 'a command'}`;
    surfacesRef.current.get(sessionKey)?.echo(`\r\n\x1b[38;5;245m[shadrox] ${message}\x1b[0m\r\n`);
    setHungNotice(message);
  }, [quietTick, active?.key]);

  const failure = summary.lastFailure && summary.lastFailure.class !== 'none' ? summary.lastFailure : null;
  const thresholdOptions = Array.from(new Set<number>([hungThresholdSeconds, ...HUNG_THRESHOLD_CHOICES])).sort((a, b) => a - b);

  /** Answer an interactive prompt through the approval gate; there is no other path. */
  const sendPromptAnswer = async () => {
    const session = active;
    if (!session) return;
    const text = answerDraft;
    setAnswerDraft('');
    setIsAnswerOpen(false);
    const outcome = await injectStdinWithApproval(session.key, text, { label: session.name, source: 'user' });
    setQuietTick((tick) => tick + 1);
    const surface = surfacesRef.current.get(session.key);
    surface?.echo(formatInjectionOutcome(outcome));
    surface?.focus();
  };

  useEffect(() => {
    rememberWorkspaceSessions(workspaceId, sessionsState.sessions);
  }, [workspaceId, sessionsState.sessions]);

  useEffect(() => {
    if (!isFindOpen) return;
    findInputRef.current?.focus();
  }, [isFindOpen, active?.key]);

  // Ctrl+F from inside the terminal dock (the find bar itself, header, or xterm surface).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (event.code !== 'KeyF') return;
      const container = containerRef.current;
      const target = event.target instanceof Node ? event.target : null;
      const activeEl = document.activeElement;
      const insideTerminal = Boolean(
        container && ((target && container.contains(target)) || (activeEl && container.contains(activeEl)))
      );
      if (!insideTerminal) return;
      if (event.target instanceof HTMLElement && event.target.tagName === 'INPUT') return;
      event.preventDefault();
      keyHandlers.current.openFind();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  useEffect(() => {
    // Approved stdin goes only to the session it was approved for. Falling back
    // to whichever tab happens to be active would type a "y" into an idle shell.
    setTerminalRunRouter(async (event) => {
      const target = event.sessionKey ? surfacesRef.current.get(event.sessionKey) ?? null : null;
      if (!target || !isSafeCommandLine(event.command)) return false;
      return target.run(event.command);
    });
    const unsubscribe = subscribeTerminalDockEvents((event) => routeDockEvent(event, surfacesRef.current, active?.key ?? null));
    return () => {
      unsubscribe();
      setTerminalRunRouter(null);
    };
  }, [active?.key]);

  const activeSearch = activeHandle?.search;
  useEffect(() => {
    if (!activeSearch) return;
    const subscription = activeSearch.onDidChangeResults((result) => setFindResult({
      index: result.resultIndex,
      count: result.resultCount
    }));
    return () => subscription.dispose();
  }, [activeSearch]);

  useEffect(() => {
    if (!activeHandle) return;
    if (!query) {
      activeHandle.search.clearDecorations();
      setFindResult({ index: -1, count: 0 });
      return;
    }
    activeHandle.search.findNext(query, { incremental: true, ...SEARCH_OPTIONS });
  }, [query, activeHandle]);

  const closeSession = (sessionKey: string) => {
    surfacesRef.current.get(sessionKey)?.kill();
    if (sessionKey === renamingKey) setRenamingKey(null);
    // Remove from the pane layout so the split collapses cleanly.
    const layout = paneLayoutRef.current;
    if (layout) {
      const next = removePane(layout.root, sessionKey);
      if (next === null) setPaneLayout(null);
      else {
        const fallback = nearestKey(layout.root, sessionKey);
        setPaneLayout({ root: next, activeKey: layout.activeKey === sessionKey ? fallback : layout.activeKey });
      }
    }
    dispatch({ type: 'close', key: sessionKey });
  };

  const handleSplit = (orientation: 'horizontal' | 'vertical') => {
    if (!paneLayout || sessionsState.sessions.length >= MAX_TERMINAL_SESSIONS) return;
    const targetKey = paneLayout.activeKey ?? paneSessionKeys(paneLayout.root)[0];
    if (!targetKey) return;
    const newKey = createTabKey();
    dispatch({ type: 'add', key: newKey, mode: 'system' });
    setPaneLayout({
      root: splitPane(paneLayout.root, targetKey, newKey, orientation),
      activeKey: newKey
    });
  };

  const focusPane = (sessionKey: string) => {
    dispatch({ type: 'activate', key: sessionKey });
    setPaneLayout((prev) => prev ? { ...prev, activeKey: sessionKey } : prev);
    surfacesRef.current.get(sessionKey)?.focus();
  };

  const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = { pointerId: event.pointerId, startY: event.clientY, startHeight: heightRef.current };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setHeight(terminalHeightFromDrag(drag.startHeight, event.clientY - drag.startY, window.innerHeight));
  };
  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    writeTerminalHeight(getStorage(), heightRef.current);
  };

  const statusKey = active?.status ?? 'failed';

  /**
   * Renders the pane tree. A leaf gets its own flex cell with a focused border;
   * a split divides into two children by the stored ratio. Each leaf mounts its
   * own TerminalSurface, but only the focused pane passes `active={true}` so the
   * xterm instance in the background panes still receives output (they overlap
   * within their own cell, not across the whole dock).
   */
  const renderPaneNode = (node: PaneNode, activeKey: string | null): React.ReactNode => {
    if (node.type === 'leaf') {
      const session = sessionsState.sessions.find((s) => s.key === node.sessionKey);
      if (!session) return null;
      const isActive = node.sessionKey === activeKey;
      return (
        <div
          key={node.sessionKey}
          className={`relative min-w-0 min-h-0 flex-1 ${isActive ? '' : 'opacity-90'} ${paneCount(paneLayout!.root) > 1 ? 'border-r border-line last:border-r-0' : ''}`}
          onMouseDown={() => { if (!isActive) focusPane(node.sessionKey); }}
        >
          <TerminalSurface
            key={session.key}
            desktop={desktop}
            workspaceId={workspaceId}
            session={session}
            active={isActive}
            onStatus={setStatus}
            onRegister={registerSurface}
            keyHandlers={keyHandlers}
          />
          {/* Close-pane button for split views */}
          {paneCount(paneLayout!.root) > 1 && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); closeSession(node.sessionKey); }}
              className="absolute right-1 top-1 z-10 rounded bg-base/60 p-0.5 text-ink-4 hover:text-ink"
              title="Close this pane"
              aria-label="Close pane"
            >
              <X className="h-2.5 w-2.5" />
            </button>
          )}
        </div>
      );
    }
    // Split node
    const flex = node.orientation === 'horizontal' ? 'flex-row' : 'flex-col';
    const firstSize = `${Math.round(node.ratio * 100)}%`;
    const secondSize = `${Math.round((1 - node.ratio) * 100)}%`;
    return (
      <div key={`split-${node.first.type}-${node.second.type}`} className={`flex min-w-0 min-h-0 flex-1 ${flex}`}>
        <div className="min-w-0 min-h-0" style={{ flexBasis: firstSize, flexGrow: 0, flexShrink: 0 }}>
          {renderPaneNode(node.first, activeKey)}
        </div>
        <div
          className="shrink-0 bg-overlay hover:bg-ok/30 transition-colors"
          style={node.orientation === 'horizontal' ? { width: 3, cursor: 'col-resize' } : { height: 3, cursor: 'row-resize' }}
          onPointerDown={(e) => {
            e.preventDefault();
            const parent = e.currentTarget.parentElement;
            if (!parent) return;
            const startCoord = node.orientation === 'horizontal' ? e.clientX : e.clientY;
            const startRatio = node.ratio;
            const move = (ev: PointerEvent) => {
              const rect = parent.getBoundingClientRect();
              const total = node.orientation === 'horizontal' ? rect.width : rect.height;
              const delta = (node.orientation === 'horizontal' ? ev.clientX : ev.clientY) - startCoord;
              const next = Math.max(0.1, Math.min(0.9, startRatio + delta / total));
              setPaneLayout((prev) => prev ? { ...prev, root: setRatioDeep(prev.root, node, next) } : prev);
            };
            const up = () => {
              window.removeEventListener('pointermove', move);
              window.removeEventListener('pointerup', up);
            };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
          }}
        />
        <div className="min-w-0 min-h-0" style={{ flexBasis: secondSize, flexGrow: 0, flexShrink: 0 }}>
          {renderPaneNode(node.second, activeKey)}
        </div>
      </div>
    );
  };

  return (
    <section
      ref={containerRef}
      className={embeddedInDock ? 'flex h-full min-h-0 flex-1 flex-col bg-base' : 'flex min-h-0 shrink-0 flex-col border-line bg-base'}
      style={embeddedInDock ? undefined : { height }}
      aria-label="Terminal"
    >
      {!embeddedInDock && (
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize terminal"
        aria-valuenow={height}
        aria-valuemin={TERMINAL_MIN_HEIGHT}
        tabIndex={0}
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={(event) => {
          if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          setHeight(terminalHeightFromKey(heightRef.current, event.key, window.innerHeight));
          writeTerminalHeight(getStorage(), heightRef.current);
        }}
        className="group h-1.5 shrink-0 cursor-row-resize bg-overlay-2 hover:bg-ok/40 focus:bg-ok/60 focus:outline-none"
        title="Drag to resize the terminal"
      >
        <div className="flex h-full items-center justify-center opacity-0 group-hover:opacity-100">
          <ChevronUp className="h-2.5 w-2.5 text-ok" />
        </div>
      </div>
      )}

      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-line bg-base-2/95 px-2">
        <div role="tablist" aria-label="Terminal sessions" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {sessionsState.sessions.map((session) => {
            const isActive = session.key === sessionsState.activeKey;
            return (
              <div
                key={session.key}
                role="tab"
                aria-selected={isActive}
                className={`flex h-6 shrink-0 items-center gap-1 rounded border px-1.5 text-[10px] font-mono transition-colors ${
                  isActive
                    ? 'border-accent-line bg-accent-soft text-ink shadow-[inset_0_-2px_0_var(--accent-strong)]'
                    : 'border-line bg-overlay text-ink-4 hover:text-ink-3'
                }`}
                tabIndex={isActive ? 0 : -1}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowRight') dispatch({ type: 'cycle', delta: 1 });
                  if (event.key === 'ArrowLeft') dispatch({ type: 'cycle', delta: -1 });
                  if (event.key === 'Delete' || event.key === 'Backspace') closeSession(session.key);
                  if (event.key === 'F2') setRenamingKey(session.key);
                }}
                onDoubleClick={() => setRenamingKey(session.key)}
                onClick={() => dispatch({ type: 'activate', key: session.key })}
                title={`${session.name} · double-click to rename`}
              >
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${STATUS_TONE[session.status]}`} />
                {renamingKey === session.key ? (
                  <input
                    autoFocus
                    defaultValue={session.name}
                    maxLength={40}
                    aria-label="Terminal tab name"
                    className="w-24 rounded bg-base/50 px-1 text-[10px] text-ink outline outline-ok/40"
                    onClick={(event) => event.stopPropagation()}
                    onBlur={(event) => {
                      dispatch({ type: 'rename', key: session.key, name: event.currentTarget.value });
                      setRenamingKey(null);
                    }}
                    onKeyDown={(event) => {
                      event.stopPropagation();
                      if (event.key === 'Enter') event.currentTarget.blur();
                      if (event.key === 'Escape') setRenamingKey(null);
                    }}
                  />
                ) : (
                  <span className="max-w-[10rem] truncate">{session.name}</span>
                )}
                <button
                  type="button"
                  aria-label={`Close ${session.name}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    closeSession(session.key);
                  }}
                  className="shrink-0 rounded p-0.5 text-ink-5 hover:text-ink"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            aria-label="New terminal"
            title={sessionsState.sessions.length >= MAX_TERMINAL_SESSIONS ? 'Terminal tab limit reached' : 'New terminal'}
            disabled={sessionsState.sessions.length >= MAX_TERMINAL_SESSIONS}
            onClick={() => dispatch({ type: 'add', key: createTabKey(), mode: 'system' })}
            className="flex h-6 shrink-0 items-center gap-1 rounded border border-line px-1.5 text-[10px] text-ink-4 hover:text-ink disabled:opacity-40"
          >
            <Plus className="h-3 w-3" />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {active && terminalStateManager.getSessionState(active.key)?.cwd && (
            <span className="hidden truncate text-[10px] font-mono text-ink-3 sm:inline max-w-[14rem]" title={terminalStateManager.getSessionState(active.key)?.cwd}>
              {terminalStateManager.getSessionState(active.key)?.cwd}
            </span>
          )}
          {active && terminalStateManager.getSessionState(active.key)?.lastCommand?.exitCode !== null && terminalStateManager.getSessionState(active.key)?.lastCommand?.exitCode !== undefined && (
            <span className={`text-[10px] font-mono ${terminalStateManager.getSessionState(active.key)?.lastCommand?.exitCode === 0 ? 'text-ok' : 'text-danger'}`}>
              exit {terminalStateManager.getSessionState(active.key)?.lastCommand?.exitCode}
            </span>
          )}
          {summary.isExecuting && summary.isHung && (
            <span
              className="shrink-0 rounded border border-warn/40 bg-warn/10 px-1 text-[10px] font-mono text-warn"
              title={`Nothing printed for ${summary.hungSeconds}s (hung after ${summary.hungThresholdSeconds}s of silence)`}
            >
              quiet {summary.hungSeconds}s
            </span>
          )}
          {summary.isExecuting && !summary.isHung && summary.hungSeconds >= 2 && (
            <span
              className="shrink-0 text-[10px] font-mono text-ink-4"
              title={`${summary.secondsToHung}s of silence before ShadRox calls this hung`}
            >
              {summary.hungSeconds}s
            </span>
          )}
          {summary.isExecuting && summary.awaitingInput && !summary.isHung && (
            <span className="shrink-0 rounded border border-ok/30 px-1 text-[10px] font-mono text-ok" title="The running command has gone quiet; it may be waiting for an answer">
              awaiting input
            </span>
          )}
          <label
            className="hidden shrink-0 items-center gap-1 text-[10px] font-mono text-ink-4 lg:flex"
            title="Seconds of silence before a running command is called hung"
          >
            hung&gt;
            <select
              aria-label="Hung detection threshold in seconds"
              value={hungThresholdSeconds}
              onChange={(event) => setHungThresholdSeconds(Number(event.target.value))}
              className="h-5 rounded border border-line bg-base/40 px-1 text-[10px] text-ink-3 outline-none focus:border-ok/40"
            >
              {thresholdOptions.map((seconds) => (
                <option key={seconds} value={seconds}>
                  {seconds}s
                </option>
              ))}
            </select>
          </label>
          <span className="hidden truncate text-[10px] font-mono text-ink-5 sm:inline" title={workspaceName}>{workspaceName}</span>
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${STATUS_TONE[statusKey]}`} />
          <span className="shrink-0 text-[10px] font-mono uppercase tracking-wider text-ink-4">
            {active
              ? active.status === 'connected'
                ? (summary.isExecuting ? 'Running' : 'Ready')
                : STATUS_LABEL[active.status]
              : 'No session'}
          </span>
          <button
            type="button"
            onClick={() => {
              activeHandle?.terminal.clear();
              activeHandle?.focus();
            }}
            className="flex items-center gap-1 rounded p-1 text-[10px] text-ink-4 hover:text-ink"
            title="Clear terminal scrollback"
            aria-label="Clear terminal"
          >
            <Eraser className="h-3 w-3" />
            Clear
          </button>
          <button
            type="button"
            onClick={() => activeHandle?.restart()}
            className="flex items-center gap-1 rounded p-1 text-[10px] text-ink-4 hover:text-ink"
            title="Restart the active terminal session"
            aria-label="Restart terminal"
          >
            <RotateCcw className="h-3 w-3" />
            Restart
          </button>
          <button
            type="button"
            onClick={() => setIsFindOpen((open) => !open)}
            aria-label="Search in terminal"
            title="Search in terminal (Ctrl+F)"
            className={`rounded p-1 hover:text-ink ${isFindOpen ? 'text-ok' : 'text-ink-4'}`}
          >
            <Search className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleSplit('horizontal')}
            title="Split terminal vertically (side by side)"
            aria-label="Split terminal vertically"
            disabled={sessionsState.sessions.length >= MAX_TERMINAL_SESSIONS}
            className="rounded p-1 text-ink-4 hover:text-ink disabled:opacity-30"
          >
            <Columns className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleSplit('vertical')}
            title="Split terminal horizontally (stacked)"
            aria-label="Split terminal horizontally"
            disabled={sessionsState.sessions.length >= MAX_TERMINAL_SESSIONS}
            className="rounded p-1 text-ink-4 hover:text-ink disabled:opacity-30"
          >
            <Rows className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={onClose} className="p-1 text-ink-4 hover:text-ink" title="Close terminal" aria-label="Close terminal">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* One status row: the hung notice, why the last command failed, and the only
          way to answer an interactive prompt from here — always through the gate. */}
      {(hungNotice || failure || summary.isExecuting) && (
        <div className="flex h-7 shrink-0 items-center gap-3 overflow-hidden border-b border-line bg-base-2 px-2 text-[10px] font-mono">
          {hungNotice && (
            <span className="flex shrink-0 items-center gap-1 text-warn" role="status">
              <span className="h-1.5 w-1.5 rounded-full bg-warn" />
              {hungNotice}
            </span>
          )}
          {failure && (
            <span
              className="truncate text-danger"
              title={`${failure.explanation}\n\nTell the repair prompt:\n- ${failure.repairHints.join('\n- ')}`}
            >
              why: {formatCommandFailureLine(failure)}
            </span>
          )}
          {summary.isExecuting && (
            isAnswerOpen ? (
              <span className="ml-auto flex shrink-0 items-center gap-1">
                <input
                  ref={answerInputRef}
                  value={answerDraft}
                  maxLength={200}
                  aria-label="Text to type into the running command"
                  placeholder="answer, e.g. y"
                  onChange={(event) => setAnswerDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void sendPromptAnswer();
                    if (event.key === 'Escape') {
                      setIsAnswerOpen(false);
                      setAnswerDraft('');
                      activeHandle?.focus();
                    }
                  }}
                  className="h-5 w-52 rounded border border-line bg-base/50 px-1 text-[10px] text-ink-2 outline-none focus:border-ok/40"
                />
                <button
                  type="button"
                  disabled={!answerDraft.trim()}
                  onClick={() => void sendPromptAnswer()}
                  className="rounded border border-ok/30 px-1.5 py-0.5 text-ok hover:bg-ok/10 disabled:opacity-40"
                >
                  Send
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsAnswerOpen(false);
                    setAnswerDraft('');
                    activeHandle?.focus();
                  }}
                  className="rounded px-1.5 py-0.5 text-ink-3 hover:text-ink"
                >
                  Cancel
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setIsAnswerOpen(true);
                  requestAnimationFrame(() => answerInputRef.current?.focus());
                }}
                className="ml-auto shrink-0 rounded border border-line px-1.5 py-0.5 text-ink-3 hover:border-ok/30 hover:text-ok"
                title="Type an answer into the running command. ShadRox shows the exact bytes and asks first."
              >
                Send to prompt
              </button>
            )
          )}
        </div>
      )}

      {isFindOpen && (
        <div className="flex h-8 shrink-0 items-center gap-1 border-b border-line bg-base px-2">
          <input
            ref={findInputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setIsFindOpen(false);
                activeHandle?.focus();
                return;
              }
              if (event.key !== 'Enter' || !query) return;
              event.preventDefault();
              if (event.shiftKey) activeHandle?.search.findPrevious(query, SEARCH_OPTIONS);
              else activeHandle?.search.findNext(query, SEARCH_OPTIONS);
            }}
            placeholder="Find in terminal"
            aria-label="Find in terminal"
            className="h-6 min-w-0 flex-1 rounded border border-line bg-base/40 px-2 text-[11px] font-mono text-ink-2 outline-none focus:border-ok/40"
          />
          <span className="shrink-0 text-[10px] font-mono text-ink-4" aria-live="polite">
            {query ? (findResult.count ? `${findResult.index + 1 || findResult.count} of ${findResult.count}` : 'no results') : ''}
          </span>
          <button
            type="button"
            disabled={!query}
            onClick={() => activeHandle?.search.findPrevious(query, SEARCH_OPTIONS)}
            className="rounded p-1 text-ink-4 hover:text-ink disabled:opacity-40"
            aria-label="Previous match"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!query}
            onClick={() => activeHandle?.search.findNext(query, SEARCH_OPTIONS)}
            className="rounded p-1 text-ink-4 hover:text-ink disabled:opacity-40"
            aria-label="Next match"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setIsFindOpen(false);
              setQuery('');
              activeHandle?.focus();
            }}
            className="rounded p-1 text-ink-4 hover:text-ink"
            aria-label="Close find"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="relative min-h-0 flex-1">
        {paneLayout && paneCount(paneLayout.root) > 1 ? (
          renderPaneNode(paneLayout.root, paneLayout.activeKey)
        ) : (
          <>
            {sessionsState.sessions.map((session) => (
              <TerminalSurface
                key={session.key}
                desktop={desktop}
                workspaceId={workspaceId}
                session={session}
                active={session.key === sessionsState.activeKey}
                onStatus={setStatus}
                onRegister={registerSurface}
                keyHandlers={keyHandlers}
              />
            ))}
          </>
        )}
        {sessionsState.sessions.length === 0 && (
          <div className="flex h-full items-center justify-center gap-2 text-[11px] font-mono text-ink-5">
            No terminal session.
            <button
              type="button"
              onClick={() => dispatch({ type: 'add', key: createTabKey(), mode: 'system' })}
              className="rounded border border-line px-2 py-0.5 text-ink-3 hover:text-ink"
            >
              New terminal
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

const SEARCH_OPTIONS = {
  caseSensitive: false,
  wholeWord: false,
  regex: false,
  decorations: {
    matchBackground: '#123528',
    activeMatchBackground: '#1f6f4e',
    matchOverviewRuler: '#34d399',
    activeMatchColorOverviewRuler: '#f59e0b'
  }
};

/**
 * Non-run events are transcript text: they go to the tab they named, else the
 * active one. Typing is handled by the run router above, never here.
 */
function routeDockEvent(
  event: TerminalDockEvent,
  surfaces: Map<string, TerminalSurfaceHandle>,
  activeKey: string | null
): void {
  const key = event.kind === 'command' && event.sessionKey ? event.sessionKey : activeKey;
  const target = key ? surfaces.get(key) : null;
  if (!target) return;
  const text = formatTerminalDockEvent(event);
  if (text) target.echo(text);
}

function getStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function useReducerCompat(workspaceId: string) {
  const [state, dispatch] = useReducer(terminalSessionsReducer, workspaceId, initialSessionsState);
  return [state, dispatch] as const;
}

function initialSessionsState(workspaceId: string) {
  const remembered = recallWorkspaceSessions(workspaceId);
  if (remembered.length > 0) {
    return createTerminalSessions(remembered);
  }
  return createTerminalSessions([
    { key: createTabKey(), name: 'Shell 1', mode: 'system', status: 'starting' }
  ]);
}
