import test from 'node:test';
import assert from 'node:assert/strict';
import type { ShadRoxDesktopAPI } from '../desktop';

const storage = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => storage.clear(),
  key: (index: number) => [...storage.keys()][index] ?? null,
  get length() { return storage.size; }
};

const A_CONTENT = "export function greet(name: string) {\n  return 'hi ' + name;\n}\n";
const B_CONTENT = "import { greet } from './a';\n\nconst x = greet('world');\n";
const files: Record<string, { content: string; version: string }> = {
  'src/a.ts': { content: A_CONTENT, version: 'hash-a' },
  'src/b.ts': { content: B_CONTENT, version: 'hash-b' }
};
const writeAttempts: string[] = [];
const committedWrites: Array<{ name: string; content: string; expectedVersion: string | null }> = [];
let verifyOk = true;
let stagedTxEntries: Array<{ name: string; content: string; expectedVersion: string | null }> = [];
let renameResult: unknown = {
  canRename: true,
  displayName: 'greet',
  edits: [
    { file: '/proj/src/a.ts', line: 0, character: 16, endLine: 0, endCharacter: 21, newText: 'salute' },
    { file: '/proj/src/b.ts', line: 0, character: 9, endLine: 0, endCharacter: 14, newText: 'salute' },
    { file: '/proj/src/b.ts', line: 2, character: 10, endLine: 2, endCharacter: 15, newText: 'salute' }
  ]
};
const renameCalls: Array<{ path: string; line: number; character: number; newName: string }> = [];
const referenceCalls: Array<{ path: string; line: number; character: number }> = [];

const fakeBridge = {
  readFile: async (_id: string, path: string) => {
    const file = files[path];
    if (!file) throw new Error(`not found: ${path}`);
    return { name: path, content: file.content, version: file.version };
  },
  verifyChangeSet: async () =>
    verifyOk
      ? { ok: true, checked: 2, issues: [], skipped: [] }
      : { ok: false, checked: 2, issues: [{ path: 'src/a.ts', line: 0, severity: 'error', message: 'broken syntax' }], skipped: [] },
  stageFiles: async (_id: string, targets: Array<{ name: string; content: string; expectedVersion: string | null }>) => {
    stagedTxEntries = targets;
    return { transactionId: 'tx-rename-1' };
  },
  commitTransaction: async () => {
    for (const entry of stagedTxEntries) {
      committedWrites.push(entry);
      writeAttempts.push(entry.name);
      files[entry.name] = { content: entry.content, version: 'hash-next' };
    }
    return { saved: stagedTxEntries.map((entry) => entry.name), errors: [] };
  },
  saveFiles: async (_id: string, targets: Array<{ name: string; content: string; expectedVersion: string | null }>) => {
    for (const entry of targets) {
      writeAttempts.push(entry.name);
      files[entry.name] = { content: entry.content, version: 'hash-next' };
    }
    return { saved: targets.map((entry) => entry.name), errors: [] };
  },
  diagnostics: async () => ({ diagnostics: [], truncated: false }),
  workspaceSymbols: async (_id: string, query: string) =>
    query === 'greet' ? [{ name: 'greet', kind: 'function', file: '/proj/src/a.ts', line: 0, character: 16 }] : [],
  references: async (_id: string, path: string, line: number, character: number) => {
    referenceCalls.push({ path, line, character });
    return [
      { file: '/proj/src/a.ts', line: 0, character: 16, isDefinition: true },
      { file: '/proj/src/b.ts', line: 2, character: 10, isDefinition: false }
    ];
  },
  definition: async () => [{ file: '/proj/src/a.ts', line: 0, character: 16, kind: 'function', name: 'greet' }],
  rename: async (_id: string, path: string, line: number, character: number, newName: string) => {
    renameCalls.push({ path, line, character, newName });
    return renameResult;
  }
} as unknown as ShadRoxDesktopAPI;

(globalThis as unknown as Record<string, unknown>).window = { shadroxDesktop: fakeBridge };

const ci = await import('./codeIntel');
ci.setCodeIntelRoot('/proj');

test('non-TS files are refused honestly, never guessed', async () => {
  const refs = await ci.handleFindReferences('ws', { file: 'main.py', line: 1 });
  assert.equal(refs.ok, false);
  assert.equal(refs.refused, true);
  assert.ok(refs.error?.includes('not supported yet'));
  const def = await ci.handleGoToDefinition('ws', { file: 'styles.css', line: 2 });
  assert.equal(def.refused, true);
  const rename = await ci.handleRenameSymbol('ws', { file: 'main.py', symbol: 'x', newName: 'y' });
  assert.equal(rename.refused, true);
});

test('find_references resolves file+line (1-based) to the service position (0-based)', async () => {
  const result = await ci.handleFindReferences('ws', { file: 'src/b.ts', line: 3, symbol: 'greet' });
  assert.equal(result.ok, true);
  assert.deepEqual(referenceCalls.at(-1), { path: 'src/b.ts', line: 2, character: 10 });
  assert.ok(result.content.includes('def src/a.ts:1:17'));
  assert.ok(result.content.includes('ref src/b.ts:3:11'));
  assert.ok(result.content.includes("const x = greet('world');"));

  const bySymbol = await ci.handleFindReferences('ws', { symbol: 'greet' });
  assert.equal(bySymbol.ok, true);
  assert.ok(bySymbol.content.includes('src/a.ts:1:17'));

  const missing = await ci.handleFindReferences('ws', { symbol: 'noSuchSymbol' });
  assert.equal(missing.refused, true);
  const badLine = await ci.handleFindReferences('ws', { file: 'src/b.ts', line: 99 });
  assert.equal(badLine.refused, true);
});

test('go_to_definition returns the definition with a snippet', async () => {
  const result = await ci.handleGoToDefinition('ws', { file: 'src/b.ts', line: 3, symbol: 'greet' });
  assert.equal(result.ok, true);
  assert.ok(result.content.includes('function greet — src/a.ts:1:17'));
  assert.ok(result.content.includes('export function greet'));
  const noArgs = await ci.handleGoToDefinition('ws', {});
  assert.equal(noArgs.refused, true);
});

test('rename_symbol verifies, atomically commits multi-file renames, and supports Auto-Save OFF staging', async () => {
  const pc = await import('./pendingChanges');
  files['src/a.ts'] = { content: A_CONTENT, version: 'hash-a' };
  files['src/b.ts'] = { content: B_CONTENT, version: 'hash-b' };
  writeAttempts.length = 0;
  committedWrites.length = 0;

  // Verification failure aborts before touching disk.
  verifyOk = false;
  const blocked = await ci.handleRenameSymbol('ws', { file: 'src/a.ts', symbol: 'greet', newName: 'salute' });
  assert.equal(blocked.ok, false);
  assert.match(blocked.error ?? '', /Not written/);
  assert.equal(writeAttempts.length, 0);
  verifyOk = true;

  // Auto-Save OFF stages changes into pendingChanges without writing disk.
  pc.clearWorkspacePendingChanges('ws-rename-stage');
  pc.setWorkspaceAutoSave('ws-rename-stage', false);
  try {
    const stagedResult = await ci.handleRenameSymbol('ws-rename-stage', { file: 'src/a.ts', symbol: 'greet', newName: 'salute' });
    assert.equal(stagedResult.ok, true);
    assert.match(stagedResult.content, /staged pending review/);
    assert.equal(writeAttempts.length, 0);
    assert.equal(pc.listPendingChanges('ws-rename-stage').length, 2);
  } finally {
    pc.clearWorkspacePendingChanges('ws-rename-stage');
    pc.setWorkspaceAutoSave('ws-rename-stage', true);
  }

  // Auto-Save ON commits atomically via stageFiles/commitTransaction and runs clean diagnostics.
  const result = await ci.handleRenameSymbol('ws', { file: 'src/a.ts', symbol: 'greet', newName: 'salute' });
  assert.equal(result.ok, true);
  assert.deepEqual(renameCalls.at(-1), { path: 'src/a.ts', line: 0, character: 16, newName: 'salute' });
  assert.equal(result.changedFiles, 2);
  assert.deepEqual(result.changedPaths, ['src/a.ts', 'src/b.ts']);
  assert.match(result.content, /atomically across/);
  assert.match(result.content, /No compiler problems in touched files after the rename/);

  const a = committedWrites.find((w) => w.name === 'src/a.ts');
  const b = committedWrites.find((w) => w.name === 'src/b.ts');
  assert.ok(a && b);
  assert.equal(a.expectedVersion, 'hash-a');
  assert.equal(b.expectedVersion, 'hash-b');
  assert.ok(a.content.includes('export function salute'));
  assert.ok(!a.content.includes('greet'));
  assert.ok(b.content.includes("import { salute } from './a';"));
  assert.ok(b.content.includes("const x = salute('world');"));

  // Restore fixtures for subsequent tests.
  files['src/a.ts'] = { content: A_CONTENT, version: 'hash-a' };
  files['src/b.ts'] = { content: B_CONTENT, version: 'hash-b' };
});

test('rename_symbol validates names and reports service refusals', async () => {
  const reserved = await ci.handleRenameSymbol('ws', { file: 'src/a.ts', symbol: 'greet', newName: 'class' });
  assert.equal(reserved.refused, true);
  const invalid = await ci.handleRenameSymbol('ws', { file: 'src/a.ts', symbol: 'greet', newName: 'not-valid' });
  assert.equal(invalid.refused, true);
  const same = await ci.handleRenameSymbol('ws', { file: 'src/a.ts', symbol: 'greet', newName: 'greet' });
  assert.equal(same.ok, true);
  assert.ok(same.content.includes('nothing to rename'));

  renameResult = { canRename: false, reason: 'You cannot rename this element.', edits: [] };
  const refused = await ci.handleRenameSymbol('ws', { file: 'src/a.ts', symbol: 'greet', newName: 'salute' });
  assert.equal(refused.ok, false);
  assert.equal(refused.refused, true);
  assert.ok(refused.error?.includes('cannot rename'));
  renameResult = {
    canRename: true,
    displayName: 'greet',
    edits: [{ file: '/elsewhere/a.ts', line: 0, character: 16, endLine: 0, endCharacter: 21, newText: 'salute' }]
  };
  const outside = await ci.handleRenameSymbol('ws', { file: 'src/a.ts', symbol: 'greet', newName: 'salute' });
  assert.equal(outside.ok, false);
  assert.ok(outside.error?.includes('outside the workspace root'));
});

test('find_references safely escapes regex metacharacters like $store and reads staged pending buffers', async () => {
  const pc = await import('./pendingChanges');
  files['src/store.ts'] = { content: 'export const $store = { count: 1 };\n', version: 'hash-s' };
  const dollarRes = await ci.handleFindReferences('ws', { file: 'src/store.ts', line: 1, symbol: '$store' });
  assert.equal(dollarRes.ok, true);
  assert.deepEqual(referenceCalls.at(-1), { path: 'src/store.ts', line: 0, character: 13 });

  pc.clearWorkspacePendingChanges('ws-staged-ci');
  pc.stagePendingChange('ws-staged-ci', {
    path: 'src/a.ts',
    content: "export function greetStaged(name: string) {\n  return 'yo ' + name;\n}\n",
    originalContent: A_CONTENT,
    originalVersion: 'hash-a',
    created: false
  });
  try {
    const stagedRes = await ci.handleGoToDefinition('ws-staged-ci', { file: 'src/a.ts', line: 1, symbol: 'greetStaged' });
    assert.equal(stagedRes.ok, true);
  } finally {
    pc.clearWorkspacePendingChanges('ws-staged-ci');
    delete files['src/store.ts'];
  }
});