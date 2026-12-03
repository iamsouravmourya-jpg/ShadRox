/**
 * AI commit messages. Uses the read-only git bridge when the workspace is a
 * real repository, and falls back to the editor's dirty-file list in the
 * browser so the feature works everywhere.
 */
import { getDesktopBridge } from './desktop';
import { scrubWorkspaceText } from './envSafety';
import { isDiffExcluded, isLockfile } from './generatedFiles';
import type { ProviderId } from './providers';

export interface CommitAiOptions {
  provider: ProviderId;
  /** Base URL of a BYOK custom endpoint. */
  baseUrl?: string;
  model: string;
  apiKey?: string;
}

export interface CommitSource {
  status: string;
  diff: string;
  log: string;
}

/** The API rejects a commit diff over 60k; stay well under it after reduction. */
export const COMMIT_DIFF_MAX_CHARS = 45_000;

/** The `b/<path>` of a `diff --git a/<path> b/<path>` header line. */
function diffSectionPath(section: string): string | null {
  const header = section.split('\n', 1)[0] ?? '';
  const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(header);
  return match ? match[2] : null;
}

/** Split a unified diff into per-file sections, each starting at `diff --git`. */
function splitDiffSections(diff: string): string[] {
  const lines = diff.split('\n');
  const sections: string[] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      if (current.length > 0) sections.push(current.join('\n'));
      current = [line];
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) sections.push(current.join('\n'));
  return sections;
}

/**
 * Reduce a raw git diff for the commit-message AI: drop lockfiles and binaries
 * (replaced by a one-line marker — their status is already in the status field)
 * and cap the remaining code diff so the request never trips the API's 60k
 * limit.
 */
export function reduceCommitDiff(rawDiff: string, maxChars = COMMIT_DIFF_MAX_CHARS): string {
  if (!rawDiff) return '';
  const kept: string[] = [];
  for (const section of splitDiffSections(rawDiff)) {
    const path = diffSectionPath(section);
    if (path && isDiffExcluded(path)) {
      kept.push(`[${isLockfile(path) ? 'lockfile' : 'binary'}] ${path} — diff omitted`);
      continue;
    }
    kept.push(section);
  }
  let out = kept.join('');
  if (out.length > maxChars) {
    out = `${out.slice(0, maxChars)}\n… diff truncated at ${maxChars} chars`;
  }
  return out;
}

/** Builds the commit context from git (desktop) or from unsaved editor buffers. */
export async function collectCommitContext(
  workspaceId: string | null,
  dirtyFiles: string[],
  files: Array<{ name: string; content: string }>
): Promise<CommitSource> {
  const desktop = getDesktopBridge();
  if (desktop && workspaceId) {
    const snapshot = await desktop.gitRead(workspaceId);
    if (snapshot.isRepo) {
      return { status: snapshot.status, diff: reduceCommitDiff(snapshot.diff), log: snapshot.log };
    }
  }

  const status = dirtyFiles.length
    ? dirtyFiles.map((name) => `M ${name}`).join('\n')
    : files.map((file) => `A ${file.name}`).join('\n');
  return { status, diff: '', log: '' };
}

export async function generateCommitMessage(
  source: CommitSource,
  ai: CommitAiOptions
): Promise<string> {
  const response = await fetch('/api/ai/commit-message', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      status: scrubWorkspaceText(source.status),
      diff: scrubWorkspaceText(source.diff),
      log: scrubWorkspaceText(source.log),
      ...ai
    })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error || 'Commit message generation failed.');
  return typeof data?.message === 'string' ? data.message : '';
}
