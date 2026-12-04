import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { PastedText, PinnedSymbol } from '../components/ChatPanel';
import { commandApprovalNotice } from '../lib/agent/commandGuard';
import { computeLoopContextBudgetChars } from '../lib/agent/loopContext';
import type { McpToolHandle } from '../lib/agent/mcpTools';
import {
  classifyTurnIntent,
  detectIntentToolBundles,
  shouldGatePlanApproval,
  type PermissionMode,
  type ToolBundleCategory,
  type TurnIntentResult
} from '../lib/agent/runPolicy';
import { DEFAULT_MAX_TOOL_ROUNDS, runToolRounds, type ToolActivity, type ToolLoopResumeState, type ToolLoopResult } from '../lib/agent/toolLoop';
import { getTurn } from '../lib/agent/turnState';
import { isAutoSaveEnabled, listPendingOverrides } from '../lib/agent/pendingChanges';
import { invalidateSemanticIndexPaths } from '../lib/agent/semanticIndex';
import { parseToolBlocks, repairAndParseNativeToolArgs, stripToolBlocks } from '../lib/agent/toolProtocol';
import { buildWorkspaceToolContext, type WorkspaceToolContext } from '../lib/agent/toolGatekeeper';
import { nativeToolDefinitions } from '../lib/agent/tools';
import { inferMilestoneCategory } from '../lib/autonomy/milestoneVerifier';
import { isRetryableCoordinatorError, withCoordinatorBackoff } from '../lib/agents/coordinatorResilience';
import { selectTaskMetrics } from '../lib/agents/runView';
import { executedToolCallCount, runAgentTurn } from '../lib/agents/turnRunner';
import { retryCheck } from '../lib/agents/scopePreserve';
import { getRefineMode, streamChat, type ChatTurn, type RefineModeMeta } from '../lib/ai';
import { betaLogger } from '../lib/betaLogger';
import {
  createBackgroundStore,
  formatTime,
  makeId,
  orchestrationStatusOfRun,
  sameWorkspaceRoot,
  settleRestoredOrchestration,
  summarizeWriteOutcomes,
  type ActiveOrchestration,
  type AutomationDesktopApi,
  type OrchestrationStatus,
  type PickerReport,
  type QueuedChatDraft,
  type ReviewSetOutcome
} from '../lib/appHelpers';
import {
  canResume as canResumeBackgroundRun,
  createBackgroundSnapshot,
  loadSnapshots,
  pruneSnapshots,
  settleInterrupted,
  type BackgroundRunSnapshot,
  type BackgroundRunSource
} from '../lib/autonomy/background';
import type { AutonomyHost } from '../lib/autonomy/ports';
import { browserRunStore } from '../lib/autonomy/runStore';
import { DEFAULT_RUN_BUDGET, type CommandOutcome, type TurnRequest, type TurnResult } from '../lib/autonomy/types';
import { outcomeOfReader, outcomeOfTurn, testRunsFrom, type ApplyOutcome } from '../lib/calibratedAuto/evidence';
import { recordOutcome } from '../lib/calibratedAuto/ledger';
import type { OutcomeRecord } from '../lib/calibratedAuto/types';
import { expandChatMentions } from '../lib/chat/contextMentions';
import { clearConversation, getHistoryStore, loadConversation, saveConversation, shouldSkipHistoryWrite } from '../lib/chatHistory';
import { dequeueChatItem, enqueueChatItem, MAX_QUEUED_CHAT_MESSAGES, removeQueuedChatItem } from '../lib/chatQueue';
import { compactHistory, compactRollingTurns } from '../lib/compaction';
import { contextFitNotice, fitChatRequest, type ChatRequestFit, type SystemContext } from '../lib/contextBudget';
import type { ContextManifest } from '../lib/contextManifest';
import { revalidateManifestAfterTurn } from '../lib/contextManifest';
import type { DesktopDiagnostic, DesktopJobEvent, ShadRoxDesktopAPI } from '../lib/desktop';
import { normalizeSlashes, warnBridgeError } from '../lib/diagnostics';
import { dedupePaths } from '../lib/paths';
import { decideOrchestration, toolRoundCapForPrompt } from '../lib/orchestrate';
import { DEFAULT_MAX_OUTPUT, modelSupportsVision, resolveBudgetCapabilities, resolveContextWindow } from '../lib/modelCapabilities';
import { extractUnifiedPatches } from '../lib/patchEngine';
import { clearWorkspaceSubagents } from '../lib/workspaceStateStore';
import { createRequestEnvelope, describeEnvelopeDrift, envelopeDrift } from '../lib/requestEnvelope';
import { renderSkill, skillInvocation, type Skill } from '../lib/skills';
import { getSessionStore, syncInterruptedSnapshot, takeRestorableSnapshot, type RestoredConversation } from '../lib/streamSnapshot';
import type { AttemptRecord } from '../lib/taskUsage';
import { buildTypeFixPrompt } from '../lib/typeErrorRefine';
import type { ModelInfo, ProviderId } from '../lib/providers';
import { scoutModelFor } from '../lib/providers';
import { buildInstantTweakSystemPrompt, isInstantTweakCandidate } from '../lib/agent/instantTweak';
import { globalProofLedger } from '../lib/proofLedger';
import { buildTurnFailureReceipt } from '../lib/repairProof';
import { categorizeFailureText, isSuccessStopReason } from '../lib/observability/failureTaxonomy';
import { buildFallbackLadder, nextFallback, fallbackModelKey, type FallbackCandidate } from '../lib/modelRouter';
import type { ChatMessage, ExternalFileAttachment, PatchSet, RefineMode, RefinedPromptMeta, ReviewPatch, SettingsTab } from '../lib/types';
import { useAutonomyRun } from './useAutonomyRun';
import type { useWorkspace } from './useWorkspace';

const STATE_CHANGING_TOOL_NAMES = new Set([
  'unlock_tools',
  'run_command',
  'preview_control',
  'job_control',
  'terminal_answer',
  'write_file',
  'edit_file',
  'patch_lines',
  'apply_patch',
  'delete_file',
  'rename_symbol'
]);

function hasStateChangingToolCall(text: string): boolean {
  return parseToolBlocks(text).some((block) =>
    block.calls.some((call) => STATE_CHANGING_TOOL_NAMES.has(call.name))
  );
}

const TRACKED_COMMAND_NAMES = new Set(['run_command', 'verify', 'test_changed']);

function appendRollingTail(existing: string | undefined, chunk: string): string {
  const combined = `${existing ? `${existing}\n` : ''}${chunk}`
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
  const lines = combined
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);
  const tail = lines.slice(-3).join('\n');
  return tail.length > 400 ? tail.slice(-400) : tail;
}

function mergeLiveToolActivity(
  previous: ChatMessage['toolActivity'],
  next: ToolActivity[]
): ToolActivity[] {
  if (!previous || previous.length === 0) return next;
  const byRunId = new Map<string, NonNullable<ChatMessage['toolActivity']>[number]>();
  for (const prev of previous) {
    if (prev.runId) byRunId.set(prev.runId, prev);
  }
  return next.map((item) => {
    const prev = item.runId ? byRunId.get(item.runId) : undefined;
    if (!prev) return item;
    return {
      ...item,
      jobId: item.jobId ?? prev.jobId,
      liveOutput: item.liveOutput ?? prev.liveOutput,
      backgrounded: item.backgrounded ?? prev.backgrounded
    };
  });
}

function matchJobActivityIndex(
  list: NonNullable<ChatMessage['toolActivity']>,
  jobId?: string,
  runId?: string
): number {
  if (runId) {
    const byRun = list.findIndex((item) => item.runId === runId);
    if (byRun >= 0) return byRun;
  }
  if (jobId) {
    const byJob = list.findIndex((item) => item.jobId === jobId);
    if (byJob >= 0) return byJob;
  }
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const item = list[i];
    if (TRACKED_COMMAND_NAMES.has(item.name) && (item.status === 'running' || item.status === 'backgrounded')) {
      return i;
    }
  }
  return -1;
}

export interface UseOrchestrationControllerOptions {
  desktop: ShadRoxDesktopAPI | null;
  desktopBridge: (ShadRoxDesktopAPI & AutomationDesktopApi) | null;
  nativeWorkspaceId: string | null;
  workspaceRootPath: string | null;
  workspace: ReturnType<typeof useWorkspace>;
  diagnosticsOverrides: Array<{ path: string; content: string }>;
  byok: {
    activeKey: string;
    activeProvider: ProviderId;
    baseUrl: string;
    models: ModelInfo[];
    selectedModel: string;
    temperature: number;
  };
  activeModel: ModelInfo | null;
  permissionMode: PermissionMode;
  refineMode: RefineMode;
  setRefineMode: (mode: RefineMode) => void;
  input: string;
  setInput: Dispatch<SetStateAction<string>>;
  attachedFiles: string[];
  setAttachedFiles: Dispatch<SetStateAction<string[]>>;
  attachedImage: string | null;
  setAttachedImage: Dispatch<SetStateAction<string | null>>;
  pinnedSymbols: PinnedSymbol[];
  setPinnedSymbols: Dispatch<SetStateAction<PinnedSymbol[]>>;
  pendingRefine: RefinedPromptMeta | null;
  setPendingRefine: Dispatch<SetStateAction<RefinedPromptMeta | null>>;
  messages: ChatMessage[];
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  patchSets: PatchSet[];
  setPatchSets: Dispatch<SetStateAction<PatchSet[]>>;
  applyPatchesFromReply: (
    messageId: string,
    fullReply: string,
    mode: RefineModeMeta,
    options?: {
      replace?: boolean;
      merge?: { staged: ReviewPatch[] };
      onFailures?: (failures: string[]) => void | Promise<void>;
      onUnmapped?: () => void | Promise<void>;
    }
  ) => Promise<ApplyOutcome>;
  applyReviewSet: (
    messageId: string,
    patches: ReviewPatch[],
    options?: { allowDestructive?: boolean; verify?: boolean; onlyIndex?: number; onlyIndexes?: number[] }
  ) => Promise<ReviewSetOutcome>;
  planApprovalGateRef: MutableRefObject<Set<string>>;
  typeFixOffers: Record<string, DesktopDiagnostic[]>;
  setTypeFixOffers: Dispatch<SetStateAction<Record<string, DesktopDiagnostic[]>>>;
  autoReaderModel: (query: string, role: 'edit' | 'chatter') => string | null;
  runContextPicker: (readerModel: string, report?: PickerReport) => (shortlist: string[], query: string) => Promise<string[]>;
  getWorkspaceManifest: () => Promise<string | null>;
  buildSystemContext: (
    query: string,
    mode: RefineModeMeta,
    picker?: (shortlist: string[], query: string) => Promise<string[]>,
    contextSelection?: {
      attachedFiles?: string[];
      pinnedSymbols?: PinnedSymbol[];
      toolContext?: WorkspaceToolContext;
      turnIntent?: TurnIntentResult;
      unlockedBundles?: ReadonlySet<string>;
    }
  ) => Promise<SystemContext>;
  setContextManifest: (manifest: ContextManifest | null) => void;
  routingNoteRef: MutableRefObject<string>;
  rulesNoteRef: MutableRefObject<string>;
  mcpToolHandleRef: MutableRefObject<McpToolHandle | null>;
  skillDocsRef: MutableRefObject<Skill[]>;
  busyRef: MutableRefObject<boolean>;
  setCalibratedOutcomes: Dispatch<SetStateAction<OutcomeRecord[]>>;
  setToast: (message: string | null) => void;
  announce: (message: string, ms?: number) => void;
  openSettings: (tab?: SettingsTab) => void;
  setIsSettingsOpen: (open: boolean) => void;
  setSettingsTab: (tab: SettingsTab) => void;
  getToolContext?: () => Promise<WorkspaceToolContext> | WorkspaceToolContext;
}

/**
 * A stream failure worth retrying on a fallback model. Kept module-level so the
 * main answer loop and the instant-tweak loop share one definition: only
 * transient upstream conditions (rate limits, 5xx, timeouts, dropped
 * connections) advance the ladder — a bad key or a missing model stops it.
 */
const isTransientStreamError = (error: string): boolean =>
  /\b(?:429|5\d{2})\b|rate.?limit|timeout|timed\s?out|temporarily|unavailable|overloaded|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONNREFUSED|fetch failed|stream.*(?:error|closed)|certificate|tls|ssl error/i.test(error);

const FINISH_PLACEHOLDER_RE = /^Step\s+\d+\s*[—–-]\s*finish\s*:?\s*$/i;

function meaningfulAnswer(value: string | undefined): string {
  const text = value?.trim() ?? '';
  return text && !FINISH_PLACEHOLDER_RE.test(text) ? text : '';
}

/** Prefer the finish summary; streamed prose is only a fallback. */
export function composeLoopAnswer(
  loop: Pick<ToolLoopResult, 'text' | 'finish'>,
  fallback = ''
): string {
  const loopText = meaningfulAnswer(loop.text);
  const previous = meaningfulAnswer(fallback);
  if (!loop.finish) return loopText || previous;

  const summary = meaningfulAnswer(loop.finish.summary);
  const blocked = loop.finish.blocked?.trim() ?? '';
  const answer = summary || loopText || previous || 'Turn finished.';
  if (!blocked) return answer;

  const escaped = blocked.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const blockedLine = new RegExp(`(?:^|\\n)\\s*(?:>\\s*)?(?:blocked|stopped early)\\s*:\\s*${escaped}\\s*(?=\\n|$)`, 'i');
  return blockedLine.test(answer) ? answer : `${answer}\n\n> Stopped early: ${blocked}`;
}

export function useOrchestrationController({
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
  patchSets,
  setPatchSets,
  applyPatchesFromReply,
  applyReviewSet,
  planApprovalGateRef,
  typeFixOffers,
  setTypeFixOffers,
  autoReaderModel,
  runContextPicker,
  getWorkspaceManifest,
  buildSystemContext,
  setContextManifest,
  routingNoteRef,
  rulesNoteRef,
  mcpToolHandleRef,
  skillDocsRef,
  busyRef,
  setCalibratedOutcomes,
  setToast,
  announce,
  openSettings,
  setIsSettingsOpen,
  setSettingsTab,
  getToolContext
}: UseOrchestrationControllerOptions) {
  const [isGenerating, setIsGenerating] = useState(false);
  const [queuedChatItems, setQueuedChatItems] = useState<QueuedChatDraft[]>([]);
  const queuedChatItemsRef = useRef<QueuedChatDraft[]>([]);
  const chatDispatchLockRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const [contextNotice, setContextNotice] = useState<string | null>(null);
  const [activeStatusMessage, setActiveStatusMessage] = useState<string | null>(null);
  const [resumePrefixes, setResumePrefixes] = useState<Record<string, string>>({});
  /** Tool loop resume states keyed by model message id, so a Continue button can re-run runToolRounds from where provider_error/step_cap stopped. */
  const toolLoopResumeRef = useRef<Record<string, ToolLoopResumeState>>({});

  const snapshotStore = useMemo(() => createBackgroundStore(), []);
  const [resumeSnapshot, setResumeSnapshot] = useState<BackgroundRunSnapshot | null>(null);
  const trackedRunRef = useRef<{ kind: 'autonomy'; goal: string } | null>(null);
  const orchestrationRef = useRef<ActiveOrchestration | null>(null);
  const getToolContextRef = useRef(getToolContext);
  getToolContextRef.current = getToolContext;

  const saveBackgroundSnapshot = useCallback(
    (source: BackgroundRunSource) => {
      try {
        snapshotStore.save(createBackgroundSnapshot(source));
      } catch (error) {
        warnBridgeError('background-snapshot', error);
      }
    },
    [snapshotStore]
  );

  useEffect(() => {
    trackedRunRef.current = null;
    if (!workspaceRootPath) {
      setResumeSnapshot(null);
      return;
    }
    let candidate: BackgroundRunSnapshot | null = null;
    for (const snapshot of loadSnapshots(snapshotStore)) {
      if (!sameWorkspaceRoot(snapshot.workspaceRoot, workspaceRootPath)) continue;
      if (snapshot.status === 'running') {
        const settled = settleInterrupted(snapshot);
        snapshotStore.save(settled);
        if (!candidate && canResumeBackgroundRun(settled, workspaceRootPath).ok) candidate = settled;
        continue;
      }
      if (!candidate && canResumeBackgroundRun(snapshot, workspaceRootPath).ok) candidate = snapshot;
    }
    pruneSnapshots(snapshotStore);
    setResumeSnapshot(candidate);
  }, [workspaceRootPath, snapshotStore]);

  const restoreWorkspaceId = workspace.workspace?.id ?? null;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const historyStore = useRef(getHistoryStore()).current;

  const snapshotConsumedFor = useRef(new Set<string>());
  const lastWorkspaceIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!restoreWorkspaceId) return;

    let restored: RestoredConversation | null = null;
    if (!snapshotConsumedFor.current.has(restoreWorkspaceId)) {
      snapshotConsumedFor.current.add(restoreWorkspaceId);
      restored = takeRestorableSnapshot(getSessionStore(), { workspaceId: restoreWorkspaceId });
    }
    if (restored) {
      setMessages(settleRestoredOrchestration(restored.messages));
      setResumePrefixes({ [restored.interruptedId]: restored.prefix });
      setRefineMode(restored.refineMode);
      return;
    }
    setMessages(settleRestoredOrchestration(loadConversation(historyStore, restoreWorkspaceId) ?? []));
  }, [historyStore, restoreWorkspaceId, setMessages, setRefineMode]);

  useEffect(() => {
    if (!restoreWorkspaceId || shouldSkipHistoryWrite(messages)) return;
    const withOutcomes = messages.map((message) => {
      const set = patchSets.find((entry) => entry.messageId === message.id);
      if (!set || set.patches.length === 0) return message;
      return { ...message, writeOutcomes: { ...message.writeOutcomes, ...summarizeWriteOutcomes(set.patches) } };
    });
    saveConversation(historyStore, restoreWorkspaceId, withOutcomes);
  }, [historyStore, messages, patchSets, restoreWorkspaceId]);

  useEffect(() => {
    if (restoreWorkspaceId) lastWorkspaceIdRef.current = restoreWorkspaceId;
    const result = syncInterruptedSnapshot(getSessionStore(), {
      messages,
      prefixes: resumePrefixes,
      refineMode,
      workspaceId: restoreWorkspaceId ?? lastWorkspaceIdRef.current
    });
    if (result.prefixes !== resumePrefixes) setResumePrefixes(result.prefixes);
  }, [messages, resumePrefixes, refineMode, restoreWorkspaceId]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleSend = useCallback(async (
    rawText?: string,
    historyOverride?: ChatTurn[],
    submission?: QueuedChatDraft
  ) => {
    const typed = (typeof rawText === 'string' ? rawText : input).trim();
    if (!typed || isGenerating) return;
    const requestFiles = submission?.attachedFiles ?? attachedFiles;
    const requestSymbols = submission?.pinnedSymbols ?? pinnedSymbols;
    const requestRefineMode = submission?.refineMode ?? refineMode;
    const requestPendingRefine = submission ? submission.pendingRefine : pendingRefine;
    const requestImage = submission?.attachedImage ?? attachedImage;
    const requestPastes = submission?.pastedTexts ?? [];
    const requestExternal = submission?.externalAttachments ?? [];
    if (requestImage && !modelSupportsVision(byok.activeProvider, byok.selectedModel)) {
      setToast('This model does not advertise photo support. Choose a vision-capable model or remove the photo.');
      window.setTimeout(() => setToast(null), 5000);
      return;
    }

    const invocation = skillInvocation(typed, skillDocsRef.current);
    const text = invocation
      ? (() => {
        const rendered = renderSkill(invocation.skill, invocation.args, workspace.activeFile
          ? { path: workspace.activeFile.name, content: workspace.activeFile.content }
          : undefined);
        return invocation.args && !invocation.skill.body.includes('{args}')
          ? `${rendered}\n\nThe user added: ${invocation.args}`
          : rendered;
      })()
      : typed;
    if (invocation) announce(`Expanded the ${invocation.skill.name} skill this folder keeps.`, 4000);

    const ownsDispatchLock = !chatDispatchLockRef.current;
    if (ownsDispatchLock) chatDispatchLockRef.current = true;
    const controller = new AbortController();
    abortRef.current = controller;

    const mode = getRefineMode(requestRefineMode);
    const turnStartedAt = Date.now();
    const timestamp = formatTime();
    const userMessageId = makeId('user');
    const visiblePromptText = submission?.text ?? typed;
    const requestEnvelope = submission?.envelope ?? createRequestEnvelope({
      id: userMessageId,
      workspaceId: nativeWorkspaceId,
      prompt: text,
      targets: [
        ...requestFiles,
        ...requestSymbols.map((symbol) => `${symbol.name} (${symbol.file})`)
      ],
      permissionMode,
      refineMode: requestRefineMode,
      provider: byok.activeProvider,
      model: byok.selectedModel
    });
    const userMessage: ChatMessage = {
      id: userMessageId,
      role: 'user',
      content: visiblePromptText,
      timestamp,
      refinedMeta: requestPendingRefine ? { ...requestPendingRefine, mode: requestRefineMode } : undefined,
      attachedImage: requestImage ?? undefined,
      envelope: requestEnvelope,
      attachments:
        requestFiles.length > 0 || requestPastes.length > 0 || requestExternal.length > 0 || requestSymbols.length > 0
          ? [
              ...requestFiles,
              ...requestPastes.map((paste) => `${paste.name} · pasted text`),
              ...requestExternal.map((file) => `${file.name} · external file`),
              ...requestSymbols.map((symbol) => `${symbol.name} (${symbol.file})`)
            ]
          : undefined
    };

    const modelMessage: ChatMessage = {
      id: makeId('model'),
      role: 'model',
      content: '',
      timestamp,
      startedAt: turnStartedAt,
      streaming: true
    };

    const contextWindow =
      activeModel?.contextWindow || resolveContextWindow(byok.activeProvider, byok.selectedModel);

    const toTurn = (message: { role: string; content: string }): ChatTurn => ({
      role: message.role === 'user' ? 'user' : 'assistant',
      content: message.content
    });
    let history: ChatTurn[];
    let folded: string[] = [];
    if (historyOverride) {
      history = [...historyOverride];
    } else {
      const archived = messages.filter((message) => !message.streaming && message.content.trim());
      const patchedMessageIds = new Set(
        patchSets
          .filter((set) => set.patches.some((patch) => patch.status === 'pending' || patch.status === 'failed'))
          .map((set) => set.messageId)
      );
      const rolled = compactRollingTurns(archived, {
        keepRecentTurns: 3,
        patchedMessageIds
      });
      const result = compactHistory(rolled.messages, {
        contextWindow,
        patchedMessageIds
      });
      history = result.messages.map(toTurn);
      folded = result.folds;
    }
    history.push({
      role: 'user',
      content: await expandChatMentions(text, {
        files: workspace.files,
        bridge: desktopBridge,
        workspaceId: nativeWorkspaceId
      }),
      ...(requestImage ? { imageData: requestImage } : {})
    });
    routingNoteRef.current = '';
    const baseToolContext = getToolContextRef.current ? await getToolContextRef.current() : undefined;
    const rawTurnIntent = classifyTurnIntent({
      prompt: text,
      attachedFiles: requestFiles,
      pinnedSymbols: requestSymbols,
      hasImage: Boolean(requestImage),
      isSkill: Boolean(invocation),
      workspaceOpen: Boolean(workspace.workspace),
      previewActive: baseToolContext?.previewActive,
      activeJobCount: baseToolContext?.activeJobCount,
      terminalAwaitingInput: baseToolContext?.terminalAwaitingInput,
      hasActiveTerminal: baseToolContext?.hasActiveTerminal,
      checkpointCount: baseToolContext?.checkpointCount,
      hasGitRepo: baseToolContext?.hasGitRepo,
      webAvailable: baseToolContext?.webAvailable,
      multiFileSignal: (baseToolContext?.touchedFiles?.length ?? 0) > 1 || requestFiles.length > 1
    });
    const callerPermission = submission?.envelope?.permissionMode ?? permissionMode;
    const effectiveWritesFiles =
      mode.writesFiles &&
      rawTurnIntent.kind === 'execution' &&
      callerPermission !== 'ask' &&
      callerPermission !== 'plan';
    const effectiveMode = effectiveWritesFiles ? mode : { ...mode, writesFiles: false };
    const effectiveTurnIntent =
      !effectiveWritesFiles && rawTurnIntent.kind === 'execution'
        ? {
            ...rawTurnIntent,
            kind: 'advisory' as const,
            writesFiles: false,
            skipVerify: true,
            effectivePermissionMode: 'ask' as const
          }
        : rawTurnIntent;
    const effectivePermissionMode: PermissionMode = effectiveTurnIntent.effectivePermissionMode;
    // Conversational turns ("hi", "thanks", a casual follow-up) stay ultra-cheap
    // even late in a long session: send only the last few messages instead of
    // 20+ old code-heavy turns. The current ask is always the last message.
    const CONVERSATIONAL_HISTORY_MESSAGES = 6;
    if (effectiveTurnIntent.kind === 'conversational' && history.length > CONVERSATIONAL_HISTORY_MESSAGES) {
      history = history.slice(-CONVERSATIONAL_HISTORY_MESSAGES);
    }
    const unlockedBundles = new Set<ToolBundleCategory>();
    const defaultToolContext = (): WorkspaceToolContext =>
      buildWorkspaceToolContext({
        filePaths: workspace.files.map((file) => file.name),
        workspaceOpen: Boolean(workspace.workspace)
      });
    const readLiveMutationState = () => {
      if (!nativeWorkspaceId) return { hasMutatedFiles: false, touchedFiles: [] as string[] };
      const activeTurn = getTurn(nativeWorkspaceId);
      const staged = !isAutoSaveEnabled(nativeWorkspaceId) ? listPendingOverrides(nativeWorkspaceId) : [];
      const touched = new Set<string>([
        ...(activeTurn ? [...activeTurn.changed, ...activeTurn.created] : []),
        ...staged.map((entry) => entry.path)
      ]);
      const hasMutated = Boolean(
        (activeTurn && (activeTurn.changed.size > 0 || activeTurn.created.size > 0 || activeTurn.unknownWrites > 0))
        || staged.length > 0
      );
      return { hasMutatedFiles: hasMutated, touchedFiles: [...touched] };
    };
    const buildRoundToolContext = (ctx: WorkspaceToolContext | undefined): WorkspaceToolContext => {
      const resolved = ctx ?? defaultToolContext();
      if (effectiveTurnIntent.kind === 'conversational') {
        return {
          ...resolved,
          turnIntent: 'conversational',
          enabledBundles: new Set<ToolBundleCategory>(),
          unlockedBundles
        };
      }
      if (!effectiveMode.writesFiles) {
        return {
          ...resolved,
          turnIntent: effectiveTurnIntent.kind,
          enabledBundles: effectiveTurnIntent.enabledBundles,
          unlockedBundles,
          isReadOnlyTurn: true,
          hasMutatedFiles: false,
          touchedFiles: []
        };
      }
      const live = readLiveMutationState();
      return {
        ...resolved,
        turnIntent: effectiveTurnIntent.kind,
        enabledBundles: effectiveTurnIntent.enabledBundles,
        unlockedBundles,
        isReadOnlyTurn: false,
        hasMutatedFiles: live.hasMutatedFiles,
        touchedFiles: live.touchedFiles
      };
    };

    const readerModel =
      effectiveTurnIntent.kind === 'conversational'
        ? null
        : autoReaderModel(text, effectiveMode.writesFiles ? 'edit' : 'chatter');
    const pickerReport: PickerReport = { model: readerModel ?? '', ran: false, shortlist: 0, answered: false, picked: 0, durationMs: 0 };
    let fit: ChatRequestFit;
    // The manifest built for this turn, kept outside the try so the post-loop
    // freshness pass can mark sources the turn itself edited as stale.
    let turnManifest: ContextManifest | null = null;
    const toolContext = buildRoundToolContext(baseToolContext);
    const nativeTools = nativeToolDefinitions(Boolean(nativeWorkspaceId), toolContext);
    try {
      const systemContext = await buildSystemContext(
        text,
        effectiveMode,
        readerModel ? runContextPicker(readerModel, pickerReport) : undefined,
        {
          attachedFiles: requestFiles,
          pinnedSymbols: requestSymbols,
          toolContext,
          turnIntent: effectiveTurnIntent,
          unlockedBundles
        }
      );
      if (systemContext.manifest) setContextManifest(systemContext.manifest);
      turnManifest = systemContext.manifest;
      fit = fitChatRequest({
        contextWindow,
        messages: history,
        system: systemContext,
        maxOutput: resolveBudgetCapabilities(byok.activeProvider, byok.selectedModel).maxOutput ?? DEFAULT_MAX_OUTPUT,
        extraInputChars:
          nativeTools.length > 0
            ? JSON.stringify(nativeTools).length + 2048 + history.length * 64
            : history.length * 64
      });
    } catch (error) {
      if (abortRef.current === controller) abortRef.current = null;
      if (ownsDispatchLock) chatDispatchLockRef.current = false;
      throw error;
    }
    if (controller.signal.aborted) {
      if (abortRef.current === controller) abortRef.current = null;
      if (ownsDispatchLock) chatDispatchLockRef.current = false;
      return;
    }

    const answerModel = byok.selectedModel;

    if (fit.overflow) {
      if (abortRef.current === controller) abortRef.current = null;
      if (ownsDispatchLock) chatDispatchLockRef.current = false;
      const overflowMsg = contextFitNotice(fit, answerModel)
        || 'Prompt exceeds the active model context window — shorten it, remove attachments, or switch to a larger-context model.';
      setContextNotice(overflowMsg);
      setToast(overflowMsg);
      window.setTimeout(() => setToast(null), 6000);
      return;
    }

    setInput('');
    setPendingRefine(null);
    setAttachedFiles([]);
    setAttachedImage(null);
    setPinnedSymbols([]);

    const autoNotes: string[] = [];
    if (readerModel) autoNotes.push(`${readerModel} picked the files`);
    setContextNotice(
      [
        contextFitNotice(fit, answerModel) ?? '',
        autoNotes.length ? `Auto: ${autoNotes.join(', ')}.` : '',
        routingNoteRef.current,
        folded.length ? `Compacted: ${folded.join(', ')}.` : '',
        rulesNoteRef.current
      ]
        .filter(Boolean)
        .join('\n')
    );

    setMessages((previous) => [...previous, userMessage, modelMessage]);
    setIsGenerating(true);
    let outerTurnActive = true;

    if (!byok.activeKey) {
      setIsGenerating(false);
      if (abortRef.current === controller) abortRef.current = null;
      chatDispatchLockRef.current = false;
      setMessages((previous) =>
        previous.map((message) =>
          message.id === modelMessage.id
            ? {
                ...message,
                streaming: false,
                content:
                  'No API key found. Add your Google Gemini, Groq, or OpenAI-compatible custom endpoint key in **Settings → Models & Keys** to start chatting.'
              }
            : message
        )
      );
      setIsSettingsOpen(true);
      setSettingsTab('CHAT');
      return;
    }
    let reply = '';
    let applied = false;
    let streamCompleted = false;
    let appliedReplyChars = 0;
    const stagedRoundPatches: { staged: ReviewPatch[] } = { staged: [] };
    let runRepair: (failures: string[]) => Promise<void> = async () => {};
    let runUnmappedRepair: () => Promise<void> = async () => {};

    const applyReport: ApplyOutcome = {
      editAttempted: false,
      filesWritten: 0,
      patchFailures: [],
      verification: null,
      diagnostics: null
    };
    const mergeApply = (next: ApplyOutcome) => {
      applyReport.editAttempted = applyReport.editAttempted || next.editAttempted;
      applyReport.filesWritten += next.filesWritten;
      applyReport.patchFailures = [...applyReport.patchFailures, ...next.patchFailures];
      if (next.verification) applyReport.verification = next.verification;
      if (next.diagnostics) applyReport.diagnostics = next.diagnostics;
    };

    const turnSignals = {
      activity: [] as import('../lib/calibratedAuto/evidence').TurnToolCall[],
      blocked: null as string | null,
      streamError: null as string | null,
      answerEmpty: true
    };

    const applyReplyPatches = async () => {
      if (applied) return;
      applied = true;
      const remaining = reply.slice(appliedReplyChars);
      if (appliedReplyChars > 0 && !remaining.trim()) return;
      mergeApply(await applyPatchesFromReply(modelMessage.id, remaining, effectiveMode, {
        ...(appliedReplyChars > 0 ? { merge: stagedRoundPatches } : {}),
        onFailures: runRepair,
        onUnmapped: runUnmappedRepair
      }));
    };

    const markInterrupted = (error: string) => {
      const wallDurationMs = Math.max(1, Date.now() - turnStartedAt);
      if (!reply.trim()) {
        const lower = error.toLowerCase();
        // Never surface a raw "Generation Error" on screen. A failed turn shows a
        // calm, solid status and a concrete next step instead of the provider's
        // error text — the cause still lives in the flight recorder / logs.
        const isRateLimit = /rate.?limit|quota|too many requests|\b429\b/.test(lower);
        const isAuth = /api key|authenticate|unauthorized|invalid.*key|permission denied|\b401\b|\b403\b/.test(lower);
        const byokActive = Boolean(byok.activeKey);
        let content: string;
        if (isRateLimit) {
          content = byokActive
            ? '**Rate limit reached.** Your provider is throttling this model right now. Switch to another model in Settings, or retry in a minute — your work is safe.'
            : '**You have hit a usage limit on the free models.** Switch to the Starter plan for higher limits and uninterrupted runs, or try again shortly.';
        } else if (isAuth) {
          content = byokActive
            ? '**Connection needs attention.** Your key or model selection could not be used. Open Settings to check the key or pick another model, then retry.'
            : '**Connection needs attention.** Open Settings to check your key or model, then retry.';
        } else {
          content = byokActive
            ? '**That request could not complete.** Retry, or switch the model in Settings if it keeps happening.'
            : '**That request could not complete.** Retry shortly, or move to the Starter plan for more reliable runs.';
        }
        if (!byokActive && !isAuth) {
          content += '\n\n*Want fewer interruptions? The Starter plan keeps long runs going.*';
        }
        setMessages((previous) =>
          previous.map((message) =>
            message.id === modelMessage.id
              ? {
                  ...message,
                  streaming: false,
                  durationMs: wallDurationMs,
                  content
                }
              : message
          )
        );
        return;
      }
      setMessages((previous) =>
        previous.map((message) =>
          message.id === modelMessage.id
            ? { ...message, streaming: false, durationMs: wallDurationMs, resumable: true }
            : message
        )
      );
      setResumePrefixes((previous) => ({ ...previous, [modelMessage.id]: reply }));
    };

    const turnUsage = {
      tokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      durationMs: 0,
      firstTokenMs: null as number | null
    };

    const turnAttempts: AttemptRecord[] = [];
    const recordAttempt = (record: AttemptRecord) => { turnAttempts.push(record); };
    let repairRoundSeq = DEFAULT_MAX_TOOL_ROUNDS + 100;

    let cachedRoundBaseToolContext: WorkspaceToolContext | undefined = baseToolContext;
    let toolContextStale = false;

    const streamOnce = async (loopMessages: ChatTurn[], round: number): Promise<{ text: string; error: string | null }> => {
      let roundText = '';
      let roundError: string | null = null;
      let roundTruncated = false;
      const roundStartedAt = Date.now();
      const paint = (partial: string) => {
        const separator = reply && partial ? '\n\n' : '';
        setMessages((previous) => previous.map((message) => (
          message.id === modelMessage.id ? { ...message, content: `${reply}${separator}${partial}` } : message
        )));
      };
      try {
        // Reuse the cached base tool context across read-only rounds; refresh only
        // after unlock_tools or state-changing tool calls (jobs/preview/terminal/disk).
        if (toolContextStale || cachedRoundBaseToolContext === undefined) {
          cachedRoundBaseToolContext = getToolContextRef.current ? await getToolContextRef.current() : cachedRoundBaseToolContext;
          toolContextStale = false;
        }
        const roundToolContext = buildRoundToolContext(cachedRoundBaseToolContext);
        const roundNativeTools = nativeToolDefinitions(Boolean(nativeWorkspaceId), roundToolContext);

        // BYOK fallback ladder for transient provider/rate-limit failures: try the
        // answer model, then (consent-respecting, same key) the cheap scout model,
        // bounded to one fallback. A non-transient error stops immediately.
        const scoutModel = scoutModelFor(byok.activeProvider, answerModel);
        const fallbackLadder = buildFallbackLadder({
          failedProvider: byok.activeProvider,
          failedModel: answerModel,
          consented: [{ provider: byok.activeProvider, models: scoutModel && scoutModel !== answerModel ? [scoutModel] : [] }],
          maxCandidates: 1
        });
        let candidate: FallbackCandidate = { provider: byok.activeProvider, model: answerModel, reason: 'same-provider' };
        const triedModels: string[] = [fallbackModelKey(candidate.provider, candidate.model)];
        const transient = isTransientStreamError;
        while (true) {
          if (controller.signal.aborted) break;
          roundText = '';
          roundError = null;
          roundTruncated = false;
          await streamChat(
            {
              provider: byok.activeProvider,
              baseUrl: byok.baseUrl,
              model: candidate.model,
              apiKey: byok.activeKey,
              messages: loopMessages,
              systemInstruction: fit.systemInstruction,
              temperature: byok.temperature,
              thinking: effectiveTurnIntent.kind === 'conversational' ? 'low' : effectiveMode.thinking,
              signal: controller.signal,
              contextWindow,
              toolDefinitions: roundNativeTools.length > 0 ? roundNativeTools : undefined
            },
            {
              onDelta: (chunk) => {
                roundText += chunk;
                paint(stripToolBlocks(roundText));
              },
              onReasoning: (chunk) => {
                setMessages((previous) => previous.map((message) => (
                  message.id === modelMessage.id ? { ...message, reasoning: (message.reasoning ?? '') + chunk } : message
                )));
              },
              onToolCalls: (calls) => {
                const normalized = calls.map((call) => ({
                  name: call.name,
                  args: repairAndParseNativeToolArgs(call.arguments)
                }));
                const serialized = JSON.stringify(normalized).replaceAll('`', '\\u0060');
                roundText += `${roundText ? '\n\n' : ''}\`\`\`shadrox:tools\n${serialized}\n\`\`\``;
                paint(stripToolBlocks(roundText));
              },
              onDone: (info) => {
                turnUsage.tokens += info.tokens;
                turnUsage.inputTokens += info.inputTokens ?? 0;
                turnUsage.outputTokens += info.outputTokens ?? 0;
                turnUsage.cachedTokens += info.cachedInputTokens ?? 0;
                turnUsage.durationMs += info.durationMs ?? 0;
                if (turnUsage.firstTokenMs === null) turnUsage.firstTokenMs = info.firstTokenMs ?? null;
                const finish = (info.finishReason ?? '').toLowerCase();
                if (info.truncated === true || finish === 'length' || finish === 'max_tokens') {
                  roundTruncated = true;
                  announce('The model hit its output limit — this part of the reply is incomplete.', 6000);
                }
                if (info.droppedFeatures && info.droppedFeatures.length > 0) {
                  announce(`The provider dropped unsupported request features: ${info.droppedFeatures.join(', ')}.`, 6000);
                }
                const attemptId = `${modelMessage.id}:answer:${round}`;
                recordAttempt({
                  taskId: modelMessage.id,
                  attemptId,
                  role: 'answer',
                  provider: byok.activeProvider,
                  requestedModel: candidate.model,
                  servedModel: info.servedModel ?? null,
                  state: info.incomplete || roundTruncated ? 'incomplete' : 'completed',
                  usageSource: info.usageSource ?? (Number.isFinite(info.inputTokens) && Number.isFinite(info.outputTokens) ? 'provider' : 'unknown'),
                  inputTokens: info.inputTokens ?? null,
                  outputTokens: info.outputTokens ?? null,
                  cachedInputTokens: info.cachedInputTokens ?? null,
                  durationMs: info.durationMs ?? null,
                  startedAt: roundStartedAt,
                  reason: 'answer route'
                });
              },
              onError: (error) => { roundError = error; }
            }
          );
          if (!roundError || controller.signal.aborted || !transient(roundError)) break;
          const next = nextFallback(fallbackLadder, triedModels);
          if (!next) break;
          triedModels.push(fallbackModelKey(next.provider, next.model));
          candidate = next;
          announce(`Primary model failed (${roundError.slice(0, 80)}); retrying on ${next.model}.`, 6000);
        }
      } catch (error) {
        if (!controller.signal.aborted) roundError = error instanceof Error ? error.message : 'Unknown error';
      }
      const visible = stripToolBlocks(roundText);
      if (visible) reply = `${reply}${reply ? '\n\n' : ''}${visible}`;
      paint('');
      if (roundTruncated && !roundError && !controller.signal.aborted) {
        const fenceStart = roundText.lastIndexOf('```path=');
        if (fenceStart >= 0) {
          const lineEnd = roundText.indexOf('\n', fenceStart);
          const path = roundText.slice(fenceStart + '```path='.length, lineEnd < 0 ? roundText.length : lineEnd).trim();
          const body = lineEnd < 0 ? '' : roundText.slice(lineEnd + 1);
          const closed = /(?:^|\n)[ \t]*```[ \t]*\r?(?:\n|$)/.test(body);
          if (path && !closed) {
            await runRepair([`${path}: the edit block was cut off by the output limit before it was complete`]);
          }
        }
        roundError = 'The model hit its output limit mid-reply — the answer is incomplete. Press Resume to continue it.';
      }
      return { text: roundText, error: roundError };
    };

    let repairUsed = false;
    runRepair = async (failures: string[]) => {
      if (repairUsed || controller.signal.aborted || failures.length === 0) return;
      repairUsed = true;
      abortRef.current = controller;
      setIsGenerating(true);
      try {
        const paths = [...new Set(failures.map((failure) => failure.split(':')[0].trim()).filter(Boolean))];
        const answerBeforeRepair = reply;
        announce('Some edits did not land — re-reading those files and retrying once.', 5000);
        const mounted = await workspace.loadFilesForPatching(paths);
        const bodies = mounted.map((file) => {
          const truncated = file.content.length > 12_000;
          return `—— ${file.name} ——\n${truncated ? `${file.content.slice(0, 12_000)}\n[… truncated]` : file.content}`;
        }).join('\n\n');
        const ask = [
          'The change set you just wrote did not land. Reasons:',
          ...failures.map((failure) => `- ${failure}`),
          '',
          'Exact current content of the files involved:',
          bodies || '(those files could not be read — say so instead of guessing)',
          '',
          'Re-send ONLY the blocks that failed. Copy ORIGINAL line for line from the content above, including its indentation, and add enough surrounding lines that each ORIGINAL appears exactly once. Output the blocks and nothing else.'
        ].join('\n');
        const repair = await streamOnce([
          ...fit.messages,
          { role: 'assistant', content: answerBeforeRepair },
          { role: 'user', content: ask }
        ], repairRoundSeq++);
        const corrected = stripToolBlocks(repair.text);
        if (!controller.signal.aborted && corrected.trim()) {
          mergeApply(await applyPatchesFromReply(modelMessage.id, corrected, effectiveMode,
            stagedRoundPatches.staged.length > 0 ? { merge: stagedRoundPatches } : { replace: true }));
        }
      } finally {
        if (!outerTurnActive) {
          setIsGenerating(false);
          if (abortRef.current === controller) abortRef.current = null;
        }
      }
    };

    let unmappedRepairUsed = false;
    runUnmappedRepair = async () => {
      if (unmappedRepairUsed || repairUsed || controller.signal.aborted) return;
      unmappedRepairUsed = true;
      abortRef.current = controller;
      setIsGenerating(true);
      try {
        const answerBeforeRepair = reply;
        announce('The edit did not name a file, so nothing was applied — retrying once with the path.', 5000);
        const correction = await streamOnce([
          ...fit.messages,
          { role: 'assistant', content: answerBeforeRepair },
          {
            role: 'user',
            content:
              'Your last reply contained SEARCH/REPLACE blocks but their fence line had no file path, so nothing was applied. ' +
              'Re-send the same change with the exact workspace-relative path in the fence info line of every block, for example ' +
              '```path=src/App.tsx followed by the ORIGINAL/UPDATED block. Output only the corrected code block(s) and nothing else.'
          }
        ], repairRoundSeq++);
        const corrected = stripToolBlocks(correction.text);
        if (!controller.signal.aborted && corrected.trim()) {
          mergeApply(await applyPatchesFromReply(modelMessage.id, corrected, effectiveMode,
            stagedRoundPatches.staged.length > 0 ? { merge: stagedRoundPatches } : { replace: true }));
        }
      } finally {
        if (!outerTurnActive) {
          setIsGenerating(false);
          if (abortRef.current === controller) abortRef.current = null;
        }
      }
    };

    const applyRoundPatches = async (roundText: string) => {
      try {
        const visible = stripToolBlocks(roundText);
        if (visible.trim()) {
          mergeApply(await applyPatchesFromReply(modelMessage.id, visible, effectiveMode, {
            merge: stagedRoundPatches,
            onFailures: runRepair,
            onUnmapped: runUnmappedRepair
          }));
        }
      } catch {
        // The final pass still reports what did not land.
      } finally {
        appliedReplyChars = reply.length;
      }
    };

    // N4 Instant Tweak: a short, concrete edit to the open file takes a one-shot
    // cheap-model path — a focused prompt, a single stream, no tool loop — then
    // the reply's edit fences go through the normal patch engine. Everything
    // else falls through to the full turn below.
    const hasTweakMentions = /(^|\s)@[^\s]+/.test(text) || /<(?:pasted-text|attached-external-file)\b/i.test(text);
    const hasTweakAttachments =
      requestFiles.length > 0 ||
      requestSymbols.length > 0 ||
      requestPastes.length > 0 ||
      requestExternal.length > 0 ||
      Boolean(requestImage);
    const hasTweakMultiTurn = history.length > 1;
    if (
      isInstantTweakCandidate({
        text,
        writesFiles: effectiveMode.writesFiles,
        hasActiveFile: Boolean(workspace.activeFile),
        hasMentions: hasTweakMentions,
        hasAttachments: hasTweakAttachments,
        hasMultiTurnHistory: hasTweakMultiTurn
      })
    ) {
      const active = workspace.activeFile;
      const tweakModel = scoutModelFor(byok.activeProvider, answerModel);
      const startedAt = Date.now();
      const paintTweak = (partial: string) => {
        setMessages((previous) => previous.map((message) => (
          message.id === modelMessage.id ? { ...message, content: partial } : message
        )));
      };
      const tweakMessages: ChatTurn[] = [
        { role: 'system', content: buildInstantTweakSystemPrompt(active?.name ?? null).join('\n\n') },
        { role: 'user', content: active ? `Instruction:\n${text}\n\nFile: ${active.name}\n\n${active.content}` : text }
      ];
      // Bounded BYOK fallback ladder: the cheap model first, then (only if it
      // fails terminally) the user's own answer model on the same consented key.
      const tweakLadder = buildFallbackLadder({
        failedProvider: byok.activeProvider,
        failedModel: tweakModel,
        consented: [{ provider: byok.activeProvider, models: answerModel ? [answerModel] : [] }],
        maxCandidates: 1
      });
      let tweakError: string | null = null;
      let usedModel = tweakModel;
      let candidate: FallbackCandidate | null = { provider: byok.activeProvider, model: tweakModel, reason: 'same-provider' };
      const triedModels: string[] = [];
      while (candidate) {
        triedModels.push(fallbackModelKey(candidate.provider, candidate.model));
        usedModel = candidate.model;
        reply = '';
        tweakError = null;
        await streamChat(
          {
            provider: candidate.provider,
            model: candidate.model,
            apiKey: byok.activeKey,
            baseUrl: byok.baseUrl,
            messages: tweakMessages,
            temperature: 0,
            contextWindow,
            signal: controller.signal
          },
          {
            onDelta: (delta) => { reply += delta; paintTweak(reply); },
            onError: (message) => { tweakError = message; }
          }
        );
        if (!tweakError || controller.signal.aborted || !isTransientStreamError(tweakError)) break;
        candidate = nextFallback(tweakLadder, triedModels);
      }
      const wallDurationMs = Math.max(1, Date.now() - startedAt);
      if (tweakError && !reply.trim() && !controller.signal.aborted) {
        turnSignals.streamError = tweakError;
        const lower = tweakError.toLowerCase();
        const isRateLimit = /rate.?limit|quota|too many requests|\b429\b/.test(lower);
        const byokActive = Boolean(byok.activeKey);
        const content = isRateLimit
          ? (byokActive
              ? '**Rate limit reached.** Switch models in Settings or retry in a minute — your work is safe.'
              : '**You have hit a usage limit on the free models.** Move to the Starter plan for higher limits, or retry shortly.')
          : (byokActive
              ? '**That request could not complete.** Retry, or switch the model in Settings.'
              : '**That request could not complete.** Retry shortly, or move to the Starter plan for more reliable runs.');
        setMessages((previous) => previous.map((message) => (
          message.id === modelMessage.id
            ? { ...message, streaming: false, durationMs: wallDurationMs, content }
            : message
        )));
      } else {
        await applyReplyPatches();
        turnSignals.answerEmpty = !reply.trim();
        setMessages((previous) => previous.map((message) => (
          message.id === modelMessage.id
            ? {
                ...message,
                streaming: false,
                durationMs: wallDurationMs,
                content: reply,
                metrics: {
                  tokens: turnUsage.tokens,
                  inputTokens: turnUsage.inputTokens,
                  outputTokens: turnUsage.outputTokens,
                  cachedTokens: turnUsage.cachedTokens || undefined,
                  model: usedModel,
                  servedModel: null,
                  usageState: 'pending',
                  attempts: turnAttempts.length || 1,
                  firstTokenMs: turnUsage.firstTokenMs,
                  durationMs: wallDurationMs
                }
              }
            : message
        )));
        streamCompleted = !controller.signal.aborted && !tweakError;
      }
      setIsGenerating(false);
      if (abortRef.current === controller) abortRef.current = null;
      if (ownsDispatchLock) chatDispatchLockRef.current = false;
      return;
    }

    try {
      if (effectiveTurnIntent.kind === 'conversational') {
        const streamed = await streamOnce(fit.messages, 0);
        if (streamed.error && !controller.signal.aborted) {
          turnSignals.streamError = streamed.error;
          markInterrupted(streamed.error);
          globalProofLedger.recordFailureReceipt(buildTurnFailureReceipt({
            stopReason: 'provider_error',
            error: streamed.error,
            category: categorizeFailureText('provider_error', streamed.error)
          }));
        } else {
          const answer = reply || stripToolBlocks(streamed.text) || streamed.text;
          const wallDurationMs = Math.max(1, Date.now() - turnStartedAt);
          turnSignals.answerEmpty = !answer.trim();
          const answerAttempts = turnAttempts.filter((attempt) => attempt.role === 'answer');
          const lastAnswerAttempt = answerAttempts[answerAttempts.length - 1];
          const usageState: 'measured' | 'estimated' | 'pending' = turnAttempts.length === 0
            ? 'pending'
            : turnAttempts.some((attempt) => attempt.usageSource === 'unknown' || attempt.inputTokens === null || attempt.outputTokens === null)
              ? 'pending'
              : turnAttempts.some((attempt) => attempt.usageSource === 'estimated')
                ? 'estimated'
                : 'measured';
          setMessages((previous) => previous.map((message) => (
            message.id === modelMessage.id
              ? {
                  ...message,
                  streaming: false,
                  durationMs: wallDurationMs,
                  content: answer,
                  metrics: {
                    tokens: turnUsage.tokens,
                    inputTokens: turnUsage.inputTokens,
                    outputTokens: turnUsage.outputTokens,
                    cachedTokens: turnUsage.cachedTokens || undefined,
                    model: answerModel,
                    servedModel: lastAnswerAttempt?.servedModel ?? null,
                    usageState,
                    attempts: turnAttempts.length,
                    firstTokenMs: turnUsage.firstTokenMs,
                    durationMs: wallDurationMs
                  }
                }
              : message
          )));
          streamCompleted = !controller.signal.aborted && !streamed.error;
        }
      } else {
        const unsubJobEvent = desktop && nativeWorkspaceId && typeof desktop.onJobEvent === 'function'
          ? desktop.onJobEvent((event) => {
              if (event.workspaceId !== nativeWorkspaceId) return;
              setMessages((previous) => previous.map((message) => {
                if (message.id !== modelMessage.id || !message.toolActivity?.length) return message;
                const idx = matchJobActivityIndex(message.toolActivity, event.jobId, event.runId);
                if (idx < 0) return message;
                const nextActivity = [...message.toolActivity];
                const cur = nextActivity[idx];
                const isExit = event.type === 'exit';
                const exitCode = isExit ? (event as Extract<DesktopJobEvent, { type: 'exit' }>).exitCode : 0;
                nextActivity[idx] = {
                  ...cur,
                  jobId: event.jobId || cur.jobId,
                  backgrounded: event.type === 'backgrounded' ? true : cur.backgrounded,
                  status: isExit
                    ? ((exitCode ?? 0) === 0 ? 'done' : 'failed')
                    : event.type === 'backgrounded'
                      ? 'backgrounded'
                      : (cur.status ?? 'running'),
                  ...(isExit ? { ok: (exitCode ?? 0) === 0 } : {})
                };
                return { ...message, toolActivity: nextActivity };
              }));
            })
          : null;
        const unsubJobOutput = desktop && nativeWorkspaceId && typeof desktop.onJobOutput === 'function'
          ? desktop.onJobOutput((event) => {
              if (event.workspaceId !== nativeWorkspaceId || !event.chunk) return;
              setMessages((previous) => previous.map((message) => {
                if (message.id !== modelMessage.id || !message.toolActivity?.length) return message;
                const idx = matchJobActivityIndex(message.toolActivity, event.jobId, event.runId);
                if (idx < 0) return message;
                const nextActivity = [...message.toolActivity];
                const cur = nextActivity[idx];
                nextActivity[idx] = {
                  ...cur,
                  jobId: event.jobId || cur.jobId,
                  liveOutput: appendRollingTail(cur.liveOutput, event.chunk)
                };
                return { ...message, toolActivity: nextActivity };
              }));
            })
          : null;
        const lastUserForCap = [...fit.messages].reverse().find((m) => m.role === 'user');
        let loop: ToolLoopResult;
        const unsubResumeJobEvent = desktop && nativeWorkspaceId && typeof desktop.onJobEvent === 'function'
          ? desktop.onJobEvent((event) => {
              if (event.workspaceId !== nativeWorkspaceId) return;
              setMessages((previous) => previous.map((message) => {
                if (message.id !== modelMessage.id || !message.toolActivity?.length) return message;
                const idx = matchJobActivityIndex(message.toolActivity, event.jobId, event.runId);
                if (idx < 0) return message;
                const nextActivity = [...message.toolActivity];
                const cur = nextActivity[idx];
                const isExit = event.type === 'exit';
                const exitCode = isExit ? (event as Extract<DesktopJobEvent, { type: 'exit' }>).exitCode : 0;
                nextActivity[idx] = {
                  ...cur,
                  jobId: event.jobId || cur.jobId,
                  backgrounded: event.type === 'backgrounded' ? true : cur.backgrounded,
                  status: isExit
                    ? ((exitCode ?? 0) === 0 ? 'done' : 'failed')
                    : event.type === 'backgrounded'
                      ? 'backgrounded'
                      : (cur.status ?? 'running'),
                  ...(isExit ? { ok: (exitCode ?? 0) === 0 } : {})
                };
                return { ...message, toolActivity: nextActivity };
              }));
            })
          : null;
        const unsubResumeJobOutput = desktop && nativeWorkspaceId && typeof desktop.onJobOutput === 'function'
          ? desktop.onJobOutput((event) => {
              if (event.workspaceId !== nativeWorkspaceId || !event.chunk) return;
              setMessages((previous) => previous.map((message) => {
                if (message.id !== modelMessage.id || !message.toolActivity?.length) return message;
                const idx = matchJobActivityIndex(message.toolActivity, event.jobId, event.runId);
                if (idx < 0) return message;
                const nextActivity = [...message.toolActivity];
                const cur = nextActivity[idx];
                nextActivity[idx] = {
                  ...cur,
                  jobId: event.jobId || cur.jobId,
                  liveOutput: appendRollingTail(cur.liveOutput, event.chunk)
                };
                return { ...message, toolActivity: nextActivity };
              }));
            })
          : null;

        try {
          loop = await runToolRounds({
            messages: fit.messages,
          workspaceId: nativeWorkspaceId,
          maxRounds: toolRoundCapForPrompt(lastUserForCap?.content ?? '', DEFAULT_MAX_TOOL_ROUNDS),
          external: mcpToolHandleRef.current ?? undefined,
          aborted: () => controller.signal.aborted,
          policy: { mode: effectivePermissionMode },
          signal: controller.signal,
          onAttempt: recordAttempt,
          onUnlockTools: (unlocked) => {
            for (const bundle of unlocked) unlockedBundles.add(bundle);
            toolContextStale = true;
          },
          loopContextBudgetChars: computeLoopContextBudgetChars(
            contextWindow,
            resolveBudgetCapabilities(byok.activeProvider, byok.selectedModel).maxOutput ?? DEFAULT_MAX_OUTPUT,
            fit.systemInstruction?.length ?? 0,
            JSON.stringify(nativeTools).length
          ),
          existingWorkspace: (workspace.workspace?.diskFileTree?.length ?? workspace.files.length) > 0,
          stream: streamOnce,
          applyRoundPatches: async (roundText: string) => {
            const visible = stripToolBlocks(roundText);
            if (visible.trim()) toolContextStale = true;
            await applyRoundPatches(roundText);
          },
          onRound: (_round, text) => {
            const asked = parseToolBlocks(text).flatMap((block) => block.calls);
            if (asked.some((call) => STATE_CHANGING_TOOL_NAMES.has(call.name))) {
              toolContextStale = true;
            }
          },
          onActivityUpdate: (nextActivity) => {
            setMessages((previous) => previous.map((message) => (
              message.id === modelMessage.id
                ? { ...message, toolActivity: mergeLiveToolActivity(message.toolActivity, nextActivity) }
                : message
            )));
          },
          onPlan: (taskPlan) => {
            const allFiles = Array.from(new Set(taskPlan.flatMap((t) => t.files ?? [])));
            const needsApproval = shouldGatePlanApproval(effectivePermissionMode, taskPlan.length, allFiles.length);
            if (needsApproval) planApprovalGateRef.current.add(modelMessage.id);
            setMessages((previous) => previous.map((message) => (
              message.id === modelMessage.id
                ? {
                    ...message,
                    taskPlan,
                    planApproval: needsApproval && !message.planApproval
                      ? {
                          status: 'pending',
                          planSummary: `Multi-step plan proposed: ${taskPlan.length} steps touching ${allFiles.length > 0 ? allFiles.join(', ') : 'workspace'}`,
                          targetFiles: allFiles
                        }
                      : message.planApproval
                  }
                : message
            )));
          },
            onStatus: (status) => {
              setActiveStatusMessage(status);
              setMessages((previous) => previous.map((message) => (
                message.id === modelMessage.id ? { ...message, activeStatus: status } : message
              )));
            }
          });
        } finally {
          unsubJobEvent?.();
          unsubJobOutput?.();
        }
        // The turn edited files mid-loop: any manifest source it mutated was
        // captured before the edit, so revalidate freshness against the loop's
        // changed paths and surface the now-stale sources in the composer.
        if (turnManifest && loop.changedPaths && loop.changedPaths.length > 0) {
          setContextManifest(revalidateManifestAfterTurn(turnManifest, loop.changedPaths));
        }
        // Black Box: a failed turn leaves a durable, structured diagnostic
        // receipt (category + stop reason + touched files), not just a chat line.
        if (!controller.signal.aborted && (loop.error || !isSuccessStopReason(loop.stopReason ?? ''))) {
          globalProofLedger.recordFailureReceipt(buildTurnFailureReceipt({
            stopReason: loop.stopReason,
            error: loop.error,
            changedFiles: loop.changedPaths,
            category: categorizeFailureText(loop.stopReason, loop.error)
          }));
        }
        // The turn also edited files on disk: drop them from the semantic index
        // and clear its throttle so the next semantic_search re-chunks the new
        // bytes instead of ranking pre-edit chunks from a throttled cache.
        if (nativeWorkspaceId && loop.changedPaths && loop.changedPaths.length > 0) {
          invalidateSemanticIndexPaths(nativeWorkspaceId, loop.changedPaths);
        }
        if (loop.error && !controller.signal.aborted) {
          turnSignals.streamError = loop.error;
          // provider_error / step_cap / stuck carry a resumable snapshot: store it so
          // a Continue button can re-run runToolRounds from where the loop stopped.
          if (loop.resume) {
            toolLoopResumeRef.current[modelMessage.id] = loop.resume;
            const prefix = (reply || loop.text || '').trim();
            setMessages((previous) =>
              previous.map((message) =>
                message.id === modelMessage.id
                  ? { ...message, streaming: false, resumable: true }
                  : message
              )
            );
            setResumePrefixes((previous) => ({ ...previous, [modelMessage.id]: prefix }));
            markInterrupted(loop.error);
          } else {
            markInterrupted(loop.error);
          }
        } else {
          const answer = composeLoopAnswer(loop, reply);
          const wallDurationMs = Math.max(1, Date.now() - turnStartedAt);
          turnSignals.activity = loop.activity;
          turnSignals.blocked = loop.finish?.blocked ?? null;
          turnSignals.answerEmpty = !answer.trim();
          const closedPlan = loop.plan.length > 0 && !loop.finish?.blocked
            ? loop.plan.map((task) => (
                task.status === 'pending' || task.status === 'doing'
                  ? { ...task, status: 'done' as const }
                  : task
              ))
            : loop.plan;
          const answerAttempts = turnAttempts.filter((attempt) => attempt.role === 'answer');
          const lastAnswerAttempt = answerAttempts[answerAttempts.length - 1];
          const usageState: 'measured' | 'estimated' | 'pending' = turnAttempts.length === 0
            ? 'pending'
            : turnAttempts.some((attempt) => attempt.usageSource === 'unknown' || attempt.inputTokens === null || attempt.outputTokens === null)
              ? 'pending'
              : turnAttempts.some((attempt) => attempt.usageSource === 'estimated')
                ? 'estimated'
                : 'measured';
          setMessages((previous) => previous.map((message) => (
            message.id === modelMessage.id
              ? {
                  ...message,
                  streaming: false,
                  durationMs: wallDurationMs,
                  content: answer,
                  toolActivity: loop.activity.length > 0 ? mergeLiveToolActivity(message.toolActivity, loop.activity) : undefined,
                  toolRounds: loop.rounds,
                  taskPlan: closedPlan.length > 0 ? closedPlan : undefined,
                  finishedWith: loop.finish ?? undefined,
                  selfHealingProof: loop.failureProof ?? message.selfHealingProof,
                  metrics: {
                    tokens: turnUsage.tokens,
                    inputTokens: turnUsage.inputTokens,
                    outputTokens: turnUsage.outputTokens,
                    cachedTokens: turnUsage.cachedTokens || undefined,
                    model: answerModel,
                    servedModel: lastAnswerAttempt?.servedModel ?? null,
                    usageState,
                    attempts: turnAttempts.length,
                    firstTokenMs: turnUsage.firstTokenMs,
                    durationMs: wallDurationMs
                  }
                }
              : message
          )));
          streamCompleted = !controller.signal.aborted && !loop.error;
        }
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof Error ? error.message : 'Unknown error';
      turnSignals.streamError = message;
      markInterrupted(message);
    } finally {
      try { if (streamCompleted && effectiveTurnIntent.kind !== 'conversational') await applyReplyPatches(); }
      finally {
        const turnEnded = (streamCompleted || turnSignals.streamError !== null) && !controller.signal.aborted;
        if (turnEnded) {
          const repairIterations = turnAttempts.length > 1 ? turnAttempts.length - 1 : 0;
          const outcome = recordOutcome({
            ...outcomeOfTurn({
              prompt: text,
              writesFiles: effectiveMode.writesFiles,
              editAttempted: applyReport.editAttempted,
              filesWritten: applyReport.filesWritten,
              patchFailures: applyReport.patchFailures,
              verification: applyReport.verification,
              diagnostics: applyReport.diagnostics,
              testRuns: testRunsFrom(turnSignals.activity),
              blocked: turnSignals.blocked,
              streamError: turnSignals.streamError,
              answerEmpty: turnSignals.answerEmpty,
              repairIterations
            }),
            route: 'writer',
            model: answerModel,
            repairIterations,
            inputTokens: turnUsage.inputTokens,
            outputTokens: turnUsage.outputTokens,
            latencyMs: turnUsage.durationMs
          });
          setCalibratedOutcomes((previous) => [outcome, ...previous].slice(0, 500));
          if (pickerReport.ran) {
            const readerOutcome = recordOutcome({
              ...outcomeOfReader({
                shortlist: pickerReport.shortlist,
                answered: pickerReport.answered,
                picked: pickerReport.picked
              }),
              route: 'reader',
              model: pickerReport.model,
              repairIterations: 0,
              inputTokens: 0,
              outputTokens: 0,
              latencyMs: pickerReport.durationMs
            });
            setCalibratedOutcomes((previous) => [readerOutcome, ...previous].slice(0, 500));
          }
        }
        outerTurnActive = false;
        setIsGenerating(false);
        setActiveStatusMessage(null);
        chatDispatchLockRef.current = false;
        abortRef.current = null;
      }
    }
  }, [
    input,
    isGenerating,
    refineMode,
    permissionMode,
    pendingRefine,
    attachedFiles,
    attachedImage,
    pinnedSymbols,
    messages,
    patchSets,
    autoReaderModel,
    runContextPicker,
    byok,
    workspace,
    desktopBridge,
    nativeWorkspaceId,
    workspaceRootPath,
    activeModel,
    applyPatchesFromReply,
    planApprovalGateRef,
    announce,
    buildSystemContext,
    setContextManifest,
    routingNoteRef,
    rulesNoteRef,
    mcpToolHandleRef,
    skillDocsRef,
    setInput,
    setPendingRefine,
    setAttachedFiles,
    setAttachedImage,
    setPinnedSymbols,
    setMessages,
    setCalibratedOutcomes,
    setToast,
    setIsSettingsOpen,
    setSettingsTab
  ]);

  const runStore = useMemo(() => browserRunStore(), []);

  const askPlanText = useCallback(
    async (prompt: string): Promise<string> => {
      if (!byok.activeKey) {
        throw new Error('No API key found. Add one in Settings → Models & Keys.');
      }
      let text = '';
      let streamError: string | null = null;
      const controller = new AbortController();
      await streamChat(
        {
          provider: byok.activeProvider,
          baseUrl: byok.baseUrl,
          model: byok.selectedModel,
          apiKey: byok.activeKey,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.2,
          contextWindow: activeModel?.contextWindow || resolveContextWindow(byok.activeProvider, byok.selectedModel),
          signal: controller.signal
        },
        {
          onDelta: (chunk) => {
            text += chunk;
          },
          onError: (message) => {
            streamError = message || 'Upstream planner stream error';
          }
        }
      ).catch((cause: unknown) => {
        if (!streamError) {
          streamError = cause instanceof Error ? cause.message : String(cause);
        }
      });
      if (streamError) throw new Error(streamError);
      if (!text.trim()) throw new Error('The planner returned an empty response.');
      return text;
    },
    [activeModel?.contextWindow, byok.activeKey, byok.activeProvider, byok.baseUrl, byok.selectedModel]
  );

  const runAutonomousTurn = useCallback(
    async (request: TurnRequest): Promise<TurnResult> => {
      if (!byok.activeKey) {
        throw new Error('No API key found. Add one in Settings → Models & Keys.');
      }
      const mode = getRefineMode('code');
      const instruction = request.feedbackText
        ? `${request.milestone.instruction}\n\n${request.feedbackText}`
        : request.milestone.instruction;

      const contextWindow =
        activeModel?.contextWindow || resolveContextWindow(byok.activeProvider, byok.selectedModel);
      const milestoneCategory = inferMilestoneCategory(request.milestone);
      const isReadOnlyMilestone = milestoneCategory === 'read_only' || milestoneCategory === 'checkpoint';
      const baseToolContext = getToolContextRef.current ? await getToolContextRef.current() : undefined;
      const unlockedBundles = new Set<ToolBundleCategory>();
      const enabledBundles = detectIntentToolBundles({
        prompt: instruction,
        workspaceOpen: Boolean(workspace.workspace),
        previewActive: baseToolContext?.previewActive,
        activeJobCount: baseToolContext?.activeJobCount,
        terminalAwaitingInput: baseToolContext?.terminalAwaitingInput,
        hasActiveTerminal: baseToolContext?.hasActiveTerminal,
        checkpointCount: baseToolContext?.checkpointCount,
        hasGitRepo: baseToolContext?.hasGitRepo,
        webAvailable: baseToolContext?.webAvailable,
        multiFileSignal: request.milestone.expectedFiles.length > 1
      });
      const turnIntentKind = isReadOnlyMilestone ? ('advisory' as const) : ('execution' as const);
      const readAutonomyMutationState = () => {
        if (!nativeWorkspaceId || isReadOnlyMilestone) {
          return { hasMutatedFiles: false, touchedFiles: [] as string[] };
        }
        const activeTurn = getTurn(nativeWorkspaceId);
        const staged = !isAutoSaveEnabled(nativeWorkspaceId) ? listPendingOverrides(nativeWorkspaceId) : [];
        const touched = new Set<string>([
          ...(activeTurn ? [...activeTurn.changed, ...activeTurn.created] : []),
          ...staged.map((entry) => entry.path)
        ]);
        const hasMutated = Boolean(
          (activeTurn && (activeTurn.changed.size > 0 || activeTurn.created.size > 0 || activeTurn.unknownWrites > 0))
          || staged.length > 0
        );
        return { hasMutatedFiles: hasMutated, touchedFiles: [...touched] };
      };
      const buildAutonomyToolContext = (ctx: WorkspaceToolContext | undefined): WorkspaceToolContext => {
        const live = readAutonomyMutationState();
        return {
          ...(ctx ??
            buildWorkspaceToolContext({
              filePaths: workspace.files.map((file) => file.name),
              workspaceOpen: Boolean(workspace.workspace)
            })),
          turnIntent: turnIntentKind,
          enabledBundles,
          unlockedBundles,
          isReadOnlyTurn: isReadOnlyMilestone,
          hasMutatedFiles: live.hasMutatedFiles,
          touchedFiles: live.touchedFiles
        };
      };
      const toolContext = buildAutonomyToolContext(baseToolContext);
      const nativeTools = nativeToolDefinitions(Boolean(nativeWorkspaceId), toolContext);
      const system = await buildSystemContext(instruction, mode, undefined, {
        toolContext,
        turnIntent: {
          kind: turnIntentKind,
          enabledBundles,
          writesFiles: !isReadOnlyMilestone,
          skipVerify: isReadOnlyMilestone,
          effectivePermissionMode: isReadOnlyMilestone ? 'ask' : 'agent',
          reason: isReadOnlyMilestone ? 'read-only milestone' : 'autonomous execution milestone'
        },
        unlockedBundles
      });
      const fit = fitChatRequest({
        contextWindow,
        messages: [{ role: 'user', content: instruction }],
        system,
        maxOutput: resolveBudgetCapabilities(byok.activeProvider, byok.selectedModel).maxOutput ?? DEFAULT_MAX_OUTPUT,
        extraInputChars: nativeTools.length > 0 ? JSON.stringify(nativeTools).length + 2048 : 0
      });
      const runPolicy = { mode: permissionMode };
      const runId = makeId('run');
      const requireFileMutation = milestoneCategory === 'file_mutation' && request.milestone.expectedFiles.length > 0;
      let cachedAutonomyBaseCtx: WorkspaceToolContext | undefined = baseToolContext;
      let autonomyContextStale = false;
      const outcome = await runAgentTurn({
          instruction,
          expectedFiles: request.milestone.expectedFiles,
          applyPolicy: request.applyPolicy,
          checkpointBacked: true,
          requireFileMutation,
          signal: request.signal,
          systemInstruction: fit.systemInstruction,
          maxToolRounds: DEFAULT_MAX_TOOL_ROUNDS,
          policy: runPolicy,
          loopContextBudgetChars: computeLoopContextBudgetChars(
            contextWindow,
            resolveBudgetCapabilities(byok.activeProvider, byok.selectedModel).maxOutput ?? DEFAULT_MAX_OUTPUT,
            fit.systemInstruction?.length ?? 0,
            JSON.stringify(nativeTools).length
          ),
          ports: {
            workspaceId: nativeWorkspaceId,
            external: mcpToolHandleRef.current ?? undefined,
            buildMessages: () => fit.messages,
            runToolRounds: (loopInput) =>
              runToolRounds({
                ...loopInput,
                onUnlockTools: (unlocked) => {
                  for (const bundle of unlocked) unlockedBundles.add(bundle);
                  autonomyContextStale = true;
                }
              }),
            extractPatches: (text) => extractUnifiedPatches(text, workspace.files),
            readFile: async (path) => {
              const canonical = normalizeSlashes(path).toLowerCase();
              const isDirty = workspace.dirtyFiles.some((name) => normalizeSlashes(name).toLowerCase() === canonical);
              const buffered = workspace.files.find((file) => normalizeSlashes(file.name).toLowerCase() === canonical);
              if (isDirty && buffered) return buffered.content;
              if (desktop && nativeWorkspaceId) {
                try {
                  return (await desktop.readFile(nativeWorkspaceId, path)).content;
                } catch {
                  return null;
                }
              }
              return buffered ? buffered.content : null;
            },
            writePatches: async (patches) => {
              autonomyContextStale = true;
              const review: ReviewPatch[] = patches.map((patch) => ({
                path: patch.path,
                kind: patch.kind,
                blocks: patch.kind === 'searchReplace' ? patch.blocks : undefined,
                content: patch.kind === 'rewrite' ? patch.content : undefined,
                status: 'pending'
              }));
              return applyReviewSet(makeId('run'), review, { allowDestructive: true });
            },
            stream: async (loopMessages) => {
              let text = '';
              let error: string | null = null;
              try {
                if (autonomyContextStale || cachedAutonomyBaseCtx === undefined) {
                  cachedAutonomyBaseCtx = getToolContextRef.current ? await getToolContextRef.current() : cachedAutonomyBaseCtx;
                  autonomyContextStale = false;
                }
                const roundNativeTools = nativeToolDefinitions(
                  Boolean(nativeWorkspaceId),
                  buildAutonomyToolContext(cachedAutonomyBaseCtx)
                );
                const attemptResult = await withCoordinatorBackoff(
                  async () => {
                    let roundText = '';
                    let streamErr: string | null = null;
                    await streamChat({
                      provider: byok.activeProvider,
                      baseUrl: byok.baseUrl,
                      model: byok.selectedModel,
                      apiKey: byok.activeKey,
                      messages: loopMessages,
                      systemInstruction: fit.systemInstruction,
                      temperature: byok.temperature,
                      thinking: mode.thinking,
                      contextWindow,
                      signal: request.signal,
                      toolDefinitions: roundNativeTools.length > 0 ? roundNativeTools : undefined
                    }, {
                      onDelta: (chunk) => { roundText += chunk; },
                      onToolCalls: (calls) => {
                        const normalized = calls.map((call) => ({
                          name: call.name,
                          args: repairAndParseNativeToolArgs(call.arguments)
                        }));
                        const serialized = JSON.stringify(normalized).replaceAll('`', '\\u0060');
                        roundText += `${roundText ? '\n\n' : ''}\`\`\`shadrox:tools\n${serialized}\n\`\`\``;
                      },
                      onError: (message) => { streamErr = message; }
                    });
                    if (streamErr) {
                      if (isRetryableCoordinatorError(streamErr)) {
                        throw new Error(streamErr);
                      }
                      return { text: roundText, error: streamErr };
                    }
                    return { text: roundText, error: null };
                  },
                  { signal: request.signal }
                );
                text = attemptResult.text;
                error = attemptResult.error;
                if (hasStateChangingToolCall(text)) {
                  autonomyContextStale = true;
                }
              } catch (cause) {
                error = cause instanceof Error ? cause.message : String(cause);
              }
              return { text, error };
            }
          }
        });
        const touchedFiles = dedupePaths([...outcome.applied, ...(outcome.toolChangedPaths ?? [])]);
        betaLogger.record({
          level: outcome.error ? 'error' : 'info',
          source: 'autonomy',
          event: outcome.error ? 'turn_error' : 'turn_complete',
          message: outcome.error
            ? `Autonomous turn failed: ${outcome.error}`
            : `Autonomous turn completed (${touchedFiles.length} file(s) touched).`,
          meta: {
            touchedCount: touchedFiles.length,
            toolEventCount: outcome.toolEvents?.length ?? 0,
            aborted: outcome.aborted
          }
        });
        return {
          reply: outcome.reply,
          patchesApplied: touchedFiles.length,
          patchFailures: outcome.error ? [...outcome.patchFailures, outcome.error] : outcome.patchFailures,
          aborted: outcome.aborted || Boolean(outcome.error),
          stopped: outcome.stopped,
          filesRead: outcome.filesRead,
          touchedFiles,
          pendingReview: outcome.pendingReview,
          changedFiles: outcome.changedFiles,
          failureProof: outcome.failureProof,
          toolEvents: outcome.toolEvents,
          toolCalls: executedToolCallCount(outcome.toolActivity)
        };
      },
    [
      byok.activeKey,
      byok.activeProvider,
      byok.baseUrl,
      byok.selectedModel,
      byok.temperature,
      permissionMode,
      activeModel,
      buildSystemContext,
      getToolContext,
      mcpToolHandleRef,
      workspace,
      desktop,
      nativeWorkspaceId,
      applyReviewSet
    ]
  );

  const autonomyHost = useMemo<AutonomyHost>(
    () => ({
      runTurn: runAutonomousTurn,
      getDiagnostics: async (files) => {
        if (!desktop || !nativeWorkspaceId) return null;
        const result = await desktop.diagnostics(nativeWorkspaceId, diagnosticsOverrides, files);
        return result.diagnostics;
      },
      readFile: async (path) => {
        const canonical = normalizeSlashes(path).toLowerCase();
        const isDirty = workspace.dirtyFiles.some((name) => normalizeSlashes(name).toLowerCase() === canonical);
        const buffered = workspace.files.find((file) => normalizeSlashes(file.name).toLowerCase() === canonical);
        if (isDirty && buffered) return buffered.content;
        if (desktop && nativeWorkspaceId) {
          try {
            return (await desktop.readFile(nativeWorkspaceId, path)).content;
          } catch {
            return null;
          }
        }
        return buffered ? buffered.content : null;
      },
      getExportedContracts: async (paths) => {
        if (!desktop || !nativeWorkspaceId || paths.length === 0) return null;
        return desktop.exportedContracts(nativeWorkspaceId, paths, diagnosticsOverrides);
      },
      getWorkspaceManifest,
      listFiles: () => {
        const tree = workspace.workspace?.diskFileTree;
        if (tree && tree.length > 0) return tree.map((entry) => entry.path);
        return workspace.files.map((file) => file.name);
      },
      askPlan: askPlanText,
      runCommand: async (argv: string): Promise<CommandOutcome> => {
        if (!desktop || !nativeWorkspaceId) {
          return {
            argv,
            exitCode: null,
            stdoutTail: '',
            stderrTail: '',
            timedOut: false,
            declinedReason: 'No folder is open, so no terminal is available.'
          };
        }
        const result = await desktop.runCommand(nativeWorkspaceId, argv, commandApprovalNotice(argv), { runId: `cmd_${Date.now()}` });
        if (result.deniedReason) {
          return {
            argv,
            exitCode: null,
            stdoutTail: result.stdout,
            stderrTail: result.stderr,
            timedOut: false,
            declinedReason: result.deniedReason
          };
        }
        return {
          argv,
          exitCode: result.exitCode,
          stdoutTail: result.stdout,
          stderrTail: result.stderr,
          timedOut: result.timedOut === true
        };
      }
    }),
    [
      runAutonomousTurn,
      askPlanText,
      desktop,
      nativeWorkspaceId,
      diagnosticsOverrides,
      getWorkspaceManifest,
      workspace.workspace?.diskFileTree,
      workspace.dirtyFiles,
      workspace.files
    ]
  );

  const autonomy = useAutonomyRun({
    host: autonomyHost,
    rootPath: workspaceRootPath,
    store: runStore,
    onCheckpoint: async () => null,
    onRollback: async () => false,
    budget: DEFAULT_RUN_BUDGET
  });

  busyRef.current = isGenerating || autonomy.isRunning;

  useEffect(() => {
    const tracked = trackedRunRef.current;
    if (!tracked || !workspaceRootPath) return;
    if (tracked.kind === 'autonomy' && autonomy.state && autonomy.state.goal === tracked.goal) {
      saveBackgroundSnapshot({
        workspaceRoot: workspaceRootPath,
        goal: autonomy.state.goal,
        id: autonomy.state.id,
        mode: 'autonomy',
        status: autonomy.state.status,
        startedAt: autonomy.state.startedAt,
        updatedAt: Date.now(),
        milestones: autonomy.state.milestones,
        error: autonomy.state.error
      });
      return;
    }
  }, [autonomy.state, workspaceRootPath, saveBackgroundSnapshot]);

  const patchOrchestration = useCallback(
    (
      messageId: string,
      patch: (
        current: NonNullable<ChatMessage['orchestration']>
      ) => Partial<NonNullable<ChatMessage['orchestration']>>
    ) => {
      setMessages((previous) =>
        previous.map((message) =>
          message.id === messageId && message.orchestration
            ? { ...message, orchestration: { ...message.orchestration, ...patch(message.orchestration) } }
            : message
        )
      );
    },
    [setMessages]
  );

  useEffect(() => {
    const active = orchestrationRef.current;
    if (!active) return;
    const log = autonomy.log;
    if (log.length === 0) return;
    patchOrchestration(active.messageId, () => ({ progress: log.slice(-8) }));
  }, [autonomy.log, patchOrchestration]);

  useEffect(() => {
    const active = orchestrationRef.current;
    if (!active) return;

    const running = autonomy.isRunning;
    if (running) {
      active.seenRunning = true;
      return;
    }

    const state = autonomy.state;
    const matches = Boolean(
      state &&
        state.goal === active.goal &&
        (active.resumed || state.startedAt >= active.startedAt - 1_000)
    );
    if (!active.seenRunning && !matches) return;

    const status: OrchestrationStatus = !matches
      ? 'failed'
      : orchestrationStatusOfRun(state!.status, running);

    const milestones = autonomy.state?.milestones ?? [];
    const metrics = selectTaskMetrics(milestones);
    const touched = milestones.filter((milestone) =>
      milestone.attempts.some((attempt) => attempt.patchesApplied > 0)
    ).length;
    const tally = metrics.tallyText;
    const detail = matches
      ? `${tally}${touched ? ` · ${touched} touched files` : ''}`
      : 'The run did not start.';
    const content = !matches
      ? 'The autonomous run could not start. Check the key and folder, then try again.'
      : status === 'done'
        ? `Autonomous run finished: **${tally}**.`
        : status === 'stopped'
          ? `Autonomous run stopped. **${tally}** had settled.`
          : status === 'paused'
            ? `Autonomous run paused after **${tally}**. Resume continues from the milestone it left off at.`
            : `Autonomous run failed${autonomy.state?.error ? `: ${autonomy.state.error.replace(/\.$/, '')}` : ''}.`;

    const orchestrationWallMs = Math.max(1, Date.now() - active.startedAt);
    setMessages((previous) =>
      previous.map((message) =>
        message.id === active.messageId && message.orchestration
          ? {
              ...message,
              streaming: false,
              durationMs: orchestrationWallMs,
              content,
              orchestration: {
                ...message.orchestration,
                status,
                detail,
                summaryReport: undefined
              }
            }
          : message
      )
    );
    orchestrationRef.current = null;
    setIsGenerating(false);
    chatDispatchLockRef.current = false;
  }, [
    autonomy.isRunning,
    autonomy.state,
    patchOrchestration,
    setMessages
  ]);

  const handleChatSend = useCallback((
    queuedSubmission?: QueuedChatDraft,
    pastedTextsOverride?: PastedText[],
    externalAttachmentsOverride?: ExternalFileAttachment[],
    force = false
  ) => {
    const draftPastes = queuedSubmission?.pastedTexts ?? pastedTextsOverride ?? [];
    const draftExternal = queuedSubmission?.externalAttachments ?? externalAttachmentsOverride ?? [];
    const draftText = (queuedSubmission?.text ?? input).trim()
      || (draftPastes.length > 0 ? 'Use the pasted text.' : '')
      || (draftExternal.length > 0 ? 'Use the attached file(s).' : '');
    if (!draftText) return;
    const pasteBlock = draftPastes.length > 0
      ? `\n\n${draftPastes
        .map((paste) => `<pasted-text name="${paste.name}">\n${paste.content}\n</pasted-text>`)
        .join('\n\n')}`
      : '';
    const externalBlock = draftExternal.length > 0
      ? `\n\n${draftExternal
        .map((file) => `<attached-external-file name="${file.name}">\n${file.content}\n</attached-external-file>`)
        .join('\n\n')}`
      : '';
    const modelText = `${draftText}${pasteBlock}${externalBlock}`;
    const draftFiles = [...(queuedSubmission?.attachedFiles ?? attachedFiles)];
    const draftImage = queuedSubmission?.attachedImage ?? attachedImage;
    const draftSymbols = [...(queuedSubmission?.pinnedSymbols ?? pinnedSymbols)];
    const draftRefineMode = queuedSubmission?.refineMode ?? refineMode;
    const draftPendingRefine = queuedSubmission
      ? queuedSubmission.pendingRefine
      : pendingRefine ? { ...pendingRefine } : null;
    const submissionId = queuedSubmission?.id ?? makeId('queued-chat');
    const submission: QueuedChatDraft = {
      id: submissionId,
      text: draftText,
      attachedFiles: draftFiles,
      attachedImage: draftImage,
      pastedTexts: draftPastes,
      externalAttachments: draftExternal,
      pinnedSymbols: draftSymbols,
      pendingRefine: draftPendingRefine,
      refineMode: draftRefineMode,
      envelope: queuedSubmission?.envelope ?? createRequestEnvelope({
        id: submissionId,
        workspaceId: nativeWorkspaceId,
        prompt: draftText,
        targets: [
          ...draftFiles,
          ...draftSymbols.map((symbol) => `${symbol.name} (${symbol.file})`)
        ],
        permissionMode,
        refineMode: draftRefineMode,
        provider: byok.activeProvider,
        model: byok.selectedModel
      })
    };
    const text = submission.text;
    const frozen = submission;

    const busy = chatDispatchLockRef.current
      || isGenerating
      || autonomy.isRunning
      || Boolean(orchestrationRef.current);
    if (busy && !force) {
      const result = enqueueChatItem(queuedChatItemsRef.current, frozen);
      if (!result.accepted) {
        setToast(`Queue is full (${MAX_QUEUED_CHAT_MESSAGES} messages). Cancel one queued message before adding another.`);
        return;
      }
      queuedChatItemsRef.current = result.queue;
      setQueuedChatItems(result.queue);
      setInput('');
      setPendingRefine(null);
      setAttachedFiles([]);
      setAttachedImage(null);
      setPinnedSymbols([]);
      return;
    }

    const decision = decideOrchestration({
      prompt: modelText,
      mode: submission.refineMode,
      permissionMode: submission.envelope.permissionMode,
      workspaceFileCount: workspace.workspace?.diskFileTree?.length ?? workspace.files.length,
      hasKey: Boolean(byok.activeKey),
      canRun: Boolean(desktop && nativeWorkspaceId && workspaceRootPath),
      busy: autonomy.isRunning
    });

    chatDispatchLockRef.current = true;

    if (decision.kind === 'chat') {
      void handleSend(modelText, undefined, frozen).finally(() => {
        chatDispatchLockRef.current = false;
      }).catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : String(error);
        setToast(`Message could not start: ${reason}`);
        window.setTimeout(() => setToast(null), 5000);
      });
      return;
    }

    const timestamp = formatTime();
    const kind = decision.kind;
    const userMessage: ChatMessage = {
      id: makeId('user'),
      role: 'user',
      content: text,
      timestamp,
      refinedMeta: submission.pendingRefine
        ? { ...submission.pendingRefine, mode: submission.refineMode }
        : undefined,
      envelope: submission.envelope,
      attachments:
        submission.attachedFiles.length > 0
        || submission.pastedTexts.length > 0
        || (submission.externalAttachments?.length ?? 0) > 0
        || submission.pinnedSymbols.length > 0
          ? [
              ...submission.attachedFiles,
              ...submission.pastedTexts.map((paste) => `${paste.name} · pasted text`),
              ...(submission.externalAttachments ?? []).map((file) => `${file.name} · external file`),
              ...submission.pinnedSymbols.map((symbol) => `${symbol.name} (${symbol.file})`)
            ]
          : undefined
    };
    const orchestrationStartedAt = Date.now();
    const modelMessage: ChatMessage = {
      id: makeId('model'),
      role: 'model',
      content: '',
      timestamp,
      startedAt: orchestrationStartedAt,
      streaming: true,
      orchestration: {
        kind,
        status: 'planning',
        reason: decision.reason,
        progress: []
      }
    };

    setMessages((previous) => [
      ...previous.map((message) =>
        message.orchestration?.status === 'paused'
          ? {
              ...message,
              orchestration: {
                ...message.orchestration,
                status: 'stopped' as const,
                detail: 'Not resumable: a newer run replaced it.'
              }
            }
          : message
      ),
      userMessage,
      modelMessage
    ]);
    setInput('');
    setPendingRefine(null);
    setAttachedFiles([]);
    setPinnedSymbols([]);
    setIsGenerating(true);
    orchestrationRef.current = {
      messageId: modelMessage.id,
      goal: modelText,
      startedAt: orchestrationStartedAt,
      kind,
      seenRunning: false
    };
    trackedRunRef.current = { kind, goal: modelText };

    autonomy.start(modelText);
  }, [
    input,
    isGenerating,
    refineMode,
    permissionMode,
    workspace.workspace?.diskFileTree?.length,
    workspace.files.length,
    byok.activeKey,
    byok.activeProvider,
    byok.selectedModel,
    desktop,
    nativeWorkspaceId,
    workspaceRootPath,
    autonomy,
    handleSend,
    pendingRefine,
    attachedFiles,
    attachedImage,
    pinnedSymbols,
    setMessages,
    setInput,
    setPendingRefine,
    setAttachedFiles,
    setAttachedImage,
    setPinnedSymbols,
    setToast
  ]);

  const handleCancelQueuedChat = useCallback((id: string) => {
    const queue = removeQueuedChatItem(queuedChatItemsRef.current, id);
    queuedChatItemsRef.current = queue;
    setQueuedChatItems(queue);
  }, []);

  useEffect(() => {
    if (
      isGenerating
      || autonomy.isRunning
      || chatDispatchLockRef.current
      || orchestrationRef.current
    ) return;
    const result = dequeueChatItem(queuedChatItemsRef.current);
    if (!result.item) return;
    queuedChatItemsRef.current = result.queue;
    setQueuedChatItems(result.queue);
    const frozen = result.item.envelope;
    const current = createRequestEnvelope({
      id: frozen.id,
      workspaceId: nativeWorkspaceId,
      prompt: frozen.prompt,
      targets: frozen.targets,
      permissionMode,
      refineMode: result.item.refineMode,
      provider: byok.activeProvider,
      model: byok.selectedModel
    });
    const drift = envelopeDrift(frozen, current);
    if (drift.includes('workspace')) {
      setToast(`A queued request was written for a different workspace, so it was not sent. Re-send it here to run it (${describeEnvelopeDrift(drift)}).`);
      window.setTimeout(() => setToast(null), 6000);
      return;
    }
    const moved = drift.filter((entry) => entry !== 'workspace');
    if (moved.length > 0) {
      setToast(`Your queued request ran with the settings it was sent with — ${describeEnvelopeDrift(moved)} since then.`);
      window.setTimeout(() => setToast(null), 6000);
    }
    handleChatSend(result.item);
  }, [isGenerating, autonomy.isRunning, queuedChatItems, handleChatSend, nativeWorkspaceId, permissionMode, byok.activeProvider, byok.selectedModel, setToast]);

  const handleResumeBackgroundRun = useCallback(() => {
    const snapshot = resumeSnapshot;
    if (!snapshot) return;
    if (isGenerating || autonomy.isRunning) return;
    if (!desktop || !nativeWorkspaceId || !workspaceRootPath) return;
    if (!byok.activeKey) {
      openSettings('CHAT');
      return;
    }
    if (!canResumeBackgroundRun(snapshot, workspaceRootPath).ok) {
      snapshotStore.remove(snapshot.runId);
      setResumeSnapshot(null);
      return;
    }

    snapshotStore.remove(snapshot.runId);
    setResumeSnapshot(null);
    const modelMessage: ChatMessage = {
      id: makeId('model'),
      role: 'model',
      content: '',
      timestamp: formatTime(),
      streaming: true,
      orchestration: {
        kind: 'autonomy',
        status: 'planning',
        reason: 'Resuming the run that the previous app session left paused.',
        progress: []
      }
    };
    setMessages((previous) => [...previous, modelMessage]);
    setIsGenerating(true);
    orchestrationRef.current = {
      messageId: modelMessage.id,
      goal: snapshot.goal,
      startedAt: Date.now(),
      kind: 'autonomy',
      seenRunning: false,
      resumed: true
    };
    trackedRunRef.current = { kind: 'autonomy', goal: snapshot.goal };
    if (autonomy.state && autonomy.state.goal === snapshot.goal && autonomy.state.milestones.length > 0) {
      autonomy.resume();
    } else {
      autonomy.start(snapshot.goal);
    }
  }, [
    resumeSnapshot,
    isGenerating,
    autonomy,
    desktop,
    nativeWorkspaceId,
    workspaceRootPath,
    byok.activeKey,
    openSettings,
    snapshotStore,
    setMessages
  ]);

  const handleDismissBackgroundResume = useCallback(() => {
    if (resumeSnapshot) snapshotStore.remove(resumeSnapshot.runId);
    setResumeSnapshot(null);
  }, [resumeSnapshot, snapshotStore]);

  const fixTypeErrors = useCallback(
    (messageId: string) => {
      const diagnostics = typeFixOffers[messageId];
      if (!diagnostics?.length) return;
      const prompt = buildTypeFixPrompt({
        files: workspace.files.map((file) => ({ name: file.name, content: file.content })),
        diagnostics
      });
      if (!prompt) return;
      setTypeFixOffers((previous) => {
        const next = { ...previous };
        delete next[messageId];
        return next;
      });
      void handleSend(`${prompt.system}\n\n${prompt.user}`);
    },
    [typeFixOffers, workspace.files, handleSend, setTypeFixOffers]
  );

  const handleClearChat = useCallback(() => {
    const active = orchestrationRef.current;
    if (active) {
      autonomy.stop();
      orchestrationRef.current = null;
      chatDispatchLockRef.current = false;
    }
    abortRef.current?.abort();
    abortRef.current = null;
    if (isGenerating) setIsGenerating(false);
    queuedChatItemsRef.current = [];
    setQueuedChatItems([]);
    setMessages([]);
    setPatchSets([]);
    setResumePrefixes({});
    setPendingRefine(null);
    setAttachedFiles([]);
    setPinnedSymbols([]);
    if (restoreWorkspaceId) {
      clearConversation(historyStore, restoreWorkspaceId);
      void clearWorkspaceSubagents(restoreWorkspaceId);
    }
    setToast('Started a new chat.');
    window.setTimeout(() => setToast(null), 2500);
  }, [
    autonomy,
    historyStore,
    isGenerating,
    restoreWorkspaceId,
    setMessages,
    setPatchSets,
    setPendingRefine,
    setAttachedFiles,
    setPinnedSymbols,
    setToast
  ]);

  const handleRegenerate = useCallback(() => {
    if (isGenerating) return;
    let lastModelIndex = -1;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index].role === 'model') {
        lastModelIndex = index;
        break;
      }
    }
    if (lastModelIndex <= 0) return;

    let lastUserIndex = -1;
    for (let index = lastModelIndex - 1; index >= 0; index -= 1) {
      if (messages[index].role === 'user') {
        lastUserIndex = index;
        break;
      }
    }
    if (lastUserIndex < 0) return;

    const lastUser = messages[lastUserIndex];
    const frozen = lastUser.envelope;
    if (frozen) {
      const current = createRequestEnvelope({
        id: frozen.id,
        workspaceId: nativeWorkspaceId,
        prompt: frozen.prompt,
        targets: frozen.targets,
        permissionMode,
        refineMode: frozen.refineMode,
        provider: byok.activeProvider,
        model: byok.selectedModel
      });
      const check = retryCheck(frozen, current);
      const blocking = check.drift.filter((entry) => entry === 'workspace');
      if (blocking.length > 0) {
        setToast(`Regenerate would rebind this request (${describeEnvelopeDrift(blocking)}). Send it again as a new request instead.`);
        window.setTimeout(() => setToast(null), 6000);
        return;
      }
      if (check.drift.length > 0) {
        setToast(`Regenerating with your current settings — ${describeEnvelopeDrift(check.drift)} since the original request.`);
        window.setTimeout(() => setToast(null), 6000);
      }
    }
    const baseMessages = messages.slice(0, lastUserIndex);
    const history: ChatTurn[] = baseMessages
      .filter((message) => !message.streaming && message.content.trim())
      .map((message) => ({
        role: message.role === 'user' ? 'user' : 'assistant',
        content: message.content
      }));

    setMessages(baseMessages);
    setPendingRefine(null);
    void handleSend(lastUser.content, history);
  }, [handleSend, isGenerating, messages, nativeWorkspaceId, permissionMode, byok.activeProvider, byok.selectedModel, setMessages, setPendingRefine, setToast]);

  const handleResume = useCallback(
    async (messageId: string) => {
      if (isGenerating) return;
      const index = messages.findIndex((message) => message.id === messageId);
      if (index < 0) return;
      const target = messages[index];
      const prefix = (resumePrefixes[messageId] || target.content || '').trim();
      // Tool loop resume: re-run runToolRounds from the stored snapshot (provider_error,
      // step_cap, stuck). Skip the normal streamChat path.
      const toolLoopResume = toolLoopResumeRef.current[messageId];
      if (toolLoopResume) {
        delete toolLoopResumeRef.current[messageId];
        setResumePrefixes((previous) => {
          const next = { ...previous };
          delete next[messageId];
          return next;
        });

        const mode = getRefineMode(refineMode);
        const contextWindow =
          activeModel?.contextWindow || resolveContextWindow(byok.activeProvider, byok.selectedModel);
        const originUser = messages.slice(0, index).reverse().find((message) => message.role === 'user');
        const originPrompt = originUser?.content ?? prefix;
        const baseToolContext = getToolContextRef.current ? await getToolContextRef.current() : undefined;
        const resumeIntent = classifyTurnIntent({
          prompt: originPrompt,
          workspaceOpen: Boolean(workspace.workspace),
          previewActive: baseToolContext?.previewActive,
          activeJobCount: baseToolContext?.activeJobCount,
          terminalAwaitingInput: baseToolContext?.terminalAwaitingInput,
          hasActiveTerminal: baseToolContext?.hasActiveTerminal,
          checkpointCount: baseToolContext?.checkpointCount,
          hasGitRepo: baseToolContext?.hasGitRepo,
          webAvailable: baseToolContext?.webAvailable
        });
        const unlockedBundles = new Set<ToolBundleCategory>();
        const effectiveResumeKind =
          !mode.writesFiles && resumeIntent.kind === 'execution' ? 'advisory' : resumeIntent.kind;
        const readResumeMutationState = () => {
          if (!nativeWorkspaceId || effectiveResumeKind !== 'execution') {
            return { hasMutatedFiles: false, touchedFiles: [] as string[] };
          }
          const activeTurn = getTurn(nativeWorkspaceId);
          const staged = !isAutoSaveEnabled(nativeWorkspaceId) ? listPendingOverrides(nativeWorkspaceId) : [];
          const touched = new Set<string>([
            ...(activeTurn ? [...activeTurn.changed, ...activeTurn.created] : []),
            ...staged.map((entry) => entry.path)
          ]);
          const hasMutated = Boolean(
            (activeTurn && (activeTurn.changed.size > 0 || activeTurn.created.size > 0 || activeTurn.unknownWrites > 0))
            || staged.length > 0
          );
          return { hasMutatedFiles: hasMutated, touchedFiles: [...touched] };
        };
        const buildResumeToolContext = (ctx: WorkspaceToolContext | undefined): WorkspaceToolContext => {
          const live = readResumeMutationState();
          return {
            ...(ctx ??
              buildWorkspaceToolContext({
                filePaths: workspace.files.map((file) => file.name),
                workspaceOpen: Boolean(workspace.workspace)
              })),
            turnIntent: effectiveResumeKind,
            enabledBundles: resumeIntent.enabledBundles,
            unlockedBundles,
            isReadOnlyTurn: effectiveResumeKind !== 'execution',
            hasMutatedFiles: live.hasMutatedFiles,
            touchedFiles: live.touchedFiles
          };
        };
        const nativeTools = nativeToolDefinitions(Boolean(nativeWorkspaceId), buildResumeToolContext(baseToolContext));

        const resumeStartedAt = Date.now();
        setMessages((previous) =>
          previous.map((message) =>
            message.id === messageId ? { ...message, streaming: true, resumable: false, startedAt: message.startedAt ?? resumeStartedAt } : message
          )
        );
        setIsGenerating(true);

        const controller = new AbortController();
        abortRef.current = controller;
        chatDispatchLockRef.current = true;
        let toolLoopDone = false;

        let cachedResumeBaseCtx: WorkspaceToolContext | undefined = baseToolContext;
        let resumeContextStale = false;

        try {
          const loopResult = await runToolRounds({
            messages: toolLoopResume.messages,
            workspaceId: nativeWorkspaceId,
            maxRounds: toolLoopResume.maxRounds,
            external: mcpToolHandleRef.current ?? undefined,
            aborted: () => controller.signal.aborted,
            policy: { mode: effectiveResumeKind === 'execution' ? 'agent' : 'ask' },
            signal: controller.signal,
            onUnlockTools: (unlocked) => {
              for (const bundle of unlocked) unlockedBundles.add(bundle);
              resumeContextStale = true;
            },
            loopContextBudgetChars: computeLoopContextBudgetChars(
              contextWindow,
              resolveBudgetCapabilities(byok.activeProvider, byok.selectedModel).maxOutput ?? DEFAULT_MAX_OUTPUT,
              0,
              JSON.stringify(nativeTools).length
            ),
            stream: async (loopMessages: ChatTurn[], _round: number): Promise<{ text: string; error: string | null }> => {
              let roundText = '';
              let roundError: string | null = null;
              let streamedVisible = '';
              try {
                if (resumeContextStale || cachedResumeBaseCtx === undefined) {
                  cachedResumeBaseCtx = getToolContextRef.current ? await getToolContextRef.current() : cachedResumeBaseCtx;
                  resumeContextStale = false;
                }
                const roundNativeTools = nativeToolDefinitions(
                  Boolean(nativeWorkspaceId),
                  buildResumeToolContext(cachedResumeBaseCtx)
                );
                await streamChat({
                  provider: byok.activeProvider,
                  baseUrl: byok.baseUrl,
                  model: byok.selectedModel,
                  apiKey: byok.activeKey,
                  messages: loopMessages,
                  systemInstruction: toolLoopResume.messages.find((m) => m.role === 'system')?.content ?? undefined,
                  temperature: byok.temperature,
                  thinking: mode.thinking,
                  contextWindow,
                  signal: controller.signal,
                  toolDefinitions: roundNativeTools.length > 0 ? roundNativeTools : undefined
                }, {
                  onDelta: (chunk) => {
                    if (!chunk) return;
                    roundText += chunk;
                    const nextVisible = stripToolBlocks(roundText);
                    const added = nextVisible.slice(streamedVisible.length);
                    streamedVisible = nextVisible;
                    if (!added) return;
                    setMessages((previous) =>
                      previous.map((message) =>
                        message.id === messageId ? { ...message, content: message.content + added } : message
                      )
                    );
                  },
                  onReasoning: (chunk) => {
                    if (!chunk) return;
                    setMessages((previous) =>
                      previous.map((message) =>
                        message.id === messageId ? { ...message, reasoning: (message.reasoning ?? '') + chunk } : message
                      )
                    );
                  },
                  onToolCalls: (calls) => {
                    const normalized = calls.map((call) => ({
                      name: call.name,
                      args: repairAndParseNativeToolArgs(call.arguments)
                    }));
                    const serialized = JSON.stringify(normalized).replaceAll('`', '\\u0060');
                    roundText += `${roundText ? '\n\n' : ''}\`\`\`shadrox:tools\n${serialized}\n\`\`\``;
                  },
                  onDone: () => {
                    // usage is best-effort on resume
                  },
                  onError: (error) => { roundError = error; }
                });
              } catch (error) {
                if (!controller.signal.aborted) roundError = error instanceof Error ? error.message : 'Unknown error';
              }
              return { text: roundText, error: roundError };
            },
            applyRoundPatches: async (roundText: string) => {
              const visible = stripToolBlocks(roundText);
              if (visible.trim()) {
                resumeContextStale = true;
                await applyPatchesFromReply(messageId, visible, mode);
              }
            },
            onRound: (_round, text) => {
              const asked = parseToolBlocks(text).flatMap((block) => block.calls);
              if (asked.some((call) => STATE_CHANGING_TOOL_NAMES.has(call.name))) {
                resumeContextStale = true;
              }
            },
            onActivityUpdate: (nextActivity) => {
              setMessages((previous) => previous.map((message) => (
                message.id === messageId
                  ? { ...message, toolActivity: mergeLiveToolActivity(message.toolActivity, nextActivity) }
                  : message
              )));
            },
            onPlan: (taskPlan) => {
              setMessages((previous) => previous.map((message) => (
                message.id === messageId ? { ...message, taskPlan } : message
              )));
            },
            onStatus: (status) => {
              setActiveStatusMessage(status);
              setMessages((previous) => previous.map((message) => (
                message.id === messageId ? { ...message, activeStatus: status } : message
              )));
            }
          });
          toolLoopDone = true;

          if (loopResult.error && !controller.signal.aborted) {
            const err = loopResult.error;
            const lower = err.toLowerCase();
            const hint = /api key|authenticate|unauthorized|invalid.*key|permission denied|\b401\b|\b403\b/.test(lower)
              ? 'Check your key or model selection in Settings.'
              : /rate.?limit|quota|too many requests|\b429\b/.test(lower)
                ? 'Limits are usually per model — switch models in Settings or retry in a minute.'
                : 'Retry, or switch the model in Settings if it keeps happening.';
            setMessages((previous) =>
              previous.map((message) =>
                message.id === messageId
                  ? {
                      ...message,
                      streaming: false,
                      resumable: true,
                      content: `**Generation Error:** ${err}\n\n${hint}`,
                      toolActivity: loopResult.activity.length > 0 ? loopResult.activity : undefined,
                      toolRounds: loopResult.rounds,
                      taskPlan: loopResult.plan.length > 0 ? loopResult.plan : undefined,
                      selfHealingProof: loopResult.failureProof ?? message.selfHealingProof
                    }
                  : message
              )
            );
            setResumePrefixes((previous) => ({ ...previous, [messageId]: loopResult.text || '' }));
          } else {
            setMessages((previous) =>
              previous.map((message) =>
                message.id === messageId
                  ? {
                      ...message,
                      streaming: false,
                      resumable: false,
                      durationMs: Date.now() - (message.startedAt ?? resumeStartedAt),
                      content: composeLoopAnswer(loopResult, message.content),
                      toolActivity: loopResult.activity.length > 0 ? loopResult.activity : undefined,
                      toolRounds: loopResult.rounds,
                      taskPlan: loopResult.plan.length > 0 ? loopResult.plan : undefined,
                      finishedWith: loopResult.finish ?? undefined,
                      selfHealingProof: loopResult.failureProof ?? message.selfHealingProof
                    }
                  : message
              )
            );
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          const message = error instanceof Error ? error.message : 'Unknown error';
          const lower = message.toLowerCase();
          const hint = /api key|authenticate|unauthorized|invalid.*key|permission denied|\b401\b|\b403\b/.test(lower)
            ? 'Check your key or model selection in Settings.'
            : /rate.?limit|quota|too many requests|\b429\b/.test(lower)
              ? 'Limits are usually per model — switch models in Settings or retry in a minute.'
              : 'Retry, or switch the model in Settings if it keeps happening.';
          setMessages((previous) =>
            previous.map((message) =>
              message.id === messageId
                ? { ...message, streaming: false, resumable: true, content: `**Generation Error:** ${message}\n\n${hint}` }
                : message
            )
          );
          setResumePrefixes((previous) => ({ ...previous, [messageId]: '' }));
        } finally {
          setIsGenerating(false);
          setActiveStatusMessage(null);
          chatDispatchLockRef.current = false;
          abortRef.current = null;
        }
        return;
      }

      if (!prefix) return;

      const origin = messages.slice(0, index).reverse().find((message) => message.role === 'user');
      const frozenResume = origin?.envelope;
      if (frozenResume) {
        const now = createRequestEnvelope({
          id: frozenResume.id,
          workspaceId: nativeWorkspaceId,
          prompt: frozenResume.prompt,
          targets: frozenResume.targets,
          permissionMode,
          refineMode,
          provider: byok.activeProvider,
          model: byok.selectedModel
        });
        const resumeCheck = retryCheck(frozenResume, now);
        const blockingResume = resumeCheck.drift.filter((entry) => entry === 'workspace');
        if (blockingResume.length > 0) {
          setToast(`Resume would rebind this request (${describeEnvelopeDrift(blockingResume)}). Send it again as a new request instead.`);
          window.setTimeout(() => setToast(null), 6000);
          return;
        }
        if (resumeCheck.drift.length > 0) {
          setToast(`Resuming with your current settings — ${describeEnvelopeDrift(resumeCheck.drift)} since the original request.`);
          window.setTimeout(() => setToast(null), 6000);
        }
      }

      const mode = getRefineMode(refineMode);
      const history: ChatTurn[] = messages
        .slice(0, index)
        .filter((message) => !message.streaming && message.content.trim())
        .map((message) => ({
          role: message.role === 'user' ? 'user' : 'assistant',
          content: message.content
        }));

      const contextWindow =
        activeModel?.contextWindow || resolveContextWindow(byok.activeProvider, byok.selectedModel);
      const lastPrompt = [...history].reverse().find((turn) => turn.role === 'user')?.content ?? '';
      const fit = fitChatRequest({
        contextWindow,
        messages: history,
        system: await buildSystemContext(lastPrompt, mode),
        maxOutput: resolveBudgetCapabilities(byok.activeProvider, byok.selectedModel).maxOutput ?? DEFAULT_MAX_OUTPUT
      });
      setContextNotice(contextFitNotice(fit, byok.selectedModel));

      const resumeStartedAt = Date.now();
      setMessages((previous) =>
        previous.map((message) =>
          message.id === messageId ? { ...message, streaming: true, resumable: false, startedAt: message.startedAt ?? resumeStartedAt } : message
        )
      );
      setIsGenerating(true);

      const controller = new AbortController();
      abortRef.current = controller;

      let fullReply = prefix;
      let streamCompleted = false;

      try {
        await streamChat(
          {
            provider: byok.activeProvider,
            baseUrl: byok.baseUrl,
            model: byok.selectedModel,
            apiKey: byok.activeKey,
            messages: fit.messages,
            systemInstruction: fit.systemInstruction,
            temperature: byok.temperature,
            thinking: mode.thinking,
            contextWindow,
            signal: controller.signal,
            resumePrefix: prefix
          },
          {
            onDelta: (chunk) => {
              if (!chunk) return;
              fullReply += chunk;
              setMessages((previous) =>
                previous.map((message) =>
                  message.id === messageId ? { ...message, content: message.content + chunk } : message
                )
              );
            },
            onDone: (info) => {
              streamCompleted = true;
              setResumePrefixes((previous) => {
                const next = { ...previous };
                delete next[messageId];
                return next;
              });
              setMessages((previous) =>
                previous.map((message) =>
                  message.id === messageId
                    ? {
                        ...message,
                        streaming: false,
                        resumable: false,
                        durationMs: Date.now() - (message.startedAt ?? resumeStartedAt),
                        metrics: {
                          tokens: info.tokens,
                          inputTokens: info.inputTokens,
                          outputTokens: info.outputTokens,
                          model: info.model,
                          servedModel: info.servedModel ?? null,
                          usageState: Number.isFinite(info.inputTokens) && Number.isFinite(info.outputTokens) ? 'measured' : 'pending',
                          attempts: 1,
                          firstTokenMs: info.firstTokenMs ?? null,
                          durationMs: info.durationMs ?? null
                        }
                      }
                    : message
                )
              );
            },
            onError: () => {
              setMessages((previous) =>
                previous.map((message) =>
                  message.id === messageId ? { ...message, streaming: false, resumable: true } : message
                )
              );
              setResumePrefixes((previous) => ({ ...previous, [messageId]: fullReply }));
            }
          }
        );
      } catch {
        if (!controller.signal.aborted) {
          setMessages((previous) =>
            previous.map((message) =>
              message.id === messageId ? { ...message, streaming: false, resumable: true } : message
            )
          );
        }
      } finally {
        setIsGenerating(false);
        abortRef.current = null;
        if (streamCompleted) {
          applyPatchesFromReply(messageId, fullReply, mode);
        }
      }
    },
    [
      isGenerating,
      messages,
      resumePrefixes,
      refineMode,
      byok.activeKey,
      byok.activeProvider,
      byok.baseUrl,
      byok.selectedModel,
      byok.temperature,
      activeModel,
      applyPatchesFromReply,
      buildSystemContext,
      nativeWorkspaceId,
      permissionMode,
      setMessages,
      setToast
    ]
  );

  const handleBackgroundJob = useCallback(async (jobId?: string, runId?: string) => {
    if (!desktop || !nativeWorkspaceId || typeof desktop.jobControl !== 'function') return;
    if (!jobId && !runId) return;
    const res = await desktop.jobControl(nativeWorkspaceId, {
      action: 'background',
      ...(jobId ? { jobId } : {}),
      ...(runId ? { runId } : {})
    }).catch(() => null);
    if (!res?.ok) return;
    setMessages((previous) => previous.map((message) => {
      if (!message.toolActivity?.length) return message;
      let changed = false;
      const nextActivity = message.toolActivity.map((item) => {
        if ((jobId && item.jobId === jobId) || (runId && item.runId === runId)) {
          changed = true;
          return {
            ...item,
            jobId: res.jobId ?? item.jobId,
            backgrounded: true,
            status: 'backgrounded' as const
          };
        }
        return item;
      });
      return changed ? { ...message, toolActivity: nextActivity } : message;
    }));
  }, [desktop, nativeWorkspaceId, setMessages]);

  const handleStopJob = useCallback(async (jobId?: string, runId?: string) => {
    if (!desktop || !nativeWorkspaceId || typeof desktop.jobControl !== 'function') return;
    if (!jobId && !runId) return;
    await desktop.jobControl(nativeWorkspaceId, {
      action: 'stop',
      ...(jobId ? { jobId } : {}),
      ...(runId ? { runId } : {})
    }).catch(() => null);
    setMessages((previous) => previous.map((message) => {
      if (!message.toolActivity?.length) return message;
      let changed = false;
      const nextActivity = message.toolActivity.map((item) => {
        if ((jobId && item.jobId === jobId) || (runId && item.runId === runId)) {
          changed = true;
          return {
            ...item,
            ok: false,
            error: item.error ?? 'Stopped by user.',
            status: 'failed' as const
          };
        }
        return item;
      });
      return changed ? { ...message, toolActivity: nextActivity } : message;
    }));
  }, [desktop, nativeWorkspaceId, setMessages]);

  const handleStop = useCallback(() => {
    if (desktop && nativeWorkspaceId && typeof desktop.jobControl === 'function') {
      for (const message of messages) {
        if (!message.streaming || !message.toolActivity?.length) continue;
        for (const item of message.toolActivity) {
          if (item.status === 'running' && (item.jobId || item.runId)) {
            void desktop.jobControl(nativeWorkspaceId, {
              action: 'stop',
              ...(item.jobId ? { jobId: item.jobId } : {}),
              ...(item.runId ? { runId: item.runId } : {})
            }).catch(() => {});
          }
        }
      }
    }
    abortRef.current?.abort();
    abortRef.current = null;
    chatDispatchLockRef.current = false;
    setActiveStatusMessage(null);
    setIsGenerating(false);
    setMessages((previous) =>
      previous.map((message) => message.streaming
        ? { ...message, streaming: false, resumable: false, content: message.content || 'Generation stopped.' }
        : message)
    );
  }, [desktop, messages, nativeWorkspaceId, setMessages]);

  const handleStopAll = useCallback(() => {
    const active = orchestrationRef.current;
    if (active) {
      autonomy.stop();
      setMessages((previous) =>
        previous.map((message) =>
          message.id === active.messageId && message.orchestration
            ? {
                ...message,
                streaming: false,
                content: message.content || 'Autonomous run stopped.',
                orchestration: {
                  ...message.orchestration,
                  status: 'stopped',
                  detail: 'Stopped by you.'
                }
              }
            : message
        )
      );
      orchestrationRef.current = null;
      chatDispatchLockRef.current = false;
    }
    handleStop();
  }, [autonomy, handleStop, setMessages]);

  const handleDirectSend = useCallback((
    pastedTextsOverride?: PastedText[],
    externalAttachmentsOverride?: ExternalFileAttachment[]
  ) => {
    handleStopAll();
    chatDispatchLockRef.current = false;
    orchestrationRef.current = null;
    setIsGenerating(false);
    handleChatSend(undefined, pastedTextsOverride, externalAttachmentsOverride, true);
  }, [handleStopAll, handleChatSend]);

  const handlePauseOrchestration = useCallback(() => {
    const active = orchestrationRef.current;
    if (!active) return;
    autonomy.pause();
  }, [autonomy]);

  const handleResumeOrchestration = useCallback((messageId: string) => {
    const paused = autonomy.state;
    if (!paused || paused.status !== 'paused' || paused.milestones.length === 0) return;
    if (isGenerating || autonomy.isRunning) return;
    if (!desktop || !nativeWorkspaceId || !workspaceRootPath) {
      setToast('A paused run continues in the folder it started in.');
      window.setTimeout(() => setToast(null), 5000);
      return;
    }
    if (!byok.activeKey) {
      openSettings('CHAT');
      return;
    }

    setMessages((previous) =>
      previous.map((message) =>
        message.id === messageId && message.orchestration
          ? {
              ...message,
              streaming: true,
              content: '',
              orchestration: {
                ...message.orchestration,
                status: 'running',
                detail: 'Resuming from the milestone it paused at.'
              }
            }
          : message
      )
    );
    setIsGenerating(true);
    chatDispatchLockRef.current = true;
    orchestrationRef.current = {
      messageId,
      goal: paused.goal,
      startedAt: Date.now(),
      kind: 'autonomy',
      seenRunning: false,
      resumed: true
    };
    trackedRunRef.current = { kind: 'autonomy', goal: paused.goal };
    autonomy.resume();
  }, [
    autonomy,
    isGenerating,
    desktop,
    nativeWorkspaceId,
    workspaceRootPath,
    byok.activeKey,
    openSettings,
    setMessages,
    setToast
  ]);

  return {
    isGenerating,
    queuedChatItems,
    contextNotice,
    setContextNotice,
    activeStatusMessage,
    resumeSnapshot,
    autonomy,
    chatDispatchLockRef,
    handleSend,
    handleChatSend,
    handleDirectSend,
    handleCancelQueuedChat,
    handleClearChat,
    handleRegenerate,
    handleResume,
    handleStopAll,
    handleBackgroundJob,
    handleStopJob,
    handlePauseOrchestration,
    handleResumeOrchestration,
    handleResumeBackgroundRun,
    handleDismissBackgroundResume,
    fixTypeErrors
  };
}
