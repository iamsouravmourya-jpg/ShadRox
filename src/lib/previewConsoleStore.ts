/**
 * A tiny external store that mirrors the preview's console output so the bottom
 * dock (EditorWorkspacePane) can show a `Preview Console` tab alongside the
 * Terminal. PreviewPane pushes its displayed log lines here; the dock subscribes.
 */

export interface PreviewConsoleEntry {
  type: 'log' | 'error' | 'warn';
  message: string;
  timestamp: string;
}

let entries: PreviewConsoleEntry[] = [];
let signature = '';
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* subscriber isolation */
    }
  }
}

/** Replace the mirrored console snapshot; no-ops when the content is unchanged. */
export function setPreviewConsoleEntries(next: PreviewConsoleEntry[]): void {
  const nextSignature = next.map((e) => `${e.type}\u0000${e.timestamp}\u0000${e.message}`).join('\u0001');
  if (nextSignature === signature) return;
  signature = nextSignature;
  entries = next.slice(-200);
  emit();
}

export function clearPreviewConsoleEntries(): void {
  if (entries.length === 0 && signature === '') return;
  entries = [];
  signature = '';
  emit();
}

export function getPreviewConsoleSnapshot(): PreviewConsoleEntry[] {
  return entries;
}

export function subscribePreviewConsole(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}