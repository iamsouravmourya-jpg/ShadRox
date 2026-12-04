import assert from 'node:assert/strict';
import test from 'node:test';
import {
  closeTabInList,
  createPreviewTab,
  isExternalTabUrl,
  isSameLocalOrigin,
  mergePreviewConsoleEntries,
  navigateTabInList,
  resolveTabUrl,
  stepTabHistory,
  syncProjectTabOnDefaultChange
} from './browserTabs';

test('isSameLocalOrigin treats localhost, 127.0.0.1, and [::1] on the same port as equivalent', () => {
  assert.equal(isSameLocalOrigin('http://localhost:3000/dashboard', 'http://127.0.0.1:3000'), true);
  assert.equal(isSameLocalOrigin('http://127.0.0.1:5173/settings?tab=1', 'http://localhost:5173'), true);
  assert.equal(isSameLocalOrigin('http://[::1]:3000/about', 'http://127.0.0.1:3000'), true);
  assert.equal(isSameLocalOrigin('http://localhost:3001/dashboard', 'http://127.0.0.1:3000'), false);
  assert.equal(isSameLocalOrigin('https://example.com', 'http://127.0.0.1:3000'), false);
  assert.equal(isExternalTabUrl('http://localhost:3000/users', 'http://127.0.0.1:3000', 3000), false);
  assert.equal(isExternalTabUrl('https://docs.example.com', 'http://127.0.0.1:3000', 3000), true);
});

test('resolveTabUrl supports relative routes while ready or idle and bare domain URLs', () => {
  assert.equal(resolveTabUrl('/dashboard?tab=billing', 'http://127.0.0.1:3000', 3000, 'demo'), 'http://127.0.0.1:3000/dashboard?tab=billing');
  assert.equal(resolveTabUrl('settings', '', null, 'demo-app'), 'shadrox://demo-app/settings');
  assert.equal(resolveTabUrl('/about', '', 4000, 'demo-app'), 'http://localhost:4000/about');
  assert.equal(resolveTabUrl('example.com/docs', 'http://127.0.0.1:3000', 3000, 'demo'), 'https://example.com/docs');
  assert.equal(resolveTabUrl('localhost:3000/api', '', null, 'demo'), 'http://localhost:3000/api');
});

test('syncProjectTabOnDefaultChange updates initial project tab without resurrecting closed tabs or clobbering routes', () => {
  const projectTab = createPreviewTab('shadrox://app/ready', 'project');
  const upgraded = syncProjectTabOnDefaultChange([projectTab], 'shadrox://app/ready', 'http://127.0.0.1:3000', 'app');
  assert.equal(upgraded[0].url, 'http://127.0.0.1:3000');

  const withUserRoute = navigateTabInList(upgraded, 'project', 'http://127.0.0.1:3000/dashboard');
  const afterPortTick = syncProjectTabOnDefaultChange(withUserRoute, 'http://127.0.0.1:3000', 'http://127.0.0.1:3000/', 'app');
  assert.equal(afterPortTick[0].url, 'http://127.0.0.1:3000/dashboard');

  const secondTab = createPreviewTab('http://127.0.0.1:3000/settings', 'tab-2');
  const closed = closeTabInList([afterPortTick[0], secondTab], 'project', 'project', 'http://127.0.0.1:3000');
  assert.equal(closed.tabs.some((t) => t.id === 'project'), false);
  const noResurrect = syncProjectTabOnDefaultChange(closed.tabs, 'shadrox://app/ready', 'http://127.0.0.1:3000', 'app');
  assert.equal(noResurrect.some((t) => t.id === 'project'), false);
});

test('tab navigation, history stepping, and closing manage per-tab state independently', () => {
  const t1 = createPreviewTab('http://127.0.0.1:3000', 'project');
  const t2 = createPreviewTab('http://127.0.0.1:3000/login');
  let tabs = [t1, t2];
  tabs = navigateTabInList(tabs, t2.id, 'http://127.0.0.1:3000/dashboard');
  assert.equal(tabs[1].url, 'http://127.0.0.1:3000/dashboard');
  assert.equal(tabs[0].url, 'http://127.0.0.1:3000');

  tabs = stepTabHistory(tabs, t2.id, -1);
  assert.equal(tabs[1].url, 'http://127.0.0.1:3000/login');
  tabs = stepTabHistory(tabs, t2.id, 1);
  assert.equal(tabs[1].url, 'http://127.0.0.1:3000/dashboard');

  const closed = closeTabInList(tabs, t2.id, t2.id, 'http://127.0.0.1:3000');
  assert.equal(closed.tabs.length, 1);
  assert.equal(closed.activeTabId, 'project');
});

test('mergePreviewConsoleEntries preserves both local runtime logs and iframe console messages without render-time clock drift', () => {
  const merged = mergePreviewConsoleEntries(
    true,
    [
      { type: 'stdout', message: 'vite dev server ready', timestamp: 1_700_000_000_000 },
      { type: 'status', message: 'status noisy noise', timestamp: 1_700_000_001_000 }
    ],
    [{ type: 'error', message: 'Uncaught ReferenceError: foo is not defined', timestamp: '12:00:01' }]
  );
  assert.equal(merged.length, 3);
  assert.equal(merged[0].message, 'vite dev server ready');
  assert.equal(merged[0].type, 'log');
  assert.equal(merged[1].message, 'status noisy noise');
  assert.equal(merged[1].type, 'warn');
  assert.equal(merged[2].message, 'Uncaught ReferenceError: foo is not defined');
  assert.equal(merged[2].type, 'error');
});
