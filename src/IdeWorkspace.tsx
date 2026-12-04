import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MentionSymbol, PinnedSymbol } from './components/ChatPanel';
import { PathPromptDialog, type PathPromptRequest } from './components/PathPromptDialog';
import { ActivityRail } from './components/workspace/ActivityRail';
import { EditorWorkspacePane } from './components/workspace/EditorWorkspacePane';
import { WorkspaceHeader } from './components/workspace/WorkspaceHeader';

const AuthScreen = lazy(() =>
  import('./components/AuthScreen').then((mod) => ({ default: mod.AuthScreen }))
);
const BetaDebugLogModal = lazy(() =>
  import('./components/BetaDebugLogModal').then((mod) => ({ default: mod.BetaDebugLogModal }))
);
const ChatPanel = lazy(() =>
  import('./components/ChatPanel').then((mod) => ({ default: mod.ChatPanel }))
);
const FeedbackPanel = lazy(() =>
  import('./components/FeedbackPanel').then((mod) => ({ default: mod.FeedbackPanel }))
);
const PreviewPane = lazy(() =>
  import('./components/PreviewPane').then((mod) => ({ default: mod.PreviewPane }))
);
const QuickOpen = lazy(() =>
  import('./components/QuickOpen').then((mod) => ({ default: mod.QuickOpen }))
);
const ScmPanel = lazy(() =>
  import('./components/ScmPanel').then((mod) => ({ default: mod.ScmPanel }))
);
const SettingsDrawer = lazy(() =>
  import('./components/SettingsDrawer').then((mod) => ({ default: mod.SettingsDrawer }))
);
const Stage2Hub = lazy(() =>
  import('./components/Stage2Hub').then((mod) => ({ default: mod.Stage2Hub }))
);
import { useAcceptance } from './hooks/useAcceptance';
import { useAuth } from './hooks/useAuth';
import { useByok } from './hooks/useByok';
import { useContextBuilder } from './hooks/useContextBuilder';
import { useDiagnostics } from './hooks/useDiagnostics';
import { useEntitlement } from './hooks/useEntitlement';
import { useLanguageActions } from './hooks/useLanguageActions';
import { useLocalPreviewController } from './hooks/useLocalPreviewController';
import { useOrchestrationController } from './hooks/useOrchestrationController';
import { useOutline } from './hooks/useOutline';
import { usePatchManager } from './hooks/usePatchManager';
import { usePluginAutomations } from './hooks/usePluginAutomations';
import { useRepoMapFiles } from './hooks/useRepoMap';
import { useSemanticTokens } from './hooks/useSemanticTokens';
import { useTaskGovernance } from './hooks/useTaskGovernance';
import { useWorkspace } from './hooks/useWorkspace';
import { setCodeIntelRoot } from './lib/agent/codeIntel';
import { setProjectMemoryRoot } from './lib/agent/projectMemory';
import { evictSemanticIndex } from './lib/agent/semanticIndex';
import type { PermissionMode } from './lib/agent/runPolicy';
import { ASK_USER_EVENT, ASK_USER_RESOLVED_EVENT, answerPendingQuestion, cancelPendingQuestion, type AskUserPrompt } from './lib/agent/subagent';
import { buildWorkspaceToolContext, type WorkspaceToolContext } from './lib/agent/toolGatekeeper';
import { getTurn } from './lib/agent/turnState';
import {
  acceptPendingChange,
  getPendingChange,
  isAutoSaveEnabled,
  listPendingOverrides,
  rejectPendingChange,
  type PendingChangeEntry
} from './lib/agent/pendingChanges';
import type { AutomationDesktopApi } from './lib/appHelpers';
import { resumeSummary as backgroundResumeSummary } from './lib/autonomy/background';
import { betaLogger } from './lib/betaLogger';
import type { AcceptanceContract, BehaviorEvent } from './lib/behavior/types';
import { listOutcomes } from './lib/calibratedAuto/ledger';
import type { OutcomeRecord } from './lib/calibratedAuto/types';
import type { Command } from './lib/commands';
import { resetProjectRegistry } from './lib/completionTrie';
import { confirmAction } from './lib/confirm';
import { getDesktopBridge, type CommandApprovalRequest, type ShadRoxDesktopAPI, type UpdaterStatus } from './lib/desktop';
import { buildTsOverrides, isScriptFilePath } from './lib/diagnostics';
import { resetRetrievalCaches } from './lib/retrieval';
import { clearPreviewConsoleEntries } from './lib/previewConsoleStore';
import { terminalStateManager } from './lib/terminal/state';
import type {
  ChatMessage,
  RecentEntry,
  RefineMode,
  RefinedPromptMeta,
  SecretItem,
  SettingsTab,
  Stage,
  ViewportSize
} from './lib/types';

export function IdeWorkspace() {
  const [activeStage, setActiveStage] = useState<Stage>('STAGE_2');

  const workspace = useWorkspace();
  const byok = useByok();
  const auth = useAuth();
  const account = useEntitlement();
  const files = workspace.files;
  const assets = workspace.assets;

  const [isPreviewOpen, setIsPreviewOpen] = useState(true);
  const [isPreviewFullscreen, setIsPreviewFullscreen] = useState(false);
  const [isSearchPanelOpen, setIsSearchPanelOpen] = useState(false);
  const [isScmPanelOpen, setIsScmPanelOpen] = useState(false);
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const [diskToast, setDiskToast] = useState<string | null>(null);
  const [isTerminalOpen, setIsTerminalOpen] = useState(false);
  const [isConsoleDockOpen, setIsConsoleDockOpen] = useState(false);
  const [activeDockTab, setActiveDockTab] = useState<'terminal' | 'console'>('terminal');
  const [consoleClearKey, setConsoleClearKey] = useState(0);
  const [behaviorEvents, setBehaviorEvents] = useState<BehaviorEvent[]>([]);
  const [behaviorContract, setBehaviorContract] = useState<AcceptanceContract | null>(null);
  const [calibratedOutcomes, setCalibratedOutcomes] = useState<OutcomeRecord[]>(() => listOutcomes());
  const [viewport, setViewport] = useState<ViewportSize>('desktop');
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('CHAT');
  const [secrets, setSecrets] = useState<SecretItem[]>([]);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [attachedFiles, setAttachedFiles] = useState<string[]>([]);
  const [attachedImage, setAttachedImage] = useState<string | null>(null);
  const [pinnedSymbols, setPinnedSymbols] = useState<PinnedSymbol[]>([]);
  const [pendingRefine, setPendingRefine] = useState<RefinedPromptMeta | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [updaterStatus, setUpdaterStatus] = useState<UpdaterStatus | null>(null);
  const [refineMode, setRefineMode] = useState<RefineMode>('code');
  // Code is the default build mode; Plan and Ask are read-only (no writes).
  const [permissionMode, setPermissionMode] = useState<PermissionMode>('agent');

  const [quickOpenMode, setQuickOpenMode] = useState<'files' | 'content' | 'commands' | null>(null);
  const [askUserPrompt, setAskUserPrompt] = useState<AskUserPrompt | null>(null);
  const [commandApprovals, setCommandApprovals] = useState<CommandApprovalRequest[]>([]);
  const [newFilePathPrompt, setNewFilePathPrompt] = useState<PathPromptRequest | null>(null);
  const [isBetaLogsOpen, setIsBetaLogsOpen] = useState(false);
  const [reviewEntry, setReviewEntry] = useState<PendingChangeEntry | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);

  const busyRef = useRef(false);
  const dirtyFilesRef = useRef<string[]>([]);
  dirtyFilesRef.current = [...workspace.dirtyFiles];

  useEffect(() => () => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
  }, []);

  const desktop = getDesktopBridge();
  const desktopBridge = desktop as (ShadRoxDesktopAPI & AutomationDesktopApi) | null;
  const nativeWorkspaceId = workspace.workspace?.nativeWorkspaceId ?? null;
  const activeFilePath = workspace.activeFile?.name ?? null;
  const workspaceRootPath = workspace.workspace?.path ?? null;

  // Open a staged file as a review (diff / full-file) tab instead of the disk
  // file. Falls back to a normal open when nothing is staged for that path.
  const handleReviewStagedFile = useCallback(
    (path: string) => {
      const entry = getPendingChange(nativeWorkspaceId, path);
      if (entry) {
        setReviewEntry(entry);
      } else {
        void workspace.openFile(path);
      }
    },
    [nativeWorkspaceId, workspace]
  );

  // Close the review if the staged entry disappears (accepted/rejected elsewhere).
  useEffect(() => {
    if (!reviewEntry) return;
    const still = getPendingChange(nativeWorkspaceId, reviewEntry.path);
    if (!still) setReviewEntry(null);
    else if (still.content !== reviewEntry.content || still.originalContent !== reviewEntry.originalContent) {
      setReviewEntry(still);
    }
  }, [reviewEntry, nativeWorkspaceId]);

  const announce = useCallback((message: string, ms = 4500) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(message);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast(null);
    }, ms);
  }, []);

  const handleAcceptReview = useCallback(
    async (path: string) => {
      if (reviewBusy) return;
      setReviewBusy(true);
      try {
        const result = await acceptPendingChange(nativeWorkspaceId, path);
        if (!result.ok) announce(result.error ?? `Could not save ${path}.`);
        else announce(`Accepted ${path}.`);
      } finally {
        setReviewBusy(false);
        setReviewEntry(null);
      }
    },
    [announce, nativeWorkspaceId, reviewBusy]
  );

  const handleRejectReview = useCallback(
    (path: string) => {
      if (reviewBusy) return;
      rejectPendingChange(nativeWorkspaceId, path);
      announce(`Reverted ${path}.`);
      setReviewEntry(null);
    },
    [announce, nativeWorkspaceId, reviewBusy]
  );

  useEffect(() => {
    const unsubscribe = desktopBridge?.onUpdaterStatus?.((status) => {
      setUpdaterStatus(status);
      if (status.state === 'available') announce(`Update ${status.version} is available.`, 6000);
      if (status.state === 'ready') announce(`Update ${status.version} is ready. Restart ShadRox when convenient.`, 6000);
    });
    return unsubscribe;
  }, [announce, desktopBridge]);

  const folderTree = workspace.workspace?.kind === 'folder' ? workspace.workspace.diskFileTree ?? [] : [];
  const openTabPaths = useMemo(() => files.map((file) => file.name), [files]);
  const repoMapFiles = useRepoMapFiles(nativeWorkspaceId, folderTree, { activeFilePath, openTabPaths });
  const terminalAvailable = Boolean(desktop && nativeWorkspaceId);

  const headerFileLabel = workspace.workspace?.kind === 'folder'
    ? `${workspace.workspace.diskFileCount ?? workspace.files.length}${workspace.workspace.diskFileCountTruncated ? '+' : ''} files`
    : `${workspace.files.length} file${workspace.files.length === 1 ? '' : 's'}`;

  const diagnosticsEnabled = Boolean(desktop && nativeWorkspaceId && workspace.workspace?.kind === 'folder');
  const diagnosticsOverrides = useMemo(
    () => buildTsOverrides(workspace.files, workspace.dirtyFiles),
    [workspace.files, workspace.dirtyFiles]
  );
  const diagnostics = useDiagnostics({
    enabled: diagnosticsEnabled,
    workspaceId: nativeWorkspaceId,
    rootPath: workspaceRootPath,
    overrides: diagnosticsOverrides,
    activeFilePath
  });
  const activeDiagnostics = useMemo(
    () => (activeFilePath ? diagnostics.forFile(activeFilePath) : []),
    [activeFilePath, diagnostics.forFile, diagnostics.byFile]
  );
  const outlineEnabled = diagnosticsEnabled && isScriptFilePath(activeFilePath);
  const outline = useOutline({
    enabled: outlineEnabled,
    workspaceId: nativeWorkspaceId,
    filePath: activeFilePath,
    overrides: diagnosticsOverrides
  });
  const activeSemanticTokens = useSemanticTokens({
    enabled: outlineEnabled,
    workspaceId: nativeWorkspaceId,
    filePath: activeFilePath,
    overrides: diagnosticsOverrides
  });

  const openSettings = useCallback((tab: SettingsTab = 'CHAT') => {
    setSettingsTab(tab);
    setIsSettingsOpen(true);
  }, []);

  const activeModel = useMemo(
    () => byok.models.find((model) => model.id === byok.selectedModel) ?? null,
    [byok.models, byok.selectedModel]
  );

  const chatSymbols = useMemo<MentionSymbol[]>(
    () => outline.symbols.map((symbol) => ({
      name: symbol.name,
      kind: symbol.kind,
      file: activeFilePath ?? workspace.activeFile?.name ?? '',
      line: symbol.line
    })),
    [outline.symbols, activeFilePath, workspace.activeFile?.name]
  );

  const pluginAutomations = usePluginAutomations({
    desktop,
    nativeWorkspaceId
  });

  const saveFilesAtomicWithHooks = useCallback(
    async (names: string[]) => {
      const outcome = await workspace.saveFilesAtomic(names);
      if (!outcome.failed && outcome.written > 0) pluginAutomations.handleFilesSaved(names);
      return outcome;
    },
    [workspace.saveFilesAtomic, pluginAutomations.handleFilesSaved]
  );

  const saveAllFiles = useCallback(async () => {
    const names = [...dirtyFilesRef.current];
    if (names.length > 0) {
      const outcome = await saveFilesAtomicWithHooks(names);
      if (outcome.failed) {
        announce(`Save failed — ${outcome.message ?? 'the disk write did not complete.'} Press Ctrl+S to try again.`, 7000);
      }
    }
    diagnostics.refresh();
  }, [announce, saveFilesAtomicWithHooks, diagnostics.refresh]);

  const localPreview = useLocalPreviewController({
    desktop,
    desktopBridge,
    nativeWorkspaceId,
    workspaceKind: workspace.workspace?.kind,
    files,
    activeFile: workspace.activeFile,
    assets,
    secrets,
    changeRevision: workspace.changeRevision,
    isPreviewOpen,
    setIsPreviewOpen,
    isPreviewFullscreen,
    setIsPreviewFullscreen
  });

  const handleToggleConsoleDock = useCallback(() => {
    if (isConsoleDockOpen && activeDockTab === 'console') {
      setIsConsoleDockOpen(false);
      return;
    }
    setIsConsoleDockOpen(true);
    setActiveDockTab('console');
  }, [isConsoleDockOpen, activeDockTab]);

  const handleOpenConsoleDock = useCallback(() => {
    setIsConsoleDockOpen(true);
    setActiveDockTab('console');
  }, []);

  const handleClearPreviewConsole = useCallback(() => {
    localPreview.handleClearLocalPreviewLogs();
    setConsoleClearKey((count) => count + 1);
  }, [localPreview.handleClearLocalPreviewLogs]);

  const acceptance = useAcceptance({
    bridge: desktop,
    workspaceId: nativeWorkspaceId,
    previewReady: localPreview.localRuntime.status === 'ready',
    contract: behaviorContract,
    setContract: setBehaviorContract
  });

  const gitRepoCacheRef = useRef<{ workspaceId: string | null; isRepo: boolean } | null>(null);

  useEffect(() => {
    if (!desktop || !nativeWorkspaceId || typeof desktop.gitConflicts !== 'function') {
      gitRepoCacheRef.current = null;
      return;
    }
    let cancelled = false;
    desktop.gitConflicts(nativeWorkspaceId)
      .then((res) => {
        if (!cancelled) {
          gitRepoCacheRef.current = { workspaceId: nativeWorkspaceId, isRepo: Boolean(res?.isRepo) };
        }
      })
      .catch(() => {
        /* fallback handles absence */
      });
    return () => { cancelled = true; };
  }, [desktop, nativeWorkspaceId]);

  const getToolContext = useCallback(async (): Promise<WorkspaceToolContext> => {
    let activeJobCount = 0;
    if (desktop && nativeWorkspaceId && typeof desktop.jobControl === 'function') {
      try {
        const res = await desktop.jobControl(nativeWorkspaceId, { action: 'list' });
        if (res?.ok && Array.isArray(res.jobs)) {
          activeJobCount = res.jobs.filter((job) => job.status === 'running').length;
        }
      } catch {
        /* ignore */
      }
    }
    let previewStatus = localPreview.localRuntime.status;
    if (previewStatus !== 'ready' && desktop && nativeWorkspaceId && typeof desktop.getPreviewStatus === 'function') {
      try {
        const livePreview = await desktop.getPreviewStatus(nativeWorkspaceId);
        if (livePreview?.status === 'ready' || livePreview?.status === 'starting') {
          previewStatus = livePreview.status;
        }
      } catch {
        /* ignore */
      }
    }
    const termSummary = terminalStateManager.getSummary();
    const filePaths = workspace.workspace?.diskFileTree?.map((entry) => entry.path) ?? workspace.files.map((file) => file.name);
    let hasGitRepo = filePaths.some((p) => p.includes('.git'));
    if (nativeWorkspaceId && gitRepoCacheRef.current?.workspaceId === nativeWorkspaceId) {
      hasGitRepo = gitRepoCacheRef.current.isRepo;
    } else if (desktop && nativeWorkspaceId && typeof desktop.gitConflicts === 'function') {
      try {
        const gitRes = await desktop.gitConflicts(nativeWorkspaceId);
        hasGitRepo = Boolean(gitRes?.isRepo);
        gitRepoCacheRef.current = { workspaceId: nativeWorkspaceId, isRepo: hasGitRepo };
      } catch {
        /* keep fallback */
      }
    }
    const activeTurn = nativeWorkspaceId ? getTurn(nativeWorkspaceId) : null;
    const stagedEntries = nativeWorkspaceId && !isAutoSaveEnabled(nativeWorkspaceId)
      ? listPendingOverrides(nativeWorkspaceId)
      : [];
    const touchedSet = new Set<string>([
      ...(activeTurn ? [...activeTurn.changed, ...activeTurn.created] : []),
      ...stagedEntries.map((entry) => entry.path)
    ]);
    const hasMutatedFiles = Boolean(
      (activeTurn && (activeTurn.changed.size > 0 || activeTurn.created.size > 0 || activeTurn.unknownWrites > 0))
      || stagedEntries.length > 0
    );
    return buildWorkspaceToolContext({
      workspaceOpen: Boolean(nativeWorkspaceId && workspace.workspace?.kind === 'folder'),
      filePaths,
      previewStatus,
      activeJobCount,
      terminalAwaitingInput: termSummary.awaitingInput,
      hasActiveTerminal: terminalStateManager.getSessionIds().length > 0,
      hasMultiFileEdit: filePaths.length > 1,
      hasGitRepo,
      webAvailable: true,
      hasMutatedFiles,
      touchedFiles: [...touchedSet]
    });
  }, [
    desktop,
    nativeWorkspaceId,
    workspace.workspace,
    workspace.files,
    localPreview.localRuntime.status
  ]);

  const contextBuilder = useContextBuilder({
    desktop,
    nativeWorkspaceId,
    workspace,
    byok,
    activeModel,
    attachedFiles,
    pinnedSymbols,
    secrets,
    previewDiagnostics: localPreview.previewDiagnostics,
    calibratedOutcomes,
    repoMapFiles,
    ruleDocsRef: pluginAutomations.ruleDocsRef,
    skillDocsRef: pluginAutomations.skillDocsRef,
    getToolContext,
    useNativeTools: true
  });

  const languageActions = useLanguageActions({
    desktop,
    nativeWorkspaceId,
    workspace,
    activeFilePath,
    outlineEnabled,
    diagnosticsOverrides,
    saveFilesAtomicWithHooks,
    byok,
    setIsPreviewFullscreen,
    setIsPreviewOpen,
    setQuickOpenMode
  });

  const patchManager = usePatchManager({
    desktop,
    nativeWorkspaceId,
    workspace,
    previewStatus: localPreview.localRuntime.status,
    permissionMode,
    acceptance,
    saveFilesAtomicWithHooks,
    setMessages,
    setToast,
    announce
  });

  const orchestration = useOrchestrationController({
    desktop,
    desktopBridge,
    nativeWorkspaceId,
    workspaceRootPath,
    workspace,
    diagnosticsOverrides,
    byok,
    activeModel,
    permissionMode,
    refineMode,
    setRefineMode,
    input,
    setInput,
    attachedFiles,
    setAttachedFiles,
    attachedImage,
    setAttachedImage,
    pinnedSymbols,
    setPinnedSymbols,
    pendingRefine,
    setPendingRefine,
    messages,
    setMessages,
    patchSets: patchManager.patchSets,
    setPatchSets: patchManager.setPatchSets,
    applyPatchesFromReply: patchManager.applyPatchesFromReply,
    applyReviewSet: patchManager.applyReviewSet,
    planApprovalGateRef: patchManager.planApprovalGateRef,
    typeFixOffers: patchManager.typeFixOffers,
    setTypeFixOffers: patchManager.setTypeFixOffers,
    autoReaderModel: contextBuilder.autoReaderModel,
    runContextPicker: contextBuilder.runContextPicker,
    getWorkspaceManifest: contextBuilder.getWorkspaceManifest,
    buildSystemContext: contextBuilder.buildSystemContext,
    setContextManifest: contextBuilder.setContextManifest,
    routingNoteRef: contextBuilder.routingNoteRef,
    rulesNoteRef: contextBuilder.rulesNoteRef,
    mcpToolHandleRef: contextBuilder.mcpToolHandleRef,
    skillDocsRef: pluginAutomations.skillDocsRef,
    busyRef,
    setCalibratedOutcomes,
    setToast,
    announce,
    openSettings,
    setIsSettingsOpen,
    setSettingsTab,
    getToolContext
  });

  const governance = useTaskGovernance({
    desktop,
    nativeWorkspaceId,
    workspace,
    acceptance,
    byok,
    saveFilesAtomicWithHooks,
    isGenerating: orchestration.isGenerating,
    input,
    setInput,
    refineMode,
    attachedFiles,
    pinnedSymbols,
    pendingRefine,
    setPendingRefine,
    behaviorEvents,
    setBehaviorEvents,
    behaviorContract,
    setBehaviorContract,
    calibratedOutcomes,
    setMessages,
    setToast,
    announce
  });

  useEffect(() => {
    setIsTerminalOpen(false);
    setIsConsoleDockOpen(false);
    setActiveDockTab('terminal');
    setIsPreviewFullscreen(false);
    setIsPreviewOpen(true);
    setIsSearchPanelOpen(false);
    clearPreviewConsoleEntries();
    return () => {
      if (nativeWorkspaceId) evictSemanticIndex(nativeWorkspaceId);
      resetRetrievalCaches();
      resetProjectRegistry();
    };
  }, [nativeWorkspaceId]);

  useEffect(() => {
    const onAsk = (event: Event) => {
      const prompt = (event as CustomEvent<AskUserPrompt>).detail;
      if (prompt && typeof prompt.id === 'string' && Array.isArray(prompt.options)) setAskUserPrompt(prompt);
    };
    const onResolved = () => setAskUserPrompt(null);
    window.addEventListener(ASK_USER_EVENT, onAsk);
    window.addEventListener(ASK_USER_RESOLVED_EVENT, onResolved);
    return () => {
      window.removeEventListener(ASK_USER_EVENT, onAsk);
      window.removeEventListener(ASK_USER_RESOLVED_EVENT, onResolved);
    };
  }, []);

  const handleAnswerAskUser = useCallback((id: string, answer: string | null) => {
    if (answer === null) cancelPendingQuestion(id);
    else answerPendingQuestion(id, answer);
    setAskUserPrompt(null);
  }, []);

  useEffect(() => {
    if (!desktop?.onCommandApprovalRequest) return;
    return desktop.onCommandApprovalRequest((request) => {
      if (!request || typeof request.id !== 'string') return;
      setCommandApprovals((prev) => (prev.some((item) => item.id === request.id) ? prev : [...prev, request]));
    });
  }, [desktop]);

  const handleRespondCommandApproval = useCallback(
    (id: string, approved: boolean) => {
      desktop?.respondCommandApproval?.(id, approved);
      setCommandApprovals((prev) => prev.filter((item) => item.id !== id));
    },
    [desktop]
  );

  useEffect(() => {
    setCodeIntelRoot(workspaceRootPath);
    if (nativeWorkspaceId) setProjectMemoryRoot(nativeWorkspaceId, workspaceRootPath);
  }, [nativeWorkspaceId, workspaceRootPath]);

  useEffect(() => {
    if (!workspace.diskMessage) return;
    setDiskToast(workspace.diskMessage);
    const timer = window.setTimeout(() => setDiskToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [workspace.diskMessage]);

  useEffect(() => {
    if (workspace.workspace && activeStage === 'STAGE_2') setActiveStage('STAGE_3');
  }, [workspace.workspace, activeStage]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === 's') {
        if (!workspace.canWriteToDisk) return;
        event.preventDefault();
        if (workspace.dirtyFiles.length > 0 && !workspace.isSaving) void saveAllFiles();
        return;
      }
      if (key === 'p' && !event.shiftKey) {
        if (!workspace.workspace) return;
        event.preventDefault();
        setQuickOpenMode('files');
        return;
      }
      if (key === 'p' && event.shiftKey) {
        if (!workspace.workspace) return;
        event.preventDefault();
        setQuickOpenMode('commands');
        return;
      }
      if (key === 'f' && event.shiftKey) {
        if (!workspace.workspace) return;
        event.preventDefault();
        setIsPreviewFullscreen(false);
        setIsPreviewOpen(false);
        setIsSearchPanelOpen(true);
        return;
      }
      if (key === 'l' && event.shiftKey) {
        event.preventDefault();
        betaLogger.record({
          level: 'info',
          source: 'ui',
          event: 'beta_log_modal_toggled',
          message: 'Opened ShadRox Beta Diagnostics Log viewer via Ctrl+Shift+L.'
        });
        setIsBetaLogsOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [workspace.canWriteToDisk, workspace.dirtyFiles.length, workspace.isSaving, saveAllFiles, workspace.workspace]);

  const handleBackToHub = useCallback(async () => {
    if (workspace.dirtyFiles.length > 0) {
      const proceed = await confirmAction({
        title: 'Leave this workspace?',
        body: `${workspace.dirtyFiles.length} file${workspace.dirtyFiles.length === 1 ? ' has' : 's have'} unsaved changes. Leaving discards those edits.`,
        confirmLabel: 'Leave and discard',
        tone: 'danger'
      });
      if (!proceed) return;
    }
    if (desktop && nativeWorkspaceId) void desktop.stopPreview(nativeWorkspaceId);
    setIsConsoleDockOpen(false);
    setActiveDockTab('terminal');
    clearPreviewConsoleEntries();
    workspace.closeWorkspace();
    setQuickOpenMode(null);
    languageActions.setRevealTarget(null);
    setActiveStage('STAGE_2');
  }, [desktop, nativeWorkspaceId, workspace, languageActions]);

  const hasUnsavedChanges = workspace.dirtyFiles.length > 0;

  useEffect(() => {
    const projectName = workspace.workspace?.name;
    document.title = projectName ? `${hasUnsavedChanges ? '● ' : ''}${projectName} — ShadRox` : 'ShadRox';
    if (desktop?.setDirty) void desktop.setDirty(hasUnsavedChanges).catch(() => {});
  }, [desktop, workspace.workspace?.name, hasUnsavedChanges]);

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedChanges]);

  const handleReopenRecent = useCallback(
    (entry: RecentEntry) => {
      void workspace.openRecent(entry);
    },
    [workspace]
  );

  const handleNewFile = useCallback(() => {
    setNewFilePathPrompt({
      title: 'New file',
      description: 'Path relative to the opened folder. Folders are created as needed.',
      initialValue: '',
      placeholder: 'src/utils/helper.ts',
      confirmLabel: 'Create file',
      onSubmit: (value) => {
        setNewFilePathPrompt(null);
        workspace.createFile(value, '// New file created in ShadRox\n');
      }
    });
  }, [workspace]);

  const commands = useMemo<Command[]>(() => {
    const entries: Command[] = [
      {
        id: 'file.quickOpen',
        title: 'Go to file…',
        category: 'Navigate',
        shortcut: 'Ctrl+P',
        keywords: 'quick open jump',
        run: () => setQuickOpenMode('files')
      },
      {
        id: 'file.searchInFiles',
        title: 'Search in files',
        category: 'Navigate',
        shortcut: 'Ctrl+Shift+F',
        keywords: 'find text workspace grep',
        run: () => {
          setIsPreviewFullscreen(false);
          setIsPreviewOpen(false);
          setIsSearchPanelOpen(true);
        }
      },
      {
        id: 'view.scm',
        title: 'Show Source Control',
        category: 'View',
        keywords: 'git changes stage commit branches',
        run: () => {
          setIsPreviewFullscreen(false);
          setIsPreviewOpen(false);
          setIsSearchPanelOpen(false);
          setIsScmPanelOpen(true);
        }
      },
      {
        id: 'view.splitEditor',
        title: 'Split Editor',
        category: 'View',
        keywords: 'editor group side by side',
        run: workspace.splitEditor
      },
      ...(workspace.editorGroups.length > 1 ? [{
        id: 'view.closeEditorGroup',
        title: 'Close Editor Group',
        category: 'View',
        keywords: 'editor split pane',
        run: () => workspace.closeEditorGroup(workspace.activeEditorGroup)
      }] : []),
      { id: 'view.code', title: 'Hide preview', category: 'View', run: () => setIsPreviewOpen(false) },
      { id: 'view.preview', title: 'Show preview', category: 'View', run: () => setIsPreviewOpen(true) },
      {
        id: 'view.terminal',
        title: 'Toggle terminal',
        category: 'View',
        keywords: 'shell console',
        run: () => setIsTerminalOpen((open) => {
          const next = !open;
          if (next) setActiveDockTab('terminal');
          return next;
        })
      },
      { id: 'chat.new', title: 'New chat', category: 'Chat', keywords: 'clear reset', run: orchestration.handleClearChat },
      {
        id: 'chat.regenerate',
        title: 'Regenerate last reply',
        category: 'Chat',
        keywords: 'retry again',
        run: orchestration.handleRegenerate
      },
      {
        id: 'workspace.settings',
        title: 'Open settings',
        category: 'Workspace',
        keywords: 'preferences provider key model',
        run: () => openSettings('CHAT')
      },
      {
        id: 'workspace.hub',
        title: 'Back to workspace hub',
        category: 'Workspace',
        keywords: 'home recents switch project',
        run: handleBackToHub
      },
      {
        id: 'view.betaLogs',
        title: 'Open Beta Debug Logs',
        category: 'View',
        shortcut: 'Ctrl+Shift+L',
        keywords: 'diagnostics telemetry debug logs',
        run: () => setIsBetaLogsOpen(true)
      }
    ];

    if (workspace.canWriteToDisk) {
      entries.unshift(
        {
          id: 'file.saveAll',
          title: 'Save all files',
          category: 'File',
          shortcut: 'Ctrl+S',
          keywords: 'write disk persist',
          run: () => void saveAllFiles()
        },
        { id: 'file.new', title: 'New file', category: 'File', keywords: 'create add', run: handleNewFile }
      );
    }

    if (localPreview.localPreviewAvailable) {
      entries.push({
        id: 'preview.run',
        title: 'Run preview',
        category: 'Preview',
        keywords: 'start serve launch',
        run: () => void localPreview.startLocalPreview()
      });
    }

    entries.push({
      id: 'preview.stop',
      title: 'Stop preview',
      category: 'Preview',
      keywords: 'kill halt',
      run: () => void localPreview.stopLocalPreview()
    });

    return entries;
  }, [
    workspace.canWriteToDisk,
    workspace.editorGroups.length,
    workspace.activeEditorGroup,
    workspace.splitEditor,
    workspace.closeEditorGroup,
    saveAllFiles,
    handleNewFile,
    orchestration.handleClearChat,
    orchestration.handleRegenerate,
    openSettings,
    handleBackToHub,
    localPreview.localPreviewAvailable,
    localPreview.startLocalPreview,
    localPreview.stopLocalPreview
  ]);

  const hasKey = Boolean(byok.activeKey);

  const settingsDrawer = isSettingsOpen ? (
    <Suspense fallback={null}>
      <SettingsDrawer
        isOpen={isSettingsOpen}
        activeTab={settingsTab}
        onTabChange={setSettingsTab}
        onClose={() => setIsSettingsOpen(false)}
        workspaceId={nativeWorkspaceId ?? undefined}
        activeProvider={byok.activeProvider}
        onProviderChange={byok.changeProvider}
        baseUrl={byok.baseUrl}
        onBaseUrlChange={byok.setBaseUrl}
        extraModels={byok.extraModels}
        onExtraModelsChange={byok.setExtraModels}
        apiKeyDraft={byok.apiKeyDraft}
        onApiKeyDraftChange={byok.setApiKeyDraft}
        keyStatus={byok.keyStatus}
        onValidateKey={byok.validateKey}
        onForgetKey={byok.forgetKey}
        secrets={secrets}
        onSecretsChange={setSecrets}
        workspaceFiles={workspace.files}
        onGenerateCommitMessage={() => governance.handleGenerateCommitMessage()}
        isWritingCommitMessage={governance.isWritingCommitMessage}
        entitlement={account.entitlement}
        userEmail={account.user?.email ?? auth.user?.email ?? null}
        onRefreshEntitlement={() => void account.refresh()}
      />
    </Suspense>
  ) : null;

  const searchPanel = (
    <Suspense fallback={<div className="p-3 text-xs text-ink-4">Loading search…</div>}>
      <QuickOpen
        mode="content"
        docked
        files={workspace.files}
        directoryPages={workspace.directoryPages}
        desktop={desktop}
        nativeWorkspaceId={nativeWorkspaceId}
        overrides={diagnosticsOverrides}
        onOpenFile={languageActions.handleQuickOpenFile}
        onOpenPath={(path, line, column) => void languageActions.handleOpenSearchHit(path, line, column)}
        onReplaceAll={workspace.canWriteToDisk ? languageActions.handleQuickReplaceAll : undefined}
        onClose={() => setIsSearchPanelOpen(false)}
      />
    </Suspense>
  );

  const scmPanel = (
    <Suspense fallback={<div className="p-3 text-xs text-ink-4">Loading source control…</div>}>
      <ScmPanel
        desktop={desktop}
        workspaceId={nativeWorkspaceId}
        onClose={() => setIsScmPanelOpen(false)}
        onOpenFile={(path) => void languageActions.navigateToPath(path)}
        onGenerateCommitMessage={governance.handleGenerateCommitMessage}
        isWritingCommitMessage={governance.isWritingCommitMessage}
      />
    </Suspense>
  );

  const previewPane = (
    <Suspense fallback={<div className="flex-1 bg-base p-4 text-xs text-ink-4">Loading preview…</div>}>
      <PreviewPane
        document={localPreview.previewDocument}
        capabilityMessage={localPreview.previewCapability}
        workspaceId={nativeWorkspaceId ?? undefined}
        workspaceName={workspace.workspace?.name}
        backendEnabled={localPreview.localRuntime.status !== 'idle'}
        localPreviewAvailable={localPreview.localPreviewAvailable}
        localPreviewState={localPreview.localRuntime}
        localPreviewLogs={localPreview.localRuntimeLogs}
        previewProjects={localPreview.previewProjects}
        onChoosePreviewProject={localPreview.handleChoosePreviewProject}
        onCancelProjectSelection={localPreview.handleCancelProjectSelection}
        onStartLocalPreview={localPreview.handleStartLocalPreview}
        onStopLocalPreview={localPreview.handleStopLocalPreview}
        onClearLocalPreviewLogs={localPreview.handleClearLocalPreviewLogs}
        viewport={viewport}
        onViewportChange={setViewport}
        runtimeError={localPreview.runtimeError}
        onDismissError={localPreview.handleDismissPreviewError}
        onRuntimeError={localPreview.setRuntimeError}
        isBundling={localPreview.bundleState.status === 'loading'}
        bundleError={localPreview.bundleState.status === 'error' ? localPreview.bundleState.message : null}
        reloadKey={localPreview.previewSync.reloadKey}
        autoReload={localPreview.previewAutoReload}
        onToggleAutoReload={localPreview.togglePreviewAutoReload}
        lastReloadAt={localPreview.previewSync.lastReloadAt}
        onRevealSource={(target) => void languageActions.handleRevealSource(target)}
        onBehaviorEvent={governance.handleBehaviorEvent}
        onBrowserConsoleLog={localPreview.handleBrowserConsoleLog}
        onFramePaint={acceptance.onFramePaint}
        fullscreen={isPreviewFullscreen}
        onToggleFullscreen={localPreview.handleTogglePreviewFullscreen}
        isConsoleOpen={isConsoleDockOpen && activeDockTab === 'console'}
        onToggleConsole={handleToggleConsoleDock}
        onOpenConsole={handleOpenConsoleDock}
        consoleClearKey={consoleClearKey}
        onClose={localPreview.handleClosePreview}
      />
    </Suspense>
  );

  if (auth.status !== 'signed-in' && auth.status !== 'unconfigured') {
    return (
      <>
        <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-base text-xs text-ink-3">Loading sign in…</div>}>
          <AuthScreen
            status={auth.status}
            busy={auth.busy}
            error={auth.error}
            onSignIn={() => void auth.signIn()}
            onAccountLinked={() => void account.refresh()}
          />
        </Suspense>
        {isBetaLogsOpen && (
          <Suspense fallback={null}>
            <BetaDebugLogModal isOpen={isBetaLogsOpen} onClose={() => setIsBetaLogsOpen(false)} />
          </Suspense>
        )}
      </>
    );
  }

  if (activeStage === 'STAGE_2') {
    return (
      <>
        <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-base text-xs text-ink-3">Loading workspace hub…</div>}>
          <Stage2Hub
            recents={workspace.recents}
            isBusy={workspace.isBusy}
            statusMessage={workspace.statusMessage}
            hasKey={hasKey}
            onOpenSettings={() => openSettings('CHAT')}
            onOpenFolder={workspace.openFolder}
            onOpenFiles={workspace.openFiles}
            onNewFile={() => void workspace.newFile()}
            onNewProject={(name) => void workspace.newProject(name)}
            onDroppedFiles={workspace.openDropped}
            onReopen={handleReopenRecent}
            onRemoveRecent={workspace.removeRecent}
            account={auth.user ? { email: auth.user.email, avatarUrl: auth.user.avatarUrl } : null}
            onSignOut={() => void auth.signOut()}
          />
        </Suspense>
        {settingsDrawer}
        {isBetaLogsOpen && (
          <Suspense fallback={null}>
            <BetaDebugLogModal isOpen={isBetaLogsOpen} onClose={() => setIsBetaLogsOpen(false)} />
          </Suspense>
        )}
      </>
    );
  }

  return (
    <div className="w-full h-screen flex flex-col bg-base text-ink overflow-hidden border-b border-line">
      <WorkspaceHeader
        workspaceName={workspace.workspace?.name}
        workspaceKind={workspace.workspace?.kind}
        headerFileLabel={headerFileLabel}
        dirtyCount={workspace.dirtyFiles.length}
        isBusy={workspace.isBusy}
        updaterStatus={updaterStatus}
        canWriteToDisk={workspace.canWriteToDisk}
        autoSave={workspace.autoSave}
        onToggleAutoSave={() => workspace.setAutoSave(!workspace.autoSave)}
        terminalAvailable={terminalAvailable}
        isTerminalOpen={isTerminalOpen}
        onToggleTerminal={() => setIsTerminalOpen((open) => {
          const next = !open;
          if (next) setActiveDockTab('terminal');
          return next;
        })}
        onBackToHub={handleBackToHub}
        onOpenFeedback={() => setIsFeedbackOpen(true)}
        isSettingsOpen={isSettingsOpen}
        onToggleSettings={() => setIsSettingsOpen((open) => !open)}
      />

      {diskToast && (
        <div
          role="status"
          className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full border border-line-2 bg-base-2/95 px-4 py-1.5 text-[11px] text-ink-2 shadow-2xl backdrop-blur-xl"
        >
          {diskToast}
        </div>
      )}

      <div
        className="flex-1 min-h-0 flex flex-col md:grid"
        style={{ gridTemplateColumns: '48px minmax(0, 1fr) clamp(320px, 26vw, 376px)' }}
      >
        <ActivityRail
          isPreviewOpen={isPreviewOpen}
          isSearchPanelOpen={isSearchPanelOpen}
          isScmPanelOpen={isScmPanelOpen}
          isAccountMenuOpen={isAccountMenuOpen}
          user={auth.user ?? null}
          onSelectWorkspaceView={() => {
            setIsPreviewFullscreen(false);
            setIsPreviewOpen(false);
            setIsSearchPanelOpen(false);
            setIsScmPanelOpen(false);
          }}
          onSelectPreviewView={() => {
            setIsPreviewFullscreen(false);
            setIsPreviewOpen(true);
            setIsSearchPanelOpen(false);
            setIsScmPanelOpen(false);
          }}
          onToggleSearchPanel={() => {
            setIsPreviewFullscreen(false);
            setIsPreviewOpen(false);
            setIsSearchPanelOpen((open) => !open);
            setIsScmPanelOpen(false);
          }}
          onToggleScmPanel={() => {
            setIsPreviewFullscreen(false);
            setIsPreviewOpen(false);
            setIsSearchPanelOpen(false);
            setIsScmPanelOpen((open) => !open);
          }}
          onToggleAccountMenu={() => setIsAccountMenuOpen((open) => !open)}
          onCloseAccountMenu={() => setIsAccountMenuOpen(false)}
          onSignOut={() => void auth.signOut()}
        />

        <div className="relative z-10 order-last w-full md:w-auto md:min-w-0 h-1/2 md:h-full min-h-0 border-t border-line md:border-t-0 md:border-l">
          <Suspense fallback={<div className="flex h-full items-center justify-center bg-base text-xs text-ink-4">Loading chat…</div>}>
            <ChatPanel
              messages={messages}
              input={input}
              onInputChange={setInput}
              onSend={(pastedTexts, externalAttachments) =>
                orchestration.handleChatSend(undefined, pastedTexts, externalAttachments)
              }
              onSendDirect={(pastedTexts, externalAttachments) =>
                orchestration.handleDirectSend(pastedTexts, externalAttachments)
              }
              userFirstName={
                auth.user?.name?.trim().split(/\s+/)[0] ||
                auth.user?.email?.split('@')[0] ||
                null
              }
              workspaceKey={workspace.workspace?.id ?? null}
              pendingWorkspaceId={nativeWorkspaceId}
              onOpenFile={(filePath) => handleReviewStagedFile(filePath)}
              onNotify={(message) => announce(message, 3500)}
              queuedMessages={orchestration.queuedChatItems}
              onCancelQueuedMessage={orchestration.handleCancelQueuedChat}
              onStop={orchestration.handleStopAll}
              onBackgroundJob={orchestration.handleBackgroundJob}
              onStopJob={orchestration.handleStopJob}
              askUserPrompt={askUserPrompt}
              onAnswerAskUser={handleAnswerAskUser}
              commandApproval={commandApprovals[0] ?? null}
              onRespondCommandApproval={handleRespondCommandApproval}
              onPauseOrchestration={orchestration.handlePauseOrchestration}
              onResumeOrchestration={orchestration.handleResumeOrchestration}
              onClearChat={orchestration.handleClearChat}
              isGenerating={orchestration.isGenerating}
              isRefining={governance.isRefining}
              refineStep={governance.refineStep}
              onRefinePrompt={governance.handleRefinePrompt}
              onUndoRefine={governance.handleUndoRefine}
              canUndoRefine={governance.canUndoRefine}
              refineMode={refineMode}
              onRefineModeChange={setRefineMode}
              permissionMode={permissionMode}
              onPermissionModeChange={setPermissionMode}
              models={byok.models}
              selectedModel={byok.selectedModel}
              onSelectModel={byok.selectModel}
              hasKey={hasKey}
              onOpenSettings={openSettings}
              attachedFiles={attachedFiles}
              onAttachedFilesChange={setAttachedFiles}
              attachedImage={attachedImage}
              onAttachedImageChange={setAttachedImage}
              symbols={chatSymbols}
              pinnedSymbols={pinnedSymbols}
              onPinnedSymbolsChange={setPinnedSymbols}
              workspaceFiles={workspace.files}
              workspaceAllFiles={workspace.allFiles}
              skills={pluginAutomations.projectSkills}
              patchSets={patchManager.patchSets}
              autoApplyChanges={patchManager.autoApplyChanges}
              onToggleAutoApply={patchManager.toggleAutoApplyChanges}
              autoContext={contextBuilder.autoContext}
              onToggleAutoContext={contextBuilder.toggleAutoContext}
              semanticRetrieval={contextBuilder.semanticRetrieval}
              semanticStatus={contextBuilder.semanticStatus}
              semanticChunkCount={contextBuilder.semanticChunkCount}
              onToggleSemanticRetrieval={contextBuilder.toggleSemanticRetrieval}
              repoMap={contextBuilder.sentRepoMap}
              repoMapLoading={repoMapFiles.loading && contextBuilder.sentRepoMap === ''}
              contextManifest={contextBuilder.contextManifest}
              onAcceptPatch={patchManager.acceptPatch}
              onRejectPatch={patchManager.rejectPatch}
              onAcceptAllPatches={patchManager.acceptAllPatches}
              onUndoPatch={patchManager.undoPatch}
              onApplyPatchHunks={patchManager.applyPatchHunks}
              typeFixCounts={Object.fromEntries(
                Object.entries(patchManager.typeFixOffers).map(([id, list]) => [id, list.length])
              )}
              onFixTypeErrors={orchestration.fixTypeErrors}
              onResume={(messageId) => void orchestration.handleResume(messageId)}
              backgroundResume={
                orchestration.resumeSnapshot
                  ? {
                      summary: backgroundResumeSummary(orchestration.resumeSnapshot),
                      available: Boolean(
                        desktop &&
                          nativeWorkspaceId &&
                          workspaceRootPath &&
                          byok.activeKey &&
                          !orchestration.isGenerating &&
                          !orchestration.autonomy.isRunning
                      ),
                      onResume: orchestration.handleResumeBackgroundRun,
                      onDismiss: orchestration.handleDismissBackgroundResume
                    }
                  : null
              }
              contextNotice={orchestration.contextNotice}
              onDismissContextNotice={() => orchestration.setContextNotice(null)}
              onApprovePlan={patchManager.handleApprovePlan}
              onRejectPlan={patchManager.handleRejectPlan}
              activeStatusMessage={orchestration.activeStatusMessage}
              entitlement={account.entitlement}
              onUpgradePlan={() => openSettings('BILLING')}
            />
          </Suspense>
        </div>

        <EditorWorkspacePane
          isPreviewOpen={isPreviewOpen}
          isPreviewFullscreen={isPreviewFullscreen}
          previewPane={previewPane}
          workspace={workspace}
          desktop={desktop}
          nativeWorkspaceId={nativeWorkspaceId}
          conflictHunks={governance.conflictHunks}
          unmergedPaths={governance.unmergedPaths}
          onResolveConflicts={governance.resolveConflicts}
          onBackToHub={handleBackToHub}
          onNewFile={handleNewFile}
          onSaveAll={() => void saveAllFiles()}
          revealTarget={languageActions.revealTarget}
          editorAi={languageActions.editorAi}
          activeDiagnostics={activeDiagnostics}
          onDefinitionRequest={languageActions.handleDefinitionRequest}
          activeSemanticTokens={activeSemanticTokens}
          outlineEnabled={outlineEnabled}
          outline={outline}
          onSelectOutlineSymbol={languageActions.handleSelectOutlineSymbol}
          editorSymbols={languageActions.editorSymbols}
          editorQuickFixes={languageActions.editorQuickFixes}
          sidebarPanel={isScmPanelOpen ? scmPanel : isSearchPanelOpen ? searchPanel : undefined}
          isTerminalOpen={isTerminalOpen}
          terminalAvailable={terminalAvailable}
          onCloseTerminal={() => setIsTerminalOpen(false)}
          isConsoleDockOpen={isConsoleDockOpen}
          activeDockTab={activeDockTab}
          onSelectDockTab={setActiveDockTab}
          onCloseConsoleDock={() => setIsConsoleDockOpen(false)}
          onClearPreviewConsole={handleClearPreviewConsole}
          reviewEntry={reviewEntry}
          reviewBusy={reviewBusy}
          onAcceptReview={(path) => void handleAcceptReview(path)}
          onRejectReview={handleRejectReview}
          onCloseReview={() => setReviewEntry(null)}
        />
      </div>

      {settingsDrawer}

      {isFeedbackOpen && (
        <Suspense fallback={null}>
          <FeedbackPanel isOpen={isFeedbackOpen} onClose={() => setIsFeedbackOpen(false)} />
        </Suspense>
      )}

      {quickOpenMode && (
        <Suspense fallback={null}>
          <QuickOpen
            mode={quickOpenMode}
            files={workspace.files}
            directoryPages={workspace.directoryPages}
            desktop={desktop}
            nativeWorkspaceId={nativeWorkspaceId}
            activeFilePath={activeFilePath}
            workspaceRootPath={workspaceRootPath}
            overrides={diagnosticsOverrides}
            commands={commands}
            onOpenFile={languageActions.handleQuickOpenFile}
            onOpenPath={(path, line, column) => void languageActions.handleOpenSearchHit(path, line, column)}
            onReplaceAll={workspace.canWriteToDisk ? languageActions.handleQuickReplaceAll : undefined}
            onClose={() => setQuickOpenMode(null)}
          />
        </Suspense>
      )}

      {newFilePathPrompt && (
        <PathPromptDialog request={newFilePathPrompt} onCancel={() => setNewFilePathPrompt(null)} />
      )}

      {isBetaLogsOpen && (
        <Suspense fallback={null}>
          <BetaDebugLogModal isOpen={isBetaLogsOpen} onClose={() => setIsBetaLogsOpen(false)} />
        </Suspense>
      )}

      {toast && (
        <div className="fixed bottom-14 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-accent-line bg-surface/95 px-4 py-2 text-xs text-ink shadow-2xl backdrop-blur">
          {toast}
        </div>
      )}
    </div>
  );
}
