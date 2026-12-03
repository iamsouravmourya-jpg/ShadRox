import { isProtectedAgentWritePath } from '../agents/applyPolicy';
import { getDesktopBridge, type ShadRoxDesktopAPI, type WorkspaceTextEdit } from '../desktop';
import { relativeToRoot } from '../diagnostics';
import { groupEditsByFile, planFileEdits } from '../editor/edits';
import type { MapInputFile } from '../repoMap';
import { buildOryTree, dependentsFromGraph, getCachedOryGraph } from './repoMap';
import { mapCandidates } from '../repoMap';
import { getPendingChange, isAutoSaveEnabled, listPendingOverrides, stagePendingChange } from './pendingChanges';
import { placeholderDiagnostics } from './placeholderLint';
import { enumerateWorkspaceFiles } from './semanticIndex';
import type { ToolDefinition, ToolOutcome } from './tools';

/**
 * Compiler-API code intelligence for the agent: find_references,
 * go_to_definition and rename_symbol.
 *
 * The TypeScript language service already lives in the main process
 * (electron/ts-service.cjs, TypeScript compiler API) and the desktop bridge
 * exposes it as definition/references/rename/workspaceSymbols. This module is
 * the agent-facing half: it resolves a symbol or a 1-based file:line into the
 * 0-based position the service wants, calls the real service, validates with
 * verifyChangeSet + placeholderDiagnostics, and atomically stages or commits
 * renames directly.
 */

const TS_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
const MAX_REFERENCES = 200;
const MAX_OUTPUT_CHARS = 22_000;
const RESERVED_WORDS = new Set([
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else',
  'enum', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof',
  'new', 'null', 'return', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void',
  'while', 'with', 'yield', 'let', 'static', 'implements', 'interface', 'package', 'private', 'protected', 'public'
]);

/** The language service answers with absolute paths; the host registers the
 * workspace root so results can be expressed workspace-relative. */
let workspaceRoot: string | null = null;
export function setCodeIntelRoot(rootPath: string | null): void {
  workspaceRoot = rootPath;
}

function refusal(message: string): ToolOutcome {
  return { ok: false, content: '', error: message, refused: true };
}

function extensionOf(path: string): string {
  const name = path.replace(/\\/g, '/').split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot).toLowerCase() : '';
}

function isSupportedFile(path: string): boolean {
  return TS_EXTENSIONS.has(extensionOf(path));
}

function notSupported(path: string): ToolOutcome {
  return refusal(`code_intel supports TypeScript/JavaScript files only (.ts/.tsx/.js/.jsx and variants). "${path}" is not supported yet — use search_text and read_file for that file instead. No result was guessed.`);
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function normalizeCodeIntelPath(value: unknown): string | null {
  const raw = asString(value);
  return raw ? raw.replace(/\\/g, '/').replace(/^\.\//, '') : null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function readEffective(
  desktop: ShadRoxDesktopAPI,
  workspaceId: string,
  normalizedPath: string
): Promise<{ content: string; version: string }> {
  const staged = getPendingChange(workspaceId, normalizedPath);
  if (staged) {
    return { content: staged.content, version: staged.originalVersion ?? 'staged' };
  }
  const read = await desktop.readFile(workspaceId, normalizedPath);
  return { content: read.content, version: read.version };
}

function asLine(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const line = Math.trunc(value);
  return line >= 1 ? line : null;
}

interface Position {
  line: number;
  character: number;
}

/** Identifier occurrences on one line, with their 0-based columns. */
function identifiersOnLine(lineText: string): Array<{ name: string; character: number }> {
  const found: Array<{ name: string; character: number }> = [];
  const pattern = /[A-Za-z_$][A-Za-z0-9_$]*/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(lineText)) !== null) {
    found.push({ name: match[0], character: match.index });
  }
  return found;
}

/**
 * Resolve the 0-based position the language service needs. An explicit symbol
 * on the named line wins; otherwise the first identifier on that line is used
 * (the editor's own go-to-definition convention).
 */
function positionOnLine(lineText: string, symbol: string | null, line: number): Position | null {
  const identifiers = identifiersOnLine(lineText);
  if (identifiers.length === 0) return null;
  const chosen = symbol
    ? identifiers.find((entry) => entry.name === symbol) ?? null
    : identifiers[0];
  if (!chosen) return null;
  return { line: line - 1, character: chosen.character };
}

/** Find a declaration-looking occurrence of `symbol` in the file, else the first. */
function declarationPosition(content: string, symbol: string): Position | null {
  const lines = content.split('\n');
  const safeSymbol = escapeRegExp(symbol);
  const symbolBoundary = /^[A-Za-z0-9_]/.test(symbol) ? `\\b${safeSymbol}` : safeSymbol;
  const symbolEnd = /[A-Za-z0-9_]$/.test(symbol) ? `${symbolBoundary}\\b` : symbolBoundary;
  const declaration = new RegExp(`\\b(?:const|let|var|function|class|interface|type|enum|namespace)\\s+${symbolEnd}`);
  const importExport = new RegExp(`\\b(?:import|export)\\b[^;\\n]*${symbolEnd}`);
  let first: Position | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    const identifiers = identifiersOnLine(lines[index]).filter((entry) => entry.name === symbol);
    if (identifiers.length === 0) continue;
    const position = { line: index, character: identifiers[0].character };
    if (!first) first = position;
    if (declaration.test(lines[index]) || importExport.test(lines[index])) return position;
  }
  return first;
}

async function resolveSymbolPosition(
  desktop: ShadRoxDesktopAPI,
  workspaceId: string,
  symbol: string,
  file: string | null
): Promise<{ path: string; position: Position } | null> {
  if (file) {
    const read = await readEffective(desktop, workspaceId, file);
    const position = declarationPosition(read.content, symbol);
    return position ? { path: file, position } : null;
  }
  const symbols = await desktop.workspaceSymbols(workspaceId, symbol);
  const exact = symbols.filter((entry) => entry.name === symbol);
  const best = exact[0] ?? symbols[0];
  if (!best) return null;
  const path = relativeToRoot(workspaceRoot, best.file) ?? best.file;
  return { path, position: { line: best.line, character: best.character } };
}

function relativePath(absolute: string): string {
  return relativeToRoot(workspaceRoot, absolute) ?? absolute.replace(/\\/g, '/');
}

function clip(text: string): string {
  return text.length <= MAX_OUTPUT_CHARS ? text : `${text.slice(0, MAX_OUTPUT_CHARS)}\n…(output bounded at ${MAX_OUTPUT_CHARS} chars)`;
}

/** One preview line per location, read once per file and cached. */
async function previewLines(desktop: ShadRoxDesktopAPI, workspaceId: string, paths: string[]): Promise<Map<string, string[]>> {
  const cache = new Map<string, string[]>();
  for (const path of [...new Set(paths)].slice(0, 40)) {
    try {
      const file = await readEffective(desktop, workspaceId, path);
      cache.set(path, file.content.split('\n'));
    } catch {
      /* unreadable target: the location still stands, without a preview */
    }
  }
  return cache;
}

/* ------------------------------------------------------------------ *
 * find_references
 * ------------------------------------------------------------------ */

export async function handleFindReferences(workspaceId: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  const desktop = getDesktopBridge();
  if (!desktop) return refusal('The desktop bridge is unavailable, so code intelligence cannot run.');
  if (!workspaceId) return refusal('find_references needs an opened folder workspace.');
  const symbol = asString(args.symbol);
  const file = normalizeCodeIntelPath(args.file);
  const line = asLine(args.line);
  if (!symbol && !(file && line)) return refusal('find_references needs symbol, or file plus line (1-based).');
  if (file && !isSupportedFile(file)) return notSupported(file);
  try {
    let target: { path: string; position: Position } | null = null;
    if (file && line) {
      const read = await readEffective(desktop, workspaceId, file);
      const lines = read.content.split('\n');
      if (line > lines.length) return refusal(`${file} has ${lines.length} lines; line ${line} does not exist.`);
      const position = positionOnLine(lines[line - 1], symbol, line);
      if (!position) return refusal(`No identifier found on ${file}:${line}.`);
      target = { path: file, position };
    } else if (symbol) {
      target = await resolveSymbolPosition(desktop, workspaceId, symbol, null);
      if (!target) return refusal(`No symbol named "${symbol}" was found by the language service. Check the spelling with search_text first.`);
      if (!isSupportedFile(target.path)) return notSupported(target.path);
    }
    if (!target) return refusal('find_references could not resolve a position.');
    const references = await desktop.references(workspaceId, target.path, target.position.line, target.position.character);
    if (references.length === 0) {
      return { ok: true, content: `The language service found no references for "${symbol ?? 'the symbol'}" at ${target.path}:${target.position.line + 1}. It may be unused, or declared in a file the project config excludes.` };
    }
    const shown = references.slice(0, MAX_REFERENCES);
    const previews = await previewLines(desktop, workspaceId, shown.map((entry) => relativePath(entry.file)));
    const body = shown.map((entry) => {
      const path = relativePath(entry.file);
      const text = previews.get(path)?.[entry.line]?.trim().slice(0, 160) ?? '';
      return `${entry.isDefinition ? 'def' : 'ref'} ${path}:${entry.line + 1}:${entry.character + 1}${text ? `  ${text}` : ''}`;
    }).join('\n');
    return { ok: true, content: clip(`${references.length} reference(s)${references.length > shown.length ? ` (showing ${shown.length})` : ''} for "${symbol ?? 'symbol'}" at ${target.path}:${target.position.line + 1}:\n${body}`) };
  } catch (error) {
    return { ok: false, content: '', error: error instanceof Error ? error.message : String(error) };
  }
}

/* ------------------------------------------------------------------ *
 * go_to_definition
 * ------------------------------------------------------------------ */

export async function handleGoToDefinition(workspaceId: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  const desktop = getDesktopBridge();
  if (!desktop) return refusal('The desktop bridge is unavailable, so code intelligence cannot run.');
  if (!workspaceId) return refusal('go_to_definition needs an opened folder workspace.');
  const file = normalizeCodeIntelPath(args.file);
  const line = asLine(args.line);
  if (!file || !line) return refusal('go_to_definition needs file and line (1-based).');
  if (!isSupportedFile(file)) return notSupported(file);
  try {
    const read = await readEffective(desktop, workspaceId, file);
    const lines = read.content.split('\n');
    if (line > lines.length) return refusal(`${file} has ${lines.length} lines; line ${line} does not exist.`);
    const position = positionOnLine(lines[line - 1], asString(args.symbol), line);
    if (!position) return refusal(`No identifier found on ${file}:${line}.`);
    const definitions = await desktop.definition(workspaceId, file, position.line, position.character);
    if (definitions.length === 0) {
      return { ok: true, content: `No definition found for the identifier at ${file}:${line}. It may be a global, a type the project config excludes, or a non-symbol token.` };
    }
    const shown = definitions.slice(0, 20);
    const previews = await previewLines(desktop, workspaceId, shown.map((entry) => relativePath(entry.file)));
    const body = shown.map((entry) => {
      const path = relativePath(entry.file);
      const target = previews.get(path);
      const snippet = target
        ? target.slice(Math.max(0, entry.line - 1), entry.line + 2).map((text, index) => `  ${entry.line + index}| ${text.slice(0, 160)}`).join('\n')
        : '';
      return `${entry.kind} ${entry.name} — ${path}:${entry.line + 1}:${entry.character + 1}${snippet ? `\n${snippet}` : ''}`;
    }).join('\n');
    return { ok: true, content: clip(`${definitions.length} definition(s):\n${body}`) };
  } catch (error) {
    return { ok: false, content: '', error: error instanceof Error ? error.message : String(error) };
  }
}

/* ------------------------------------------------------------------ *
 * rename_symbol — verifies and atomically stages/commits all renames.
 * ------------------------------------------------------------------ */

export interface RenameEditSet {
  kind: 'shadrox-edit-set';
  tool: 'rename_symbol';
  symbol: string;
  newName: string;
  /** Full new contents with the version each file had when the set was computed. */
  files: Array<{ path: string; expectedVersion: string; content: string }>;
  /** Positioned hunks (0-based), workspace-relative, for a span-based applier. */
  edits: Array<{ path: string; line: number; character: number; endLine: number; endCharacter: number; newText: string }>;
  apply: string;
}

export async function handleRenameSymbol(workspaceId: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  const desktop = getDesktopBridge();
  if (!desktop) return refusal('The desktop bridge is unavailable, so code intelligence cannot run.');
  if (!workspaceId) return refusal('rename_symbol needs an opened folder workspace.');
  const file = normalizeCodeIntelPath(args.file);
  const symbol = asString(args.symbol);
  const newName = asString(args.newName);
  if (!file || !symbol || !newName) return refusal('rename_symbol needs file, symbol and newName.');
  if (!isSupportedFile(file)) return notSupported(file);
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(newName)) return refusal(`newName "${newName}" is not a valid identifier.`);
  if (RESERVED_WORDS.has(newName)) return refusal(`newName "${newName}" is a reserved word.`);
  if (newName === symbol) return { ok: true, content: 'newName equals the current name — nothing to rename.' };
  if (!workspaceRoot) return refusal('The workspace root is not registered with code intelligence yet; reopen the folder and retry.');
  try {
    const read = await readEffective(desktop, workspaceId, file);
    const position = declarationPosition(read.content, symbol);
    if (!position) return refusal(`Symbol "${symbol}" does not occur in ${file}. Read the file and check the exact name.`);
    const overrides = listPendingOverrides(workspaceId);
    const result = await desktop.rename(
      workspaceId,
      file,
      position.line,
      position.character,
      newName,
      overrides.length > 0 ? overrides : undefined
    );
    if (!result.canRename) {
      return { ok: false, content: '', error: result.reason ?? 'The language service refused this rename.', refused: true };
    }
    if (result.edits.length === 0) return { ok: true, content: 'The language service produced no edits — nothing to rename.' };

    // Absolute service paths -> workspace-relative; anything outside the root
    // is dropped rather than guessed at.
    const relativeEdits: WorkspaceTextEdit[] = [];
    for (const edit of result.edits) {
      const relPath = relativeToRoot(workspaceRoot, edit.file);
      if (!relPath) continue;
      relativeEdits.push({ ...edit, file: relPath.replace(/\\/g, '/') });
    }
    if (relativeEdits.length === 0) return { ok: false, content: '', error: 'Every rename target resolved outside the workspace root; nothing was produced.' };

    const groupedTargets = [...groupEditsByFile(relativeEdits).keys()];
    for (const targetPath of groupedTargets) {
      if (isProtectedAgentWritePath(targetPath)) {
        return refusal(`${targetPath}: agent edits to plugin and automation manifests are blocked. NOTHING was written.`);
      }
    }

    // Read every touched file from pending buffer or disk, then compute full
    // new contents back-to-front.
    const contents = new Map<string, { content: string; version: string }>();
    for (const targetPath of groupedTargets) {
      try {
        const current = await readEffective(desktop, workspaceId, targetPath);
        contents.set(targetPath.toLowerCase(), { content: current.content, version: current.version });
      } catch {
        return { ok: false, content: '', error: `Could not read rename target ${targetPath}; NOTHING was written.` };
      }
    }
    const planned = planFileEdits(relativeEdits, (targetPath) => contents.get(targetPath.toLowerCase())?.content ?? null);
    const writes = planned
      .map((plan) => ({
        path: plan.file,
        expectedVersion: contents.get(plan.file.toLowerCase())?.version ?? '',
        content: plan.content
      }))
      .filter((entry) => entry.content !== (contents.get(entry.path.toLowerCase())?.content ?? null));

    if (writes.length === 0) {
      return { ok: true, content: 'Rename produced no changes — nothing to apply.' };
    }

    if (typeof desktop.verifyChangeSet === 'function') {
      try {
        const verdict = await desktop.verifyChangeSet(
          workspaceId,
          writes.map((w) => ({ path: w.path, content: w.content }))
        );
        if (!verdict.ok) {
          const issue = verdict.issues.find((entry) => entry.severity === 'error') ?? verdict.issues[0];
          return {
            ok: false,
            content: '',
            error: issue ? `Not written — ${issue.path}:${issue.line + 1} ${issue.message}` : 'Not written — the rename failed pre-apply verification.'
          };
        }
      } catch (error) {
        return {
          ok: false,
          content: '',
          error: `Not written — the rename could not be verified: ${error instanceof Error ? error.message : String(error)}`
        };
      }
    }

    const prePlaceholderIssues = writes.flatMap((w) => placeholderDiagnostics(w.path, w.content));
    if (prePlaceholderIssues.length > 0) {
      const first = prePlaceholderIssues[0];
      return {
        ok: false,
        content: '',
        error: `Not written — ${first.path}:${first.line} ${first.message} (${prePlaceholderIssues.length} placeholder issue(s) found; NOTHING was written).`
      };
    }

    const changedPaths = writes.map((w) => w.path);
    let summary: string;
    if (!isAutoSaveEnabled(workspaceId)) {
      for (const write of writes) {
        const prev = contents.get(write.path.toLowerCase());
        stagePendingChange(workspaceId, {
          path: write.path,
          content: write.content,
          originalContent: prev?.content ?? null,
          originalVersion: prev?.version && prev.version !== 'staged' ? prev.version : null,
          created: false
        });
      }
      summary = `Renamed "${symbol}" → "${newName}" across ${writes.length} file(s) (${relativeEdits.length} edit(s)) — staged pending review (Auto-Save OFF): ${changedPaths.join(', ')}.`;
    } else if (typeof desktop.stageFiles === 'function' && typeof desktop.commitTransaction === 'function') {
      const staged = await desktop.stageFiles(
        workspaceId,
        writes.map((w) => ({
          name: w.path,
          content: w.content,
          expectedVersion: w.expectedVersion && w.expectedVersion !== 'staged' ? w.expectedVersion : null
        }))
      );
      const committed = await desktop.commitTransaction(workspaceId, staged.transactionId);
      if (committed.errors.length > 0 || committed.saved.length !== writes.length) {
        const message = committed.errors[0]?.message ?? 'the commit returned no confirmation';
        const rollback = committed.rolledBack
          ? ' The partial write was rolled back; every file is at its pre-rename content.'
          : committed.rollbackErrors && committed.rollbackErrors.length > 0
            ? ` ROLLBACK INCOMPLETE: ${committed.rollbackErrors.map((e) => `${e.name}: ${e.message}`).join('; ')}.`
            : '';
        return { ok: false, content: '', error: `rename_symbol was not committed: ${message}.${rollback}` };
      }
      summary = `Renamed "${symbol}" → "${newName}" atomically across ${writes.length} file(s) (${relativeEdits.length} edit(s)): ${changedPaths.join(', ')}.`;
    } else {
      const saved = await desktop.saveFiles(
        workspaceId,
        writes.map((w) => ({
          name: w.path,
          content: w.content,
          expectedVersion: w.expectedVersion && w.expectedVersion !== 'staged' ? w.expectedVersion : null
        }))
      );
      if (saved.errors.length > 0 || saved.saved.length !== writes.length) {
        const message = saved.errors[0]?.message ?? 'the save returned no confirmation';
        return { ok: false, content: '', error: `rename_symbol was not saved: ${message}.` };
      }
      summary = `Renamed "${symbol}" → "${newName}" across ${writes.length} file(s) (${relativeEdits.length} edit(s)): ${changedPaths.join(', ')}.`;
    }

    if (typeof desktop.diagnostics === 'function') {
      try {
        const nextOverrides = listPendingOverrides(workspaceId);
        const diagnostics = await desktop.diagnostics(workspaceId, nextOverrides.length > 0 ? nextOverrides : undefined, changedPaths);
        const errors = diagnostics.diagnostics.filter((entry) => entry.severity === 'error');
        summary += errors.length > 0
          ? `\nDiagnostics after patch (${errors.length} error(s)):\n${errors.slice(0, 10).map((entry) => `  ${entry.file}:${entry.line + 1} ${entry.message}`).join('\n')}`
          : '\nNo compiler problems in touched files after the rename.';
      } catch {
        /* diagnostics are a bonus */
      }
    }

    return {
      ok: true,
      content: clip(summary),
      changedFiles: writes.length,
      changedPaths
    };
  } catch (error) {
    return { ok: false, content: '', error: error instanceof Error ? error.message : String(error) };
  }
}

/* ------------------------------------------------------------------ *
 * get_dependents — exact downstream consumers from the OryTree import graph.
 * ------------------------------------------------------------------ */

const MAX_DEPENDENT_FILES = 1_500;
const MAX_DEPENDENT_READ_BYTES = 200_000;
const MAX_DEPENDENT_BATCH_BYTES = 3_000_000;
const DEPENDENT_LOAD_BATCH = 40;

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : undefined;
}

function asStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const out = value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim());
  return out.length > 0 ? out : null;
}

function normalizeDependentPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Read-only blast-radius lookup. Builds the OryTree import graph from the
 * current workspace bytes (the incremental FileTags cache keeps a 1,500-file
 * rebuild fast) and reports the exact files that reference the target(s),
 * with the symbols they use — what to check before refactoring shared code.
 */
export async function handleGetDependents(workspaceId: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  const desktop = getDesktopBridge();
  if (!desktop) return refusal('The desktop bridge is unavailable, so the dependency graph cannot be built.');
  if (!workspaceId) return refusal('get_dependents needs an opened folder workspace.');
  const rawTargets = asStringArray(args.paths) ?? (asString(args.path) ? [asString(args.path) as string] : null);
  if (!rawTargets) return refusal('get_dependents needs paths: a workspace-relative file, or an array of them, whose dependents to inspect.');
  const targets = [...new Set(rawTargets.map(normalizeDependentPath))];
  const limit = Math.min(Math.max(asNumber(args.limit) ?? 20, 1), 50);
  try {
    let graph = getCachedOryGraph(workspaceId);
    if (!graph) {
      const { paths } = await enumerateWorkspaceFiles(desktop, workspaceId);
      const candidatePaths = mapCandidates(paths.map((path) => ({ path, size: 1 })));
      const analysisPaths = candidatePaths.length > 0 ? candidatePaths : paths;
      if (analysisPaths.length === 0) return { ok: true, content: 'No files to analyze in this workspace.' };
      const files: MapInputFile[] = [];
      for (let offset = 0; offset < analysisPaths.length && files.length < MAX_DEPENDENT_FILES; offset += DEPENDENT_LOAD_BATCH) {
        const batch = analysisPaths.slice(offset, offset + DEPENDENT_LOAD_BATCH);
        let loaded;
        try {
          loaded = await desktop.loadFiles(workspaceId, batch, { maxBytesPerFile: MAX_DEPENDENT_READ_BYTES, maxTotalBytes: MAX_DEPENDENT_BATCH_BYTES });
        } catch {
          continue;
        }
        for (const file of loaded.files) files.push({ name: file.name, content: file.content });
      }
      const tree = await buildOryTree('', { files, workspaceId });
      graph = tree.graph;
    }
    const dependents = dependentsFromGraph(graph, targets, limit);
    const targetList = targets.join(', ');
    if (dependents.length === 0) {
      return { ok: true, content: `No downstream dependents found for ${targetList} in the import graph (no other file references them, or the graph is empty). Treat them as safe to change, but confirm with find_references for symbol-level proof.` };
    }
    const body = dependents.map((dependent, index) => {
      const symbols = dependent.symbols.length > 0 ? ` via ${dependent.symbols.slice(0, 6).join(', ')}` : '';
      return `${index + 1}. ${dependent.file}  [weight ${dependent.weight.toFixed(1)}]${symbols}`;
    }).join('\n');
    const total = dependents.length;
    const content = `${total} downstream dependent(s) of ${targetList} (from the workspace import graph; weight = reference strength):\n${body}\n\nThese files import or reference the target and may break when it changes — read them before refactoring. find_references gives symbol-level proof for a specific name.`;
    return { ok: true, content: clip(content) };
  } catch (error) {
    return { ok: false, content: '', error: error instanceof Error ? error.message : String(error) };
  }
}

/* ------------------------------------------------------------------ *
 * Registry surface.
 * ------------------------------------------------------------------ */

export const CODE_INTEL_TOOLS: ToolDefinition[] = [
  {
    name: 'find_references',
    description: 'Find all TypeScript/JavaScript references to a symbol via the compiler language service.',
    parameters: 'symbol?: string, file?: string, line?: number (1-based)'
  },
  {
    name: 'go_to_definition',
    description: 'Resolve symbol declaration file:line and snippet (TS/JS only).',
    parameters: 'file: string (required), line: number (1-based), symbol?: string'
  },
  {
    name: 'rename_symbol',
    description: 'Rename a TS/JS symbol atomically across all references on disk (or staged review when Auto-Save is OFF).',
    parameters: 'file: string, symbol: string, newName: string'
  },
  {
    name: 'get_dependents',
    description: 'List the exact downstream files that import/reference the given path(s), with strength — blast radius before a refactor.',
    parameters: 'paths?: string[] (or path: string), limit?: number (default 20, max 50)'
  }
];

export const FIND_REFERENCES_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    symbol: { type: 'string', description: 'Symbol name for project-wide lookup.' },
    file: { type: 'string', description: 'Workspace-relative TS/JS file.' },
    line: { type: 'integer', description: '1-based line number.' }
  },
  additionalProperties: false
};

export const GO_TO_DEFINITION_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    file: { type: 'string', description: 'Workspace-relative TS/JS file.' },
    line: { type: 'integer', description: '1-based line number.' },
    symbol: { type: 'string', description: 'Identifier on that line.' }
  },
  required: ['file', 'line'],
  additionalProperties: false
};

export const RENAME_SYMBOL_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    file: { type: 'string', description: 'File where symbol is declared.' },
    symbol: { type: 'string', description: 'Current symbol name.' },
    newName: { type: 'string', description: 'Valid new identifier.' }
  },
  required: ['file', 'symbol', 'newName'],
  additionalProperties: false
};

export const GET_DEPENDENTS_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    paths: { type: 'array', items: { type: 'string' }, description: 'Workspace-relative file(s) whose dependents to inspect.' },
    path: { type: 'string', description: 'A single workspace-relative file (alternative to paths).' },
    limit: { type: 'integer', description: 'Max dependents (default 20, max 50).' }
  },
  additionalProperties: false
};

export const CODE_INTEL_SCHEMAS: Record<string, Record<string, unknown>> = {
  find_references: FIND_REFERENCES_SCHEMA,
  go_to_definition: GO_TO_DEFINITION_SCHEMA,
  rename_symbol: RENAME_SYMBOL_SCHEMA,
  get_dependents: GET_DEPENDENTS_SCHEMA
};