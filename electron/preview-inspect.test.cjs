'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  MAX_SELECTOR_LENGTH,
  MAX_CONSOLE_ENTRIES,
  MAX_NETWORK_ENTRIES,
  sanitizeInspectSelector,
  buildDomScript,
  buildClickScript,
  buildTypeScript,
  buildMobileScript,
  buildResizePreviewScript,
  buildRestorePreviewScript,
  buildReflowScript,
  MOBILE_VIEWPORT_WIDTH,
  MOBILE_VIEWPORT_HEIGHT,
  buildPreviewRectsScript,
  createInspectBuffers,
  isLoopbackPreviewUrl,
  originOfUrl,
  isProjectPreviewOriginUrl,
  matchPreviewFrameUrl,
  clampRect,
  normalizeConsoleLevel,
  registerPreviewInspect
} = require('./preview-inspect.cjs');

test('sanitizeInspectSelector trims, caps and rejects control characters', () => {
  assert.equal(sanitizeInspectSelector('  #root  '), '#root');
  assert.equal(sanitizeInspectSelector(''), null);
  assert.equal(sanitizeInspectSelector(null), null);
  assert.equal(sanitizeInspectSelector(42), null);
  assert.equal(sanitizeInspectSelector('a'.repeat(500)).length, MAX_SELECTOR_LENGTH);
  assert.equal(sanitizeInspectSelector('#root\u0000'), null);
  assert.equal(sanitizeInspectSelector('#root\n'), '#root'); // trimmed newline is fine
  assert.equal(sanitizeInspectSelector('#ro\u0007ot'), null);
});

test('frame scripts interpolate via JSON and never navigate', () => {
  const hostile = '"); window.location = "https://evil.example"; ("';
  for (const script of [buildDomScript(hostile), buildClickScript(hostile), buildTypeScript(hostile, 'x") ; location.href="https://evil.example"; ("')]) {
    assert.ok(script.includes(JSON.stringify(hostile).slice(1, 20)));
    assert.ok(!/location\s*(?:\.href\s*)?=/.test(script.replace(/JSON|\\\"/g, '')) || script.includes('\\"'));
    assert.ok(!script.includes('window.open('));
    assert.ok(!script.includes('location.assign'));
    assert.ok(!script.includes('location.replace'));
  }
  // The raw hostile payload must only ever appear JSON-escaped.
  const dom = buildDomScript(hostile);
  assert.ok(!dom.includes(hostile));
  assert.ok(dom.includes('\\"'));
  const typed = buildTypeScript('#input', 'hello "world"');
  assert.ok(typed.includes('hello \\"world\\"'));
  assert.ok(buildPreviewRectsScript().includes('getBoundingClientRect'));
  assert.ok(!buildPreviewRectsScript().includes('src ='));
});

test('type script caps text and uses the native value setter', () => {
  const script = buildTypeScript('input', 'x'.repeat(5000));
  assert.ok(script.includes('HTMLInputElement'));
  assert.ok(script.includes("dispatchEvent(new Event('input'"));
  assert.ok(!script.includes('x'.repeat(2100)));
});

test('inspect buffers stay bounded and filter network errors', () => {
  const buffers = createInspectBuffers();
  for (let i = 0; i < MAX_CONSOLE_ENTRIES + 50; i += 1) {
    buffers.pushConsole({ level: 'log', text: `line ${i}` });
  }
  const logs = buffers.consoleLogs();
  assert.equal(logs.length, MAX_CONSOLE_ENTRIES);
  assert.equal(logs[0].text, 'line 50');
  assert.equal(logs.at(-1).text, `line ${MAX_CONSOLE_ENTRIES + 49}`);

  for (let i = 0; i < MAX_NETWORK_ENTRIES + 20; i += 1) {
    buffers.pushNetwork({ url: `http://localhost:5173/${i}`, status: i % 2 === 0 ? 200 : 500 });
  }
  buffers.pushNetwork({ url: 'http://localhost:5173/dead', status: 0, error: 'net::ERR_CONNECTION_REFUSED' });
  const errors = buffers.networkErrors();
  assert.ok(errors.length <= MAX_NETWORK_ENTRIES);
  assert.ok(errors.every((entry) => entry.error || entry.status >= 400));
  assert.ok(errors.some((entry) => entry.error === 'net::ERR_CONNECTION_REFUSED'));
  assert.equal(buffers.consoleLogs()[0].text, 'line 50'); // rings are independent
  buffers.clear();
  assert.equal(buffers.consoleLogs().length, 0);
});

test('console text is clipped and levels normalized', () => {
  const buffers = createInspectBuffers();
  buffers.pushConsole({ level: 'error', text: 'e'.repeat(9000) });
  const [entry] = buffers.consoleLogs();
  assert.equal(entry.level, 'error');
  assert.ok(entry.text.length <= 2001);
  assert.equal(normalizeConsoleLevel(3), 'error');
  assert.equal(normalizeConsoleLevel(2), 'warn');
  assert.equal(normalizeConsoleLevel('warning'), 'warn');
  assert.equal(normalizeConsoleLevel('info'), 'log');
  assert.equal(normalizeConsoleLevel(0), 'log');
});

test('isLoopbackPreviewUrl allows only loopback and the preview scheme', () => {
  assert.ok(isLoopbackPreviewUrl('http://localhost:5173/'));
  assert.ok(isLoopbackPreviewUrl('http://127.0.0.1:3000/path'));
  assert.ok(isLoopbackPreviewUrl('http://[::1]:5173/'));
  assert.ok(isLoopbackPreviewUrl('shadrox-preview://workspace-1/index.html'));
  assert.ok(!isLoopbackPreviewUrl('https://example.com/'));
  assert.ok(!isLoopbackPreviewUrl('http://192.168.1.5:5173/'));
  assert.ok(!isLoopbackPreviewUrl('http://10.0.0.2/'));
  assert.ok(!isLoopbackPreviewUrl('file:///C:/secret.txt'));
  assert.ok(!isLoopbackPreviewUrl('not a url'));
  assert.ok(!isLoopbackPreviewUrl('http://localhost.evil.com/'));
});

test('matchPreviewFrameUrl prefers runtime origins and falls back to the scheme', () => {
  const runtime = (url) => (url.startsWith('http://localhost:5173') ? 'ws-1' : null);
  assert.ok(matchPreviewFrameUrl('http://localhost:5173/x', 'ws-1', runtime));
  assert.ok(!matchPreviewFrameUrl('http://localhost:5173/x', 'ws-2', runtime));
  assert.ok(matchPreviewFrameUrl('shadrox-preview://ws-2/index.html', 'ws-2', runtime));
  assert.ok(!matchPreviewFrameUrl('shadrox-preview://ws-2/index.html', 'ws-1', runtime));
  assert.ok(!matchPreviewFrameUrl('', 'ws-1', runtime));
});

test('originOfUrl and isProjectPreviewOriginUrl normalize and compare origins', () => {
  assert.equal(originOfUrl('http://localhost:5173/dashboard'), 'http://localhost:5173');
  assert.equal(originOfUrl('https://example.com/a/b?c=d'), 'https://example.com');
  assert.equal(originOfUrl('not a url'), null);
  assert.ok(isProjectPreviewOriginUrl('http://localhost:5173/x', 'http://localhost:5173'));
  assert.ok(!isProjectPreviewOriginUrl('http://localhost:9999/x', 'http://localhost:5173'));
  assert.ok(!isProjectPreviewOriginUrl('https://google.com/', 'http://localhost:5173'));
  assert.ok(!isProjectPreviewOriginUrl('http://localhost:5173/x', null));
  assert.ok(!isProjectPreviewOriginUrl('http://localhost:5173/x', ''));
});

test('preview_inspect binds strictly to the project origin and ignores a foreign port', async () => {
  // Lenient workspace matcher (any localhost) but the provider pins :5173; the
  // open frame is on :9999, so strict origin binding must reject it.
  const { electron, handlers, trustedEvent } = fakeElectron({ frameUrl: 'http://localhost:9999/' });
  registerPreviewInspect({
    ...electron,
    getWorkspaceIdForUrl: (url) => (String(url).startsWith('http://localhost') ? 'ws-1' : null),
    getProjectPreviewOrigin: () => 'http://localhost:5173'
  });
  const result = await handlers.get('preview-inspect:run')(trustedEvent, 'ws-1', { action: 'get_dom' });
  assert.equal(result.ok, false);
  assert.match(result.error, /not open/);
});

test('preview_inspect returns NO_PROJECT_PREVIEW_RUNNING when no project server is running', async () => {
  const { electron, handlers, trustedEvent } = fakeElectron({ frameUrl: 'http://localhost:5173/' });
  registerPreviewInspect({
    ...electron,
    getWorkspaceIdForUrl: () => 'ws-1',
    getProjectPreviewOrigin: () => null
  });
  const result = await handlers.get('preview-inspect:run')(trustedEvent, 'ws-1', { action: 'screenshot' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'NO_PROJECT_PREVIEW_RUNNING');
  assert.match(result.error, /NO_PROJECT_PREVIEW_RUNNING/);
});

test('preview_inspect never inspects an external URL tab', async () => {
  // Even if a lenient matcher claims the external tab, the loopback + origin
  // gates refuse it — the project origin is localhost, the tab is google.com.
  const { electron, handlers, trustedEvent } = fakeElectron({ frameUrl: 'https://www.google.com/' });
  registerPreviewInspect({
    ...electron,
    getWorkspaceIdForUrl: () => 'ws-1',
    getProjectPreviewOrigin: () => 'http://localhost:5173'
  });
  const result = await handlers.get('preview-inspect:run')(trustedEvent, 'ws-1', { action: 'get_dom' });
  assert.equal(result.ok, false);
  assert.match(result.error, /not open/);
});

test('preview_inspect targets the managed project origin tab and ignores others', async () => {
  const { electron, handlers, trustedEvent } = fakeElectron({ frameUrl: 'http://localhost:5173/dashboard' });
  registerPreviewInspect({
    ...electron,
    getWorkspaceIdForUrl: (url) => (String(url).startsWith('http://localhost:5173') ? 'ws-1' : null),
    getProjectPreviewOrigin: () => 'http://localhost:5173'
  });
  const result = await handlers.get('preview-inspect:run')(trustedEvent, 'ws-1', { action: 'get_dom', selector: '#root' });
  assert.equal(result.ok, true);
  assert.equal(result.found, true);
});

test('clampRect rejects degenerate geometry and bounds huge rects', () => {
  assert.equal(clampRect(null), null);
  assert.equal(clampRect({ x: 0, y: 0, width: 0, height: 100 }), null);
  assert.equal(clampRect({ x: 0, y: 0, width: NaN, height: 100 }), null);
  assert.deepEqual(clampRect({ x: -5, y: 10.4, width: 9000, height: 600 }), { x: 0, y: 10, width: 8192, height: 600 });
});

function fakeElectron({
  frameUrl = 'http://localhost:5173/',
  frameResult = { found: true, tag: 'div', html: '<div>ok</div>' },
  resizeResult = { found: true, prevStyle: '' },
  restoreResult = { found: true },
  frameDelayMs = 0
} = {}) {
  const handlers = new Map();
  const topScripts = [];
  const frameScripts = [];
  const frame = {
    url: frameUrl,
    isDestroyed: () => false,
    executeJavaScript: async (script) => { frameScripts.push(String(script)); return frameResult; }
  };
  const framesAvailableAt = Date.now() + frameDelayMs;
  const mainFrame = {
    url: 'shadrox-app://renderer/index.html',
    get framesInSubtree() { return Date.now() >= framesAvailableAt ? [frame] : []; },
    executeJavaScript: async (script) => {
      const s = String(script);
      topScripts.push(s);
      if (s.includes('__SHADROX_RESTORE__')) return restoreResult;
      if (s.includes('__SHADROX_RESIZE__')) return resizeResult;
      return [];
    }
  };
  const webContents = { mainFrame, isDestroyed: () => false };
  const win = { webContents, isDestroyed: () => false, capturePage: async () => ({ isEmpty: () => true }) };
  const electron = {
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    app: { on: () => {} },
    BrowserWindow: {
      fromWebContents: (sender) => (sender === webContents ? win : null),
      getAllWindows: () => [win]
    },
    nativeImage: {}
  };
  const trustedEvent = { sender: webContents, senderFrame: mainFrame };
  return { electron, handlers, trustedEvent, win, frame, mainFrame, webContents, topScripts, frameScripts };
}

test('registerPreviewInspect is a no-op without ipcMain', () => {
  assert.equal(registerPreviewInspect({}), null);
  assert.equal(registerPreviewInspect(), null);
});

test('inspect handler rejects untrusted frames and bad requests', async () => {
  const { electron, handlers, trustedEvent, mainFrame } = fakeElectron();
  registerPreviewInspect({ ...electron, getWorkspaceIdForUrl: () => null });
  const run = handlers.get('preview-inspect:run');
  assert.ok(run);

  const foreign = await run({ sender: trustedEvent.sender, senderFrame: { url: 'http://localhost:5173/' } }, 'ws-1', { action: 'get_dom' });
  assert.equal(foreign.ok, false); // senderFrame !== mainFrame

  const noRequest = await run(trustedEvent, 'ws-1', null);
  assert.equal(noRequest.ok, false);
  const badId = await run(trustedEvent, '', { action: 'get_dom' });
  assert.equal(badId.ok, false);
  const unknown = await run(trustedEvent, 'ws-1', { action: 'navigate' });
  assert.ok(unknown.ok === false || unknown.error); // frame not found or unknown action, never success
  void mainFrame;
});

test('inspect handler serves dom/click/type through the preview frame only', async () => {
  const { electron, handlers, trustedEvent } = fakeElectron();
  const runtime = (url) => (url.startsWith('http://localhost:5173') ? 'ws-1' : null);
  registerPreviewInspect({ ...electron, getWorkspaceIdForUrl: runtime });
  const run = handlers.get('preview-inspect:run');

  const dom = await run(trustedEvent, 'ws-1', { action: 'get_dom', selector: '#root' });
  assert.deepEqual(dom, { ok: true, found: true, count: 1, tag: 'div', html: '<div>ok</div>' });
  const domAlias = await run(trustedEvent, 'ws-1', { action: 'dom', selector: '#root' });
  assert.equal(domAlias.ok, true);

  const missing = await run(trustedEvent, 'ws-2', { action: 'get_dom' });
  assert.equal(missing.ok, false);
  assert.match(missing.error, /not open/);

  const badSelector = await run(trustedEvent, 'ws-1', { action: 'click', selector: '#a\u0000b' });
  assert.equal(badSelector.ok, false);

  const tooLongText = await run(trustedEvent, 'ws-1', { action: 'type', selector: 'input', text: 'x'.repeat(3000) });
  assert.equal(tooLongText.ok, false);
});

test('click reports dispatch and paint evidence without claiming verified app state', async () => {
  const confirmed = fakeElectron({
    frameResult: {
      found: true, clicked: true, dispatched: true, defaultPrevented: false, paintWaited: true,
      beforeUrl: 'http://localhost:5173/', afterUrl: 'http://localhost:5173/next', tag: 'a'
    }
  });
  registerPreviewInspect({ ...confirmed.electron, getWorkspaceIdForUrl: () => 'ws-1' });
  const result = await confirmed.handlers.get('preview-inspect:run')(confirmed.trustedEvent, 'ws-1', {
    action: 'click', selector: '#next'
  });
  assert.equal(result.ok, true);
  assert.equal(result.dispatched, true);
  assert.equal(result.paintWaited, true);
  assert.equal(result.afterUrl, 'http://localhost:5173/next');
  assert.equal(Object.hasOwn(result, 'verified'), false);

  const unconfirmed = fakeElectron({ frameResult: { found: true, dispatched: false } });
  registerPreviewInspect({ ...unconfirmed.electron, getWorkspaceIdForUrl: () => 'ws-1' });
  const failed = await unconfirmed.handlers.get('preview-inspect:run')(unconfirmed.trustedEvent, 'ws-1', {
    action: 'click', selector: '#next'
  });
  assert.equal(failed.ok, false);
  assert.match(failed.error, /not confirmed/);
});

test('mobile script reads geometry without navigating or mutating', () => {
  const script = buildMobileScript();
  assert.ok(script.includes('scrollWidth'));
  assert.ok(script.includes('innerWidth'));
  assert.ok(script.includes('getBoundingClientRect'));
  assert.ok(script.includes('offendingSelectors'));
  assert.ok(!/location\s*(?:\.href\s*)?=/.test(script));
  assert.ok(!script.includes('window.open('));
  assert.ok(!script.includes('document.write'));
});

test('resize/restore/reflow scripts are bounded and interpolate via JSON', () => {
  const hostile = '"); window.location = "https://evil.example"; ("';
  const resize = buildResizePreviewScript(hostile, 375, 812);
  assert.ok(resize.includes('__SHADROX_RESIZE__'));
  assert.ok(resize.includes(JSON.stringify(hostile)));
  assert.ok(resize.includes('375'));
  assert.ok(resize.includes('812'));
  assert.ok(!resize.includes(hostile)); // only JSON-escaped
  const recoveryKey = '__shadroxTestRestore';
  const restore = buildRestorePreviewScript(recoveryKey);
  assert.ok(restore.includes('__SHADROX_RESTORE__'));
  assert.ok(restore.includes(JSON.stringify(recoveryKey)));
  const reflow = buildReflowScript();
  assert.ok(reflow.includes('requestAnimationFrame'));
  assert.equal(MOBILE_VIEWPORT_WIDTH, 375);
  assert.equal(MOBILE_VIEWPORT_HEIGHT, 812);
});

test('inspect handler serves the mobile overflow probe through the preview frame', async () => {
  const { electron, handlers, trustedEvent, topScripts, frameScripts } = fakeElectron({
    frameResult: { scrollWidth: 820, clientWidth: 375, offendingSelectors: ['div.hero', 'img#banner'] }
  });
  const runtime = (url) => (url.startsWith('http://localhost:5173') ? 'ws-1' : null);
  registerPreviewInspect({ ...electron, getWorkspaceIdForUrl: runtime });
  const run = handlers.get('preview-inspect:run');

  const mobile = await run(trustedEvent, 'ws-1', { action: 'mobile' });
  assert.equal(mobile.ok, false, 'horizontal overflow is flagged as a failure at the source');
  assert.equal(mobile.mobileOverflow.scrollWidth, 820);
  assert.equal(mobile.mobileOverflow.clientWidth, 375);
  assert.deepEqual(mobile.mobileOverflow.offendingSelectors, ['div.hero', 'img#banner']);
  // True emulation: the iframe was resized to 375x812 in the top document, a
  // reflow ran in the frame, and the original style was restored afterwards.
  const resizeCall = topScripts.find((s) => s.includes('__SHADROX_RESIZE__'));
  const restoreCall = topScripts.find((s) => s.includes('__SHADROX_RESTORE__'));
  assert.ok(resizeCall && resizeCall.includes('375'));
  assert.ok(restoreCall);
  assert.ok(frameScripts.some((s) => s.includes('__SHADROX_REFLOW__')));
  assert.ok(topScripts.indexOf(resizeCall) < topScripts.indexOf(restoreCall));

  const missing = await run(trustedEvent, 'ws-2', { action: 'mobile' });
  assert.equal(missing.ok, false);
  assert.match(missing.error, /not open/);
});

test('mobile probe passes (ok: true) when content fits the 375px viewport', async () => {
  const { electron, handlers, trustedEvent } = fakeElectron({
    frameResult: { scrollWidth: 375, clientWidth: 375, offendingSelectors: [] }
  });
  const runtime = (url) => (url.startsWith('http://localhost:5173') ? 'ws-1' : null);
  registerPreviewInspect({ ...electron, getWorkspaceIdForUrl: runtime });
  const run = handlers.get('preview-inspect:run');

  const mobile = await run(trustedEvent, 'ws-1', { action: 'mobile' });
  assert.equal(mobile.ok, true, 'no overflow ⇒ ok stays true');
  assert.equal(mobile.mobileOverflow.scrollWidth, 375);
  assert.equal(mobile.mobileOverflow.clientWidth, 375);
  assert.deepEqual(mobile.mobileOverflow.offendingSelectors, []);
});

test('mobile probe waits for the preview iframe to mount after server ready', async () => {
  const { electron, handlers, trustedEvent } = fakeElectron({
    frameDelayMs: 75,
    frameResult: { scrollWidth: 375, clientWidth: 375, offendingSelectors: [] }
  });
  registerPreviewInspect({ ...electron, getWorkspaceIdForUrl: () => 'ws-1' });
  const result = await handlers.get('preview-inspect:run')(trustedEvent, 'ws-1', { action: 'mobile' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.mobileOverflow, { scrollWidth: 375, clientWidth: 375, offendingSelectors: [] });
});

test('mobile probe fails honestly when the pane cannot be resized and still checks restoration', async () => {
  const { electron, handlers, trustedEvent, topScripts } = fakeElectron({ resizeResult: { found: false } });
  registerPreviewInspect({ ...electron, getWorkspaceIdForUrl: () => 'ws-1' });
  const run = handlers.get('preview-inspect:run');
  const result = await run(trustedEvent, 'ws-1', { action: 'mobile' });
  assert.equal(result.ok, false);
  assert.match(result.error, /375x812|resize/i);
  assert.ok(topScripts.some((s) => s.includes('__SHADROX_RESTORE__')));
});

test('inspect handler refuses non-loopback preview frames', async () => {
  const { electron, handlers, trustedEvent } = fakeElectron({ frameUrl: 'https://example.com/' });
  registerPreviewInspect({ ...electron, getWorkspaceIdForUrl: () => 'ws-1' });
  const run = handlers.get('preview-inspect:run');
  const result = await run(trustedEvent, 'ws-1', { action: 'get_dom' });
  assert.equal(result.ok, false);
  assert.match(result.error, /not open/);
});

test('console and network rings are readable per workspace', async () => {
  const { electron, handlers, trustedEvent } = fakeElectron();
  const registered = registerPreviewInspect({ ...electron, getWorkspaceIdForUrl: () => null });
  registered.buffersFor('ws-1').pushConsole({ level: 'error', text: 'boom' });
  registered.buffersFor('ws-1').pushNetwork({ url: 'http://localhost:5173/api', status: 500 });
  const run = handlers.get('preview-inspect:run');
  const logs = await run(trustedEvent, 'ws-1', { action: 'get_console_logs' });
  assert.equal(logs.ok, true);
  assert.equal(logs.logs[0].message, 'boom');
  const logsAlias = await run(trustedEvent, 'ws-1', { action: 'console' });
  assert.equal(logsAlias.logs[0].message, 'boom');
  const errors = await run(trustedEvent, 'ws-1', { action: 'get_network_errors' });
  assert.equal(errors.ok, true);
  assert.equal(errors.errors[0].status, 500);
  const errorsAlias = await run(trustedEvent, 'ws-1', { action: 'network' });
  assert.equal(errorsAlias.errors[0].status, 500);
  const other = await run(trustedEvent, 'ws-2', { action: 'get_console_logs' });
  assert.equal(other.logs.length, 0);

  registered.resetWorkspaceBuffers('ws-1', 2);
  const afterResetLogs = await run(trustedEvent, 'ws-1', { action: 'get_console_logs' });
  assert.equal(afterResetLogs.ok, true);
  assert.equal(afterResetLogs.previewRunId, 2);
  assert.equal(afterResetLogs.logs.length, 0);
  const afterResetNet = await run(trustedEvent, 'ws-1', { action: 'get_network_errors' });
  assert.equal(afterResetNet.previewRunId, 2);
  assert.equal(afterResetNet.errors.length, 0);
});

test('get_dom waits for delayed preview frame mount when project server is running', async () => {
  const { electron, handlers, trustedEvent } = fakeElectron({
    frameDelayMs: 60,
    frameResult: { found: true, tag: 'main', html: '<main>mounted</main>' }
  });
  registerPreviewInspect({
    ...electron,
    getWorkspaceIdForUrl: () => 'ws-1',
    getProjectPreviewOrigin: () => 'http://localhost:5173'
  });
  const result = await handlers.get('preview-inspect:run')(trustedEvent, 'ws-1', { action: 'get_dom', selector: 'main' });
  assert.equal(result.ok, true);
  assert.equal(result.tag, 'main');
  assert.equal(result.html, '<main>mounted</main>');
});

test('click and type scripts include pointer/mouse sequences plus select and checkbox support', () => {
  const clickScript = buildClickScript('#submit');
  assert.ok(clickScript.includes("PointerEvent('pointerdown'"));
  assert.ok(clickScript.includes("MouseEvent('mousedown'"));
  assert.ok(clickScript.includes("PointerEvent('pointerup'"));
  assert.ok(clickScript.includes("MouseEvent('mouseup'"));
  assert.ok(clickScript.includes("MouseEvent('click'"));

  const selectScript = buildTypeScript('select#country', 'India');
  assert.ok(selectScript.includes('HTMLSelectElement'));
  assert.ok(selectScript.includes("tag === 'select'"));
  assert.ok(selectScript.includes("el.type === 'checkbox'"));
});