import assert from 'node:assert/strict';
import test from 'node:test';
import { collectCommitContext, generateCommitMessage, reduceCommitDiff, COMMIT_DIFF_MAX_CHARS } from './commitMessage';
import { isDiffExcluded, isLockfile, isBinaryPath, isExplorerNoise } from './generatedFiles';

test('falls back to dirty editor buffers outside a git folder', async () => {
  const source = await collectCommitContext(null, ['src/a.ts', 'src/b.ts'], [{ name: 'src/a.ts', content: '' }]);
  assert.equal(source.status, 'M src/a.ts\nM src/b.ts');
  assert.equal(source.diff, '');
  assert.equal(source.log, '');
});

test('lists every file when nothing is unsaved', async () => {
  const source = await collectCommitContext(null, [], [{ name: 'index.html', content: '<h1/>' }]);
  assert.equal(source.status, 'A index.html');
});

test('has no context for an empty workspace', async () => {
  const source = await collectCommitContext(null, [], []);
  assert.equal(source.status, '');
});

test('generatedFiles classifies lockfiles, build noise and binaries', () => {
  assert.equal(isLockfile('pnpm-lock.yaml'), true);
  assert.equal(isLockfile('bun.lock'), true);
  assert.equal(isLockfile('package-lock.json'), true);
  assert.equal(isLockfile('src/index.ts'), false);
  assert.equal(isBinaryPath('assets/logo.png'), true);
  assert.equal(isBinaryPath('public/fonts/inter.woff2'), true);
  assert.equal(isBinaryPath('src/App.tsx'), false);
  assert.equal(isExplorerNoise('tsconfig.tsbuildinfo'), true);
  assert.equal(isExplorerNoise('next-env.d.ts'), true);
  assert.equal(isExplorerNoise('src/main.ts'), false);
  assert.equal(isDiffExcluded('bun.lock'), true);
  assert.equal(isDiffExcluded('docs/cover.pdf'), true);
  assert.equal(isDiffExcluded('src/page.tsx'), false);
});

test('reduceCommitDiff drops lockfile/binary hunks but keeps code and status markers', () => {
  const diff = [
    'diff --git a/bun.lock b/bun.lock',
    'index 111..222 100644',
    '--- a/bun.lock',
    '+++ b/bun.lock',
    '@@ -1,2 +1,2 @@',
    "-// old lock",
    '+// new lock',
    'diff --git a/src/page.tsx b/src/page.tsx',
    'index 333..444 100644',
    '--- a/src/page.tsx',
    '+++ b/src/page.tsx',
    '@@ -1,1 +1,1 @@',
    '-const a = 1;',
    '+const a = 2;',
    'diff --git a/assets/hero.png b/assets/hero.png',
    'Binary files differ'
  ].join('\n');
  const reduced = reduceCommitDiff(diff);
  assert.match(reduced, /\[lockfile\] bun\.lock — diff omitted/);
  assert.match(reduced, /\[binary\] assets\/hero\.png — diff omitted/);
  assert.match(reduced, /\+const a = 2;/, 'the real code change survives');
  assert.doesNotMatch(reduced, /old lock/, 'the lockfile hunk body is gone');
});

test('reduceCommitDiff caps oversized code diffs below the API limit', () => {
  const bigCode = `diff --git a/src/big.ts b/src/big.ts\n@@ -1,1 +1,1 @@\n+${'x'.repeat(COMMIT_DIFF_MAX_CHARS + 5_000)}\n`;
  const reduced = reduceCommitDiff(bigCode);
  assert.ok(reduced.length <= COMMIT_DIFF_MAX_CHARS + 80, `expected <= ${COMMIT_DIFF_MAX_CHARS}, got ${reduced.length}`);
  assert.match(reduced, /diff truncated at/);
});

test('git-derived secrets are scrubbed before commit-message provider handoff', async () => {
  const token = `ghp_${'A'.repeat(36)}`;
  const originalFetch = globalThis.fetch;
  let requestBody: Record<string, unknown> | null = null;
  globalThis.fetch = (async (_input, init) => {
    requestBody = JSON.parse(String(init?.body));
    return { ok: true, json: async () => ({ message: 'fix: protect config' }) } as Response;
  }) as typeof fetch;
  try {
    await generateCommitMessage({
      status: 'M src/config.ts',
      diff: `+const API_KEY = "${token}";`,
      log: ''
    }, { provider: 'gemini', model: 'gemini-flash' });
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal((requestBody?.diff as string).includes(token), false);
  assert.match(requestBody?.diff as string, /API_KEY = \[REDACTED_SECRET\]/);
});
