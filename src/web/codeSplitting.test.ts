import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const rootDir = path.resolve(import.meta.dirname, '../..');

function readRepoFile(relativePath: string): string {
  return fs.readFileSync(path.join(rootDir, relativePath), 'utf8');
}

test('P3-1: App entry lazy-loads IdeWorkspace and WebPlatformApp without static IDE imports', () => {
  const appSource = readRepoFile('src/App.tsx');
  assert.match(appSource, /lazy\(\s*\(\)\s*=>\s*import\(['"]\.\/IdeWorkspace['"]\)/);
  assert.match(appSource, /lazy\(\s*\(\)\s*=>\s*import\(['"]\.\/web\/WebPlatformApp['"]\)/);
  assert.match(appSource, /<Suspense\b/);
  assert.doesNotMatch(appSource, /^import\s+\{[^}]*\}\s+from\s+['"]\.\/components\//m);
  assert.doesNotMatch(appSource, /^import\s+\{[^}]*\}\s+from\s+['"]\.\/hooks\//m);
});

test('P3-1: WebPlatformApp lazy-loads heavy secondary web views', () => {
  const webAppSource = readRepoFile('src/web/WebPlatformApp.tsx');
  for (const modPath of [
    './pages/AuthView',
    './pages/DashboardBillingView',
    './pages/DownloadView',
    './admin/AdminConsoleView'
  ]) {
    assert.match(webAppSource, new RegExp(`lazy\\([\\s\\S]*?${modPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    assert.doesNotMatch(webAppSource, new RegExp(`^import\\s+\\{[^}]*\\}\\s+from\\s+['"]${modPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`, 'm'));
  }
});

test('P3-1: Landing hero defers Firebase Auth SDK and local bundler defers esbuild-wasm', () => {
  const homeSource = readRepoFile('src/web/components/landing/HomeSections.tsx');
  assert.doesNotMatch(homeSource, /^import\s+.*from\s+['"]firebase\/auth['"]/m);
  assert.doesNotMatch(homeSource, /^import\s+.*from\s+['"]\.\.\/\.\.\/\.\.\/lib\/firebase['"]/m);
  assert.match(homeSource, /import\(['"]firebase\/auth['"]\)/);

  const bundlerSource = readRepoFile('src/lib/bundler.ts');
  assert.doesNotMatch(bundlerSource, /^import\s+(?!type\b).*from\s+['"]esbuild-wasm/m);
  assert.match(bundlerSource, /await\s+import\(['"]esbuild-wasm['"]\)/);
});

test('P3-1: vite.config.ts isolates heavy desktop vendor chunks', () => {
  const viteConfig = readRepoFile('vite.config.ts');
  for (const chunkName of [
    'react-vendor',
    'firebase-vendor',
    'xterm-vendor',
    'esbuild-vendor',
    'codemirror-core',
    'codemirror-langs',
    'agent-engine'
  ]) {
    assert.match(viteConfig, new RegExp(`['"]${chunkName}['"]`));
  }
});
