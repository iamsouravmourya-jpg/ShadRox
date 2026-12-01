import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { SHOWCASE_TABS } from './components/landing/WorkspaceMockup';
import { FAQS } from './lib/landingContent';

const rootDir = path.resolve(import.meta.dirname, '../..');

function readRepoFile(relativePath: string): string {
  return fs.readFileSync(path.join(rootDir, relativePath), 'utf8');
}

test('Landing showcase defines the 4 core interactive tabs cleanly', () => {
  assert.deepEqual(
    SHOWCASE_TABS.map((t) => t.id),
    ['agent', 'proof', 'orytree', 'byok']
  );
  for (const tab of SHOWCASE_TABS) {
    assert.ok(tab.label.length > 0);
    assert.ok(tab.shortLabel.length > 0);
    assert.ok(tab.summary.length > 0);
  }
});

test('WorkspaceMockup implements accessible tablist + keyboard navigation and theme-token styling', () => {
  const mockupSource = readRepoFile('src/web/components/landing/WorkspaceMockup.tsx');
  assert.match(mockupSource, /role="tablist"/);
  assert.match(mockupSource, /role="tab"/);
  assert.match(mockupSource, /role="tabpanel"/);
  assert.match(mockupSource, /ArrowRight/);
  assert.match(mockupSource, /ArrowLeft/);
  assert.doesNotMatch(mockupSource, /#0b0d12/);
  assert.doesNotMatch(mockupSource, /#0e1016/);
  assert.doesNotMatch(mockupSource, /animate-pulse/);
});

test('Landing modules exclude heavy desktop IDE modules and stale checkpoint copy', () => {
  for (const file of [
    'src/web/components/landing/WorkspaceMockup.tsx',
    'src/web/components/landing/HomeSections.tsx',
    'src/web/lib/landingContent.ts'
  ]) {
    const src = readRepoFile(file);
    assert.doesNotMatch(src, /CodeEditor|xterm|esbuild-wasm|IdeWorkspace/);
    assert.doesNotMatch(src, /1-click checkpoint|↺ Restore|↺ checkpoint saved/i);
  }
  assert.ok(FAQS.length >= 10);
});
