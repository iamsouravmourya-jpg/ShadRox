import { Suspense, lazy, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AlertCircle, ChevronUp, FolderOpen, Terminal as TerminalIcon, Trash2, X } from 'lucide-react';
import type {
  DefinitionNavigation,
  EditorQuickFixActions,
  EditorSymbolActions
} from '../CodeEditor';

const CodeEditor = lazy(() =>
  import('../CodeEditor').then((mod) => ({ default: mod.CodeEditor }))
);
const TerminalPanel = lazy(() =>
  import('../TerminalPanel').then((mod) => ({ default: mod.TerminalPanel }))
);
import type { RevealTarget } from '../../hooks/useLanguageActions';
import type { useOutline } from '../../hooks/useOutline';
import type { useWorkspace } from '../../hooks/useWorkspace';
import type { ConflictChoice } from '../../lib/conflicts';
import type { ConflictHunk } from '../../lib/conflicts';
import type { PendingChangeEntry } from '../../lib/agent/pendingChanges';
import type { DesktopDiagnostic, OutlineSymbol, SemanticToken, ShadRoxDesktopAPI } from '../../lib/desktop';
import type { ProviderId } from '../../lib/providers';
import { StagedReviewOverlay } from './StagedReviewOverlay';
import { getPreviewConsoleSnapshot, subscribePreviewConsole } from '../../lib/previewConsoleStore';
import {
  TERMINAL_MIN_HEIGHT,
  readTerminalHeight,
  terminalHeightFromDrag,
  terminalHeightFromKey,
  writeTerminalHeight
} from '../../lib/terminal/dockHeight';

export interface EditorWorkspacePaneProps {
  isPreviewOpen: boolean;
  isPreviewFullscreen: boolean;
  previewPane: ReactNode;
  workspace: ReturnType<typeof useWorkspace>;
  desktop: ShadRoxDesktopAPI | null;
  nativeWorkspaceId: string | null;
  conflictHunks: ConflictHunk[];
  unmergedPaths: string[];
  onResolveConflicts: (choice: ConflictChoice) => void;
  onBackToHub: () => void;
  onNewFile: () => void;
  onSaveAll: () => void;
  revealTarget: RevealTarget | null;
  editorAi: {
    provider: ProviderId;
    baseUrl: string;
    model: string;
    apiKey: string;
    completionEnabled: boolean;
    onToggleCompletion: () => void;
    temperature: number;
    hasCredential: boolean;
  };
  activeDiagnostics: DesktopDiagnostic[];
  onDefinitionRequest: (line: number, character: number) => Promise<DefinitionNavigation | null>;
  activeSemanticTokens: SemanticToken[];
  outlineEnabled: boolean;
  outline: ReturnType<typeof useOutline>;
  onSelectOutlineSymbol: (symbol: OutlineSymbol) => void;
  editorSymbols: EditorSymbolActions | undefined;
  editorQuickFixes: EditorQuickFixActions | undefined;
  sidebarPanel: ReactNode;
  isTerminalOpen: boolean;
  terminalAvailable: boolean;
  onCloseTerminal: () => void;
  isConsoleDockOpen: boolean;
  activeDockTab: 'terminal' | 'console';
  onSelectDockTab: (tab: 'terminal' | 'console') => void;
  onCloseConsoleDock: () => void;
  onClearPreviewConsole: () => void;
  reviewEntry: PendingChangeEntry | null;
  reviewBusy?: boolean;
  onAcceptReview: (path: string) => void;
  onRejectReview: (path: string) => void;
  onCloseReview: () => void;
}

function getDockStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function EditorWorkspacePane({
  isPreviewOpen,
  isPreviewFullscreen,
  previewPane,
  workspace,
  desktop,
  nativeWorkspaceId,
  conflictHunks,
  unmergedPaths,
  onResolveConflicts,
  onBackToHub,
  onNewFile,
  onSaveAll,
  revealTarget,
  editorAi,
  activeDiagnostics,
  onDefinitionRequest,
  activeSemanticTokens,
  outlineEnabled,
  outline,
  onSelectOutlineSymbol,
  editorSymbols,
  editorQuickFixes,
  sidebarPanel,
  isTerminalOpen,
  terminalAvailable,
  onCloseTerminal,
  isConsoleDockOpen,
  activeDockTab,
  onSelectDockTab,
  onCloseConsoleDock,
  onClearPreviewConsole,
  reviewEntry,
  reviewBusy,
  onAcceptReview,
  onRejectReview,
  onCloseReview
}: EditorWorkspacePaneProps) {
  const consoleEntries = useSyncExternalStore(
    subscribePreviewConsole,
    getPreviewConsoleSnapshot,
    getPreviewConsoleSnapshot
  );
  const terminalAvailableHere = Boolean(isTerminalOpen && terminalAvailable && desktop && nativeWorkspaceId);
  const showDock = terminalAvailableHere || isConsoleDockOpen;
  const effectiveDockTab: 'terminal' | 'console' = terminalAvailableHere
    ? (isConsoleDockOpen ? activeDockTab : 'terminal')
    : 'console';

  const [dockHeight, setDockHeight] = useState(() => readTerminalHeight(getDockStorage(), window.innerHeight));
  const dockHeightRef = useRef(dockHeight);
  dockHeightRef.current = dockHeight;
  const dockDragRef = useRef<{ pointerId: number; startY: number; startHeight: number } | null>(null);

  const startDockDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    dockDragRef.current = { pointerId: event.pointerId, startY: event.clientY, startHeight: dockHeightRef.current };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveDockDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dockDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setDockHeight(terminalHeightFromDrag(drag.startHeight, event.clientY - drag.startY, window.innerHeight));
  };
  const endDockDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dockDragRef.current?.pointerId !== event.pointerId) return;
    dockDragRef.current = null;
    writeTerminalHeight(getDockStorage(), dockHeightRef.current);
  };

  return (
    <div
      className={
        isPreviewOpen && isPreviewFullscreen
          ? 'fixed inset-0 z-50 flex flex-col bg-base'
          : 'order-2 flex-1 min-w-0 min-h-0 flex flex-col'
      }
    >
      {isPreviewOpen ? (
        <div className="flex-1 min-h-0 flex flex-col">{previewPane}</div>
      ) : (
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          {workspace.files.length === 0 && workspace.workspace?.kind !== 'folder' ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center px-6">
              <div className="grid size-12 place-items-center rounded-2xl border border-line-2 bg-overlay">
                <FolderOpen className="w-5 h-5 text-accent" />
              </div>
              <p className="mt-3 text-xs text-ink-3">No files open in workspace.</p>
              <button
                type="button"
                onClick={onBackToHub}
                className="mt-3 text-[11px] text-accent hover:text-accent cursor-pointer"
              >
                Open folder or files
              </button>
            </div>
          ) : (
            <>
              {conflictHunks.length > 0 && (
                <div className="shrink-0 flex flex-wrap items-center gap-2 border-b border-warn/30 bg-warn/10 px-3 py-1.5 text-[11px] text-warn">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {conflictHunks.length} merge conflict{conflictHunks.length === 1 ? '' : 's'} in{' '}
                    <span className="font-mono">{workspace.activeFile?.name}</span>
                    {unmergedPaths.length > 1 ? ` · ${unmergedPaths.length} files unmerged in git` : ''}
                  </span>
                  <div className="ml-auto flex items-center gap-1">
                    {(['ours', 'theirs', 'both'] as ConflictChoice[]).map((choice) => (
                      <button
                        key={choice}
                        type="button"
                        onClick={() => onResolveConflicts(choice)}
                        className="rounded border border-warn/30 px-2 py-0.5 text-[10px] uppercase tracking-wide text-warn transition-colors hover:bg-warn/20 cursor-pointer"
                      >
                        {choice === 'both' ? 'Both' : choice === 'ours' ? 'Ours' : 'Theirs'}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className={`relative flex-1 min-w-0 min-h-0 ${workspace.editorGroups.length > 1 ? 'flex flex-row' : 'flex flex-col'}`}>
                <Suspense fallback={<div className="flex-1 bg-base p-4 text-xs text-ink-4">Loading editor…</div>}>
                  {workspace.editorGroups.map((group, groupIndex) => {
                    const groupActiveIndex = group.activePath
                      ? workspace.files.findIndex((file) => file.name === group.activePath)
                      : -1;
                    const tabIndices = group.tabs
                      .map((path) => workspace.files.findIndex((file) => file.name === path))
                      .filter((index) => index >= 0);
                    return (
                      <CodeEditor
                        key={`editor-group-${groupIndex}`}
                        files={workspace.files}
                        activeFileIndex={groupActiveIndex}
                        activeFilePath={group.activePath}
                        visibleTabIndices={tabIndices}
                        editorGroupIndex={groupIndex}
                        editorGroupCount={workspace.editorGroups.length}
                        pinnedTabs={group.pinnedTabs}
                        hideSidebar={groupIndex > 0}
                        dirtyFiles={workspace.dirtyFiles}
                        canWriteToDisk={workspace.canWriteToDisk}
                        isSaving={workspace.isSaving}
                        onSelectFile={(index) => workspace.selectFile(index, groupIndex)}
                        onFocusGroup={workspace.focusEditorGroup}
                        onSplitEditor={workspace.splitEditor}
                        onCloseEditorGroup={workspace.closeEditorGroup}
                        onReorderTabs={workspace.reorderEditorTabs}
                        onTogglePinnedTab={workspace.togglePinnedTab}
                        onCloseFile={workspace.closeFile}
                        onCloseTab={workspace.closeTab}
                        onChangeContent={workspace.updateActiveContent}
                        onDeleteFile={workspace.deleteFile}
                        onNewFile={onNewFile}
                        onCreateDirectory={workspace.createDirectory}
                        onDeleteEntry={workspace.deleteWorkspaceEntry}
                        onSaveAll={onSaveAll}
                        onRenameFile={(from, to) => void workspace.renameFile(from, to)}
                        onRevertFile={() => void workspace.revertActiveFile()}
                        revealTarget={revealTarget}
                        workspaceName={workspace.workspace?.name}
                        workspaceKind={workspace.workspace?.kind}
                        diskFileCount={workspace.workspace?.diskFileCount}
                        diskFileCountTruncated={workspace.workspace?.diskFileCountTruncated}
                        nativeDirectoryPages={workspace.workspace?.kind === 'folder' ? workspace.directoryPages : undefined}
                        loadingDirectories={workspace.loadingDirectories}
                        onLoadDirectory={(path, cursor) => void workspace.loadDirectory(path, cursor)}
                        onOpenPath={(path) => void workspace.openFile(path, groupIndex)}
                        editorAi={editorAi}
                        diagnostics={workspace.activeEditorGroup === groupIndex ? activeDiagnostics : []}
                        onDefinitionRequest={onDefinitionRequest}
                        semanticTokens={workspace.activeEditorGroup === groupIndex ? activeSemanticTokens : []}
                        outlineAvailable={outlineEnabled}
                        outlineSymbols={outline.symbols}
                        isOutlineLoading={outline.isLoading}
                        outlineError={outline.error}
                        onSelectOutlineSymbol={onSelectOutlineSymbol}
                        symbols={editorSymbols}
                        quickFixes={editorQuickFixes}
                        sidebarPanel={groupIndex === 0 ? sidebarPanel : undefined}
                      />
                    );
                  })}
                </Suspense>
                {reviewEntry && (
                  <StagedReviewOverlay
                    entry={reviewEntry}
                    busy={reviewBusy}
                    onAccept={onAcceptReview}
                    onReject={onRejectReview}
                    onClose={onCloseReview}
                  />
                )}
              </div>
            </>
          )}
        </div>
      )}
      {showDock && (
        <div
          className="shrink-0 flex flex-col overflow-hidden border-t border-line bg-base"
          style={{ height: dockHeight }}
        >
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize bottom panel"
            aria-valuenow={dockHeight}
            aria-valuemin={TERMINAL_MIN_HEIGHT}
            tabIndex={0}
            onPointerDown={startDockDrag}
            onPointerMove={moveDockDrag}
            onPointerUp={endDockDrag}
            onPointerCancel={endDockDrag}
            onKeyDown={(event) => {
              if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault();
              setDockHeight(terminalHeightFromKey(dockHeightRef.current, event.key, window.innerHeight));
              writeTerminalHeight(getDockStorage(), dockHeightRef.current);
            }}
            className="group h-1.5 shrink-0 cursor-row-resize bg-overlay-2 hover:bg-ok/40 focus:bg-ok/60 focus:outline-none"
            title="Drag to resize bottom panel"
          >
            <div className="flex h-full items-center justify-center opacity-0 group-hover:opacity-100">
              <ChevronUp className="h-2.5 w-2.5 text-ok" />
            </div>
          </div>
          <div className="flex h-7 shrink-0 items-center gap-1 border-b border-line bg-surface-2/60 px-2">
            {terminalAvailableHere && (
              <button
                type="button"
                onClick={() => onSelectDockTab('terminal')}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium transition-colors cursor-pointer ${
                  effectiveDockTab === 'terminal' ? 'bg-overlay text-ink' : 'text-ink-3 hover:text-ink'
                }`}
              >
                <TerminalIcon className="h-3 w-3" />
                Terminal
              </button>
            )}
            <button
              type="button"
              onClick={() => onSelectDockTab('console')}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium transition-colors cursor-pointer ${
                effectiveDockTab === 'console' ? 'bg-overlay text-ink' : 'text-ink-3 hover:text-ink'
              }`}
            >
              Preview Console
              {consoleEntries.length > 0 && <span className="text-[9px] text-ink-3">({consoleEntries.length})</span>}
            </button>
            <div className="ml-auto flex items-center gap-1">
              {effectiveDockTab === 'console' && consoleEntries.length > 0 && (
                <button
                  type="button"
                  onClick={onClearPreviewConsole}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-ink-4 hover:bg-overlay hover:text-ink cursor-pointer"
                  title="Clear preview console"
                  aria-label="Clear preview console"
                >
                  <Trash2 className="h-3 w-3" />
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (effectiveDockTab === 'terminal' && terminalAvailableHere) {
                    onCloseTerminal();
                  } else {
                    onCloseConsoleDock();
                  }
                }}
                className="rounded p-0.5 text-ink-4 hover:bg-overlay hover:text-ink cursor-pointer"
                title={effectiveDockTab === 'terminal' && terminalAvailableHere ? 'Close terminal' : 'Close preview console'}
                aria-label={effectiveDockTab === 'terminal' && terminalAvailableHere ? 'Close terminal' : 'Close preview console'}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden">
            {effectiveDockTab === 'terminal' && terminalAvailableHere ? (
              <Suspense fallback={<div className="h-full bg-base px-3 py-2 text-xs text-ink-4">Loading terminal…</div>}>
                <TerminalPanel
                  key={nativeWorkspaceId}
                  desktop={desktop!}
                  workspaceId={nativeWorkspaceId!}
                  workspaceName={workspace.workspace?.name ?? 'Workspace'}
                  onClose={onCloseTerminal}
                  embeddedInDock
                />
              </Suspense>
            ) : (
              <div className="h-full overflow-auto bg-base px-3 py-2 font-mono text-[11px]">
                {consoleEntries.length === 0 ? (
                  <span className="text-ink-4">No preview console output yet.</span>
                ) : (
                  consoleEntries.map((entry, index) => (
                    <div
                      key={index}
                      className={`flex gap-2 ${
                        entry.type === 'error' ? 'text-danger' : entry.type === 'warn' ? 'text-warn' : 'text-ink-2'
                      }`}
                    >
                      <span className="shrink-0 text-ink-4">{entry.timestamp}</span>
                      <span className="whitespace-pre-wrap break-words">{entry.message}</span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
