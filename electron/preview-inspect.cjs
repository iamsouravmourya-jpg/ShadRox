'use strict';

/**
 * preview-inspect: bounded, loopback-only inspection of the EXISTING preview
 * iframe. The agent can screenshot the pane, read console/network rings, query
 * the DOM, click and type — but it can never navigate the preview away from its
 * origin, reach a non-loopback URL, or pull unbounded payloads into context.
 *
 * Registration is self-contained (main.cjs is owned elsewhere): preview-runtime
 * calls registerPreviewInspect with the electron module when ipcMain exists.
 * Under plain `node --test`, require('electron') yields a string path, so the
 * registration is skipped and only the pure helpers below are exercised.
 */

const { unwrapErrorMessage } = require('./error-utils.cjs');

const MAX_SELECTOR_LENGTH = 200;
const MAX_TYPE_TEXT_LENGTH = 2000;
const MAX_DOM_HTML_CHARS = 20000;
const MAX_CONSOLE_ENTRIES = 200;
const MAX_NETWORK_ENTRIES = 100;
const MAX_LOG_TEXT_CHARS = 2000;
const MAX_URL_CHARS = 2000;
const MAX_SCREENSHOT_WIDTH = 1024;
const MAX_SCREENSHOT_DATAURL_CHARS = 1_500_000;
const FRAME_SCRIPT_TIMEOUT_MS = 8000;
const PREVIEW_FRAME_MOUNT_WAIT_MS = 1500;
const PREVIEW_SCHEME = 'shadrox-preview';
const MAX_MOBILE_OFFENDERS = 10;
const MOBILE_VIEWPORT_WIDTH = 375;
const MOBILE_VIEWPORT_HEIGHT = 812;

/**
 * A selector is interpolated into frame scripts via JSON.stringify, so quotes
 * cannot break out; we still reject control characters and oversize input so a
 * hostile tool call cannot smuggle a payload or blow the context budget.
 */
function sanitizeInspectSelector(value) {
  if (typeof value !== 'string') return null;
  const selector = value.trim().slice(0, MAX_SELECTOR_LENGTH);
  if (!selector) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(selector)) return null;
  return selector;
}

function clipText(value, limit) {
  const text = typeof value === 'string' ? value : String(value ?? '');
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function extractRouteFromUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl);
    return (parsed.pathname || '/') + (parsed.search || '');
  } catch {
    return null;
  }
}

/** DOM read: outerHTML of the first match, hard-capped. Never mutates. */
function buildDomScript(selector) {
  const sel = JSON.stringify(selector);
  return `(() => {
    try {
      const el = document.querySelector(${sel});
      if (!el) return { found: false };
      return {
        found: true,
        tag: el.tagName ? el.tagName.toLowerCase() : '',
        html: (el.outerHTML || '').slice(0, ${MAX_DOM_HTML_CHARS})
      };
    } catch (error) {
      return { found: false, error: String(error && error.message || error) };
    }
  })()`;
}

/** Click: explicitly dispatch pointer + mouse sequence, then wait two frames/paints. */
function buildClickScript(selector) {
  const sel = JSON.stringify(selector);
  return `(async () => {
    try {
      const el = document.querySelector(${sel});
      if (!el) return { found: false };
      if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center' });
      const beforeUrl = String(window.location.href || '');
      const opts = { bubbles: true, cancelable: true, view: window };
      if (typeof PointerEvent === 'function') {
        el.dispatchEvent(new PointerEvent('pointerdown', opts));
      }
      el.dispatchEvent(new MouseEvent('mousedown', opts));
      if (typeof PointerEvent === 'function') {
        el.dispatchEvent(new PointerEvent('pointerup', opts));
      }
      el.dispatchEvent(new MouseEvent('mouseup', opts));
      const event = new MouseEvent('click', opts);
      const dispatched = el.dispatchEvent(event);
      const defaultPrevented = event.defaultPrevented === true;
      const paintWaited = await new Promise((resolve, reject) => {
        try {
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
          } else {
            setTimeout(() => resolve(true), 50);
          }
        } catch (error) { reject(error); }
      });
      return {
        found: true, clicked: true, dispatched, defaultPrevented, paintWaited,
        beforeUrl, afterUrl: String(window.location.href || ''),
        tag: el.tagName ? el.tagName.toLowerCase() : ''
      };
    } catch (error) {
      return { found: false, dispatched: false, error: String(error && error.message || error) };
    }
  })()`;
}

/**
 * Type: native value/checked setter (React-compatible) + input/change events for
 * form controls (input, textarea, select, checkbox/radio, contenteditable). The
 * text is JSON-stringified so it can never terminate the script.
 */
function buildTypeScript(selector, text) {
  const sel = JSON.stringify(selector);
  const value = JSON.stringify(clipText(text, MAX_TYPE_TEXT_LENGTH));
  return `(() => {
    try {
      const el = document.querySelector(${sel});
      if (!el) return { found: false };
      const tag = el.tagName ? el.tagName.toLowerCase() : '';
      if (tag === 'input' && (el.type === 'checkbox' || el.type === 'radio')) {
        const lower = String(${value}).trim().toLowerCase();
        const wantChecked = lower === 'false' || lower === '0' || lower === 'no' || lower === 'off' || lower === 'unchecked' ? false : true;
        if (Boolean(el.checked) !== wantChecked) {
          if (typeof el.click === 'function') {
            el.click();
          } else {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'checked')?.set;
            if (setter) setter.call(el, wantChecked); else el.checked = wantChecked;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          }
        }
        return { found: true, typed: true, tag };
      }
      if (tag === 'select') {
        const rawVal = String(${value});
        const options = Array.prototype.slice.call(el.options || []);
        const match = options.find((opt) => opt.value === rawVal) || options.find((opt) => String(opt.text || '').trim() === rawVal.trim());
        const nextVal = match ? match.value : rawVal;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')?.set;
        if (setter) setter.call(el, nextVal); else el.value = nextVal;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { found: true, typed: Boolean(match) || el.value === nextVal, tag };
      }
      if (tag === 'input' || tag === 'textarea') {
        const proto = tag === 'input' ? window.HTMLInputElement.prototype : window.HTMLTextAreaElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(el, ${value}); else el.value = ${value};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { found: true, typed: true, tag };
      }
      if (el.isContentEditable) {
        el.textContent = ${value};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return { found: true, typed: true, tag };
      }
      return { found: true, typed: false, error: 'Element is not an input, textarea, select, or contenteditable.' };
    } catch (error) {
      return { found: false, error: String(error && error.message || error) };
    }
  })()`;
}

/**
 * Runs in the TOP frame: enumerate preview iframes with their bounding rects
 * so main can capturePage() exactly the preview pane. Reading geometry only —
 * no src writes, no navigation.
 */
function buildPreviewRectsScript() {
  return `(() => {
    try {
      const out = [];
      for (const frame of document.querySelectorAll('iframe')) {
        const rect = frame.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) continue;
        out.push({
          src: String(frame.getAttribute('src') || ''),
          rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
        });
        if (out.length >= 12) break;
      }
      return out;
    } catch (error) {
      return [];
    }
  })()`;
}

/**
 * Mobile overflow probe: read raw geometry in the preview frame. No selector,
 * no mutation, no navigation. scrollWidth is the document's true content width;
 * clientWidth is the viewport. Offenders are elements whose right edge crosses
 * the viewport, capped so a hostile page cannot flood the context budget.
 */
function buildMobileScript() {
  return `(() => {
    try {
      const viewport = window.innerWidth || document.documentElement.clientWidth || 0;
      const scrollWidth = Math.max(
        document.documentElement ? document.documentElement.scrollWidth : 0,
        document.body ? document.body.scrollWidth : 0
      );
      const offenders = [];
      const nodes = document.querySelectorAll('body *');
      for (const el of nodes) {
        const rect = el.getBoundingClientRect();
        if (rect.width < 1 && rect.height < 1) continue;
        if (rect.right > viewport + 1 || rect.left < -1) {
          let sel = el.tagName ? el.tagName.toLowerCase() : '?';
          if (el.id) sel += '#' + el.id;
          else if (el.className && typeof el.className === 'string') {
            const cls = el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2).join('.');
            if (cls) sel += '.' + cls;
          }
          offenders.push(sel.slice(0, 120));
          if (offenders.length >= ${MAX_MOBILE_OFFENDERS}) break;
        }
      }
      return { scrollWidth, clientWidth: viewport, offendingSelectors: offenders };
    } catch (error) {
      return { error: String(error && error.message || error) };
    }
  })()`;
}

/**
 * Resize the preview iframe ELEMENT in the top document to a true mobile
 * viewport. The probe runs INSIDE the iframe, so its window.innerWidth is the
 * iframe element's width — the only lever that genuinely makes the layout 375px
 * wide (device-emulating the top webContents would not change a cross-site
 * iframe's innerWidth). Returns the previous inline style so the caller can put
 * it back. `__SHADROX_RESIZE__` is a stable marker for tests.
 */
function buildResizePreviewScript(frameUrl, width, height, recoveryKey = '__shadroxMobileRestore') {
  const target = JSON.stringify(String(frameUrl || ''));
  const key = JSON.stringify(String(recoveryKey));
  const w = Math.max(1, Math.round(Number(width) || MOBILE_VIEWPORT_WIDTH));
  const h = Math.max(1, Math.round(Number(height) || MOBILE_VIEWPORT_HEIGHT));
  return `/* __SHADROX_RESIZE__ */ (() => {
    try {
      const target = ${target};
      const recoveryKey = ${key};
      const frames = Array.prototype.slice.call(document.querySelectorAll('iframe'));
      const sameOrigin = (frame) => {
        try { return new URL(frame.src).origin === new URL(target).origin; } catch { return false; }
      };
      let el = frames.find((f) => f.getAttribute('src') === target) || frames.find((f) => f.src === target);
      if (!el) {
        const marked = frames.filter((f) => f.getAttribute('data-shadrox-local-preview') === 'true' && sameOrigin(f));
        if (marked.length === 1) el = marked[0];
      }
      if (!el) {
        const titled = frames.filter((f) => f.title === 'ShadRox Local Project Preview' && sameOrigin(f));
        if (titled.length === 1) el = titled[0];
      }
      if (!el) {
        const candidates = frames.filter(sameOrigin);
        if (candidates.length === 1) el = candidates[0];
      }
      if (!el) return { found: false, error: 'No unambiguous preview iframe matches this runtime URL.' };
      const prevStyle = el.getAttribute('style');
      // Install the recovery snapshot BEFORE the first style write. If IPC times
      // out after mutation, the host can still find this exact element by key.
      el[recoveryKey] = { prevStyle: prevStyle === null ? null : prevStyle };
      let mutated = false;
      try {
        mutated = true;
        el.style.width = ${w} + 'px';
        el.style.height = ${h} + 'px';
        if (el.style.maxWidth) el.style.maxWidth = 'none';
        el.style.flex = '0 0 auto';
        return { found: true, mutated, snapshot: true };
      } catch (error) {
        return { found: true, mutated, snapshot: true, error: String(error && error.message || error) };
      }
    } catch (error) {
      return { found: false, mutated: false, snapshot: false, error: String(error && error.message || error) };
    }
  })()`;
}

/** Restore by the unique pre-mutation snapshot, even if the SPA URL changed. */
function buildRestorePreviewScript(recoveryKey = '__shadroxMobileRestore') {
  const key = JSON.stringify(String(recoveryKey));
  return `/* __SHADROX_RESTORE__ */ (() => {
    try {
      const recoveryKey = ${key};
      const frames = Array.prototype.slice.call(document.querySelectorAll('iframe'));
      const el = frames.find((frame) => Object.prototype.hasOwnProperty.call(frame, recoveryKey));
      if (!el) return { found: false };
      const snapshot = el[recoveryKey];
      const prev = snapshot && typeof snapshot.prevStyle === 'string' ? snapshot.prevStyle : null;
      if (prev === null) el.removeAttribute('style'); else el.setAttribute('style', prev);
      delete el[recoveryKey];
      return { found: true, restored: true };
    } catch (error) {
      return { found: true, restored: false, error: String(error && error.message || error) };
    }
  })()`;
}

/**
 * Wait one paint so the resized iframe reflows before geometry is read. Resolves
 * in the iframe's own frame; falls back to a timer where rAF is unavailable.
 */
function buildReflowScript() {
  return `/* __SHADROX_REFLOW__ */ new Promise((resolve, reject) => {
    try {
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve({ ok: true })));
      } else {
        setTimeout(() => resolve({ ok: true }), 50);
      }
    } catch (error) {
      reject(new Error(String(error && error.message || error)));
    }
  })`;
}

/** Bounded ring buffers, one set per workspace. Oldest entries fall off. */
function createInspectBuffers({ consoleLimit = MAX_CONSOLE_ENTRIES, networkLimit = MAX_NETWORK_ENTRIES } = {}) {
  const consoleEntries = [];
  const networkEntries = [];

  function pushRing(ring, entry, limit) {
    ring.push(entry);
    while (ring.length > limit) ring.shift();
  }

  return {
    pushConsole(entry) {
      const url = entry.url ? clipText(entry.url, MAX_URL_CHARS) : null;
      const route = typeof entry.route === 'string' && entry.route.trim()
        ? entry.route.trim().slice(0, 300)
        : (url ? extractRouteFromUrl(url) : null);
      pushRing(consoleEntries, {
        level: entry.level === 'error' || entry.level === 'warn' ? entry.level : 'log',
        text: clipText(entry.text, MAX_LOG_TEXT_CHARS),
        timestamp: Number(entry.timestamp) || Date.now(),
        ...(url ? { url } : {}),
        ...(route ? { route } : {})
      }, consoleLimit);
    },
    pushNetwork(entry) {
      pushRing(networkEntries, {
        url: clipText(entry.url, MAX_URL_CHARS),
        method: typeof entry.method === 'string' ? entry.method.slice(0, 12) : 'GET',
        status: Number.isFinite(entry.status) ? entry.status : 0,
        error: entry.error ? clipText(entry.error, 300) : null,
        timestamp: Number(entry.timestamp) || Date.now()
      }, networkLimit);
    },
    consoleLogs() {
      return consoleEntries.slice();
    },
    networkErrors() {
      return networkEntries.filter((entry) => entry.error || entry.status >= 400);
    },
    clear() {
      consoleEntries.length = 0;
      networkEntries.length = 0;
    }
  };
}

/** Only loopback dev servers and the internal static-preview scheme qualify. */
function isLoopbackPreviewUrl(value) {
  let target;
  try {
    target = new URL(String(value));
  } catch {
    return false;
  }
  if (target.protocol === `${PREVIEW_SCHEME}:`) return true;
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return false;
  const host = target.hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

/** The normalized origin (scheme://host:port) of a URL, or null. */
function originOfUrl(value) {
  try {
    return new URL(String(value)).origin;
  } catch {
    return null;
  }
}

/**
 * Strict project-port binding: a frame/request URL is the workspace's managed
 * preview only when its origin equals `projectPreviewOrigin`. External sites
 * (https://google.com) and foreign loopback ports never match. A null/empty
 * project origin means "no project dev server is running" → nothing matches.
 */
function isProjectPreviewOriginUrl(value, projectPreviewOrigin) {
  if (typeof projectPreviewOrigin !== 'string' || !projectPreviewOrigin) return false;
  return originOfUrl(value) === projectPreviewOrigin;
}

/** Map a frame/request URL to a workspace: runtime origins first, scheme second. */
function matchPreviewFrameUrl(url, workspaceId, getWorkspaceIdForUrl) {
  if (typeof url !== 'string' || !url) return false;
  try {
    if (getWorkspaceIdForUrl && getWorkspaceIdForUrl(url) === workspaceId) return true;
  } catch {
    // fall through to the scheme check
  }
  try {
    const target = new URL(url);
    return target.protocol === `${PREVIEW_SCHEME}:` && target.hostname === workspaceId;
  } catch {
    return false;
  }
}

function clampRect(rect) {
  if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return null;
  const width = Math.min(8192, Math.max(1, Math.round(rect.width)));
  const height = Math.min(8192, Math.max(1, Math.round(rect.height)));
  if (width < 2 || height < 2) return null;
  return { x: Math.max(0, Math.round(rect.x)), y: Math.max(0, Math.round(rect.y)), width, height };
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms.`)), ms);
    timer.unref?.();
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); }
    );
  });
}

function normalizeConsoleLevel(level) {
  if (level === 'error' || level === 3) return 'error';
  if (level === 'warning' || level === 'warn' || level === 2) return 'warn';
  return 'log';
}

/**
 * Wire the single 'preview-inspect:run' channel. Called from preview-runtime
 * with the real electron module; a no-op when ipcMain is unavailable (tests).
 */
function registerPreviewInspect({ ipcMain, app, BrowserWindow, nativeImage, getWorkspaceIdForUrl, getProjectPreviewOrigin, getMainWindow } = {}) {
  if (!ipcMain || typeof ipcMain.handle !== 'function') return null;

  const buffersByWorkspace = new Map();
  const attachedContents = new WeakSet();
  let sessionAttached = false;

  const hasProjectOriginProvider = typeof getProjectPreviewOrigin === 'function';

  /**
   * The managed project origin for a workspace:
   * - `undefined` → no provider wired (legacy/tests): fall back to workspace-origin matching.
   * - `null` → provider says NO project dev server is running.
   * - string → the exact origin (scheme://host:port) the managed preview is bound to.
   */
  function projectOriginFor(workspaceId) {
    if (!hasProjectOriginProvider) return undefined;
    try {
      const origin = getProjectPreviewOrigin(workspaceId);
      return typeof origin === 'string' && origin ? origin : null;
    } catch {
      return null;
    }
  }

  /**
   * A URL belongs to the workspace's managed preview: it matches the workspace
   * origin AND (when a project origin is known) is exactly that origin. When the
   * provider reports no running server, nothing matches — external/foreign tabs
   * are never inspected.
   */
  function frameUrlMatchesProject(url, workspaceId) {
    if (!matchPreviewFrameUrl(url, workspaceId, getWorkspaceIdForUrl)) return false;
    if (!isLoopbackPreviewUrl(url)) return false;
    const projectOrigin = projectOriginFor(workspaceId);
    if (projectOrigin === undefined) return true;
    if (!projectOrigin) return false;
    return isProjectPreviewOriginUrl(url, projectOrigin);
  }

  function buffersFor(workspaceId) {
    let buffers = buffersByWorkspace.get(workspaceId);
    if (!buffers) {
      buffers = createInspectBuffers();
      buffers.previewRunId = 1;
      buffersByWorkspace.set(workspaceId, buffers);
      // Keep the map bounded even if workspaces churn.
      if (buffersByWorkspace.size > 24) {
        const oldest = buffersByWorkspace.keys().next().value;
        if (oldest !== workspaceId) buffersByWorkspace.delete(oldest);
      }
    }
    return buffers;
  }

  function resetWorkspaceBuffers(workspaceId, previewRunId) {
    if (typeof workspaceId !== 'string' || !workspaceId) return null;
    buffersByWorkspace.delete(workspaceId);
    const fresh = buffersFor(workspaceId);
    if (typeof previewRunId === 'number' && Number.isFinite(previewRunId)) {
      fresh.previewRunId = previewRunId;
    }
    return fresh;
  }

  function attachListeners(contents) {
    if (!contents || attachedContents.has(contents)) return;
    attachedContents.add(contents);

    contents.on('console-message', (detailsOrEvent, levelArg, messageArg) => {
      try {
        // New Electron passes a details object; legacy passes positional args.
        const details = detailsOrEvent && typeof detailsOrEvent === 'object' && 'message' in detailsOrEvent
          ? detailsOrEvent
          : { level: levelArg, message: messageArg, frame: null };
        const frameUrl = details.frame?.url || '';
        let workspaceId = null;
        for (const id of buffersByWorkspace.keys()) {
          if (matchPreviewFrameUrl(frameUrl, id, getWorkspaceIdForUrl)) { workspaceId = id; break; }
        }
        if (!workspaceId && getWorkspaceIdForUrl) workspaceId = getWorkspaceIdForUrl(frameUrl);
        if (!workspaceId) {
          try {
            const target = new URL(frameUrl);
            if (target.protocol === `${PREVIEW_SCHEME}:`) workspaceId = target.hostname;
          } catch { /* not a preview frame */ }
        }
        if (!workspaceId || typeof details.message !== 'string') return;
        buffersFor(workspaceId).pushConsole({
          level: normalizeConsoleLevel(details.level),
          text: details.message,
          url: frameUrl,
          route: extractRouteFromUrl(frameUrl),
          timestamp: Date.now()
        });
      } catch {
        // Inspection must never break the preview itself.
      }
    });

    if (!sessionAttached && contents.session?.webRequest) {
      sessionAttached = true;
      const webRequest = contents.session.webRequest;
      const recordNetwork = (details, error) => {
        try {
          const url = details.url || '';
          if (!isLoopbackPreviewUrl(url) && !url.startsWith(`${PREVIEW_SCHEME}:`)) return;
          let workspaceId = null;
          const frameUrl = details.frame?.url || '';
          for (const id of buffersByWorkspace.keys()) {
            if (matchPreviewFrameUrl(frameUrl, id, getWorkspaceIdForUrl) || matchPreviewFrameUrl(url, id, getWorkspaceIdForUrl)) {
              workspaceId = id;
              break;
            }
          }
          if (!workspaceId && getWorkspaceIdForUrl) workspaceId = getWorkspaceIdForUrl(url) || getWorkspaceIdForUrl(frameUrl);
          if (!workspaceId) {
            try {
              const target = new URL(frameUrl || url);
              if (target.protocol === `${PREVIEW_SCHEME}:`) workspaceId = target.hostname;
            } catch { /* ignore */ }
          }
          if (!workspaceId) return;
          buffersFor(workspaceId).pushNetwork({
            url,
            method: details.method,
            status: details.statusCode,
            error: error || null,
            timestamp: Date.now()
          });
        } catch { /* never break requests */ }
      };
      // onCompleted/onErrorOccurred are unused by main.cjs (it only registers
      // onBeforeRequest/onHeadersReceived), so these slots are free.
      webRequest.onCompleted({ urls: ['http://*/*', 'https://*/*'] }, (details) => recordNetwork(details, null));
      webRequest.onErrorOccurred({ urls: ['http://*/*', 'https://*/*'] }, (details) => recordNetwork(details, details.error || 'net error'));
    }
  }

  function attachAllWindows() {
    try {
      for (const win of BrowserWindow.getAllWindows()) attachListeners(win.webContents);
    } catch { /* window list unavailable */ }
  }

  if (app && typeof app.on === 'function') {
    app.on('browser-window-created', (_event, win) => attachListeners(win?.webContents));
  }

  function trustedWindow(event) {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return null;
    // Only the app's own top frame may drive inspection — never a preview
    // iframe or a detached/destroyed frame (fail closed, like desktop-security).
    if (event.sender !== win.webContents) return null;
    const frame = event.senderFrame;
    if (!frame || frame !== event.sender.mainFrame) return null;
    if (typeof frame.isDestroyed === 'function' && frame.isDestroyed()) return null;
    try {
      if (new URL(frame.url).protocol === `${PREVIEW_SCHEME}:`) return null;
    } catch {
      return null;
    }
    const main = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (main && main !== win) return null;
    return win;
  }

  function findPreviewFrame(win, workspaceId) {
    const frames = win.webContents.mainFrame?.framesInSubtree || [];
    for (const frame of frames) {
      let url = '';
      try { url = frame.url || ''; } catch { continue; }
      if (!frameUrlMatchesProject(url, workspaceId)) continue;
      try {
        if (typeof frame.isDestroyed === 'function' && frame.isDestroyed()) continue;
      } catch { continue; }
      return frame;
    }
    return null;
  }

  async function waitForPreviewFrame(win, workspaceId) {
    const deadline = Date.now() + PREVIEW_FRAME_MOUNT_WAIT_MS;
    while (Date.now() < deadline) {
      const frame = findPreviewFrame(win, workspaceId);
      if (frame) return frame;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return findPreviewFrame(win, workspaceId);
  }

  async function runFrameScript(frame, script, label) {
    return withTimeout(frame.executeJavaScript(script, true), FRAME_SCRIPT_TIMEOUT_MS, label);
  }

  async function captureScreenshot(win, workspaceId) {
    const rects = await withTimeout(
      win.webContents.mainFrame.executeJavaScript(buildPreviewRectsScript(), true),
      FRAME_SCRIPT_TIMEOUT_MS,
      'preview geometry read'
    );
    const candidates = Array.isArray(rects) ? rects : [];
    const match = candidates.find((entry) => entry && frameUrlMatchesProject(entry.src, workspaceId));
    const bounds = clampRect(match?.rect);
    if (!bounds) {
      return { ok: false, error: 'The preview pane is not visible in the window, so there is nothing to capture.' };
    }
    const image = await win.capturePage(bounds);
    if (!image || image.isEmpty()) {
      return { ok: false, error: 'Nothing is painting in the preview pane yet.' };
    }
    const size = image.getSize();
    const scaled = size.width > MAX_SCREENSHOT_WIDTH ? image.resize({ width: MAX_SCREENSHOT_WIDTH }) : image;
    const dataUrl = scaled.toDataURL();
    if (dataUrl.length > MAX_SCREENSHOT_DATAURL_CHARS) {
      return { ok: false, error: 'The screenshot is too large to return inline. Ask for get_dom instead.' };
    }
    return { ok: true, dataUrl, width: scaled.getSize().width, height: scaled.getSize().height };
  }

  ipcMain.handle('preview-inspect:run', async (event, workspaceId, request) => {
    try {
      const win = trustedWindow(event);
      if (!win) return { ok: false, error: 'Inspection is only available from the ShadRox main window.' };
      if (typeof workspaceId !== 'string' || !workspaceId || workspaceId.length > 200) {
        return { ok: false, error: 'A valid workspace id is required.' };
      }
      if (!request || typeof request !== 'object' || typeof request.action !== 'string') {
        return { ok: false, error: 'An inspect request with an action is required.' };
      }
      attachAllWindows();
      // The renderer tool speaks short action names; keep the long forms as
      // aliases so direct IPC callers and tests can use either.
      const aliases = { console: 'get_console_logs', network: 'get_network_errors', dom: 'get_dom' };
      const action = Object.hasOwn(aliases, request.action) ? aliases[request.action] : request.action;

      if (action === 'get_console_logs') {
        const buffers = buffersFor(workspaceId);
        const previewRunId = buffers.previewRunId ?? 1;
        const logs = buffers.consoleLogs().map((entry) => ({
          level: entry.level,
          message: entry.text,
          timestamp: entry.timestamp,
          previewRunId,
          ...(entry.url ? { url: entry.url } : {}),
          ...(entry.route ? { route: entry.route } : {})
        }));
        return { ok: true, logs, previewRunId };
      }
      if (action === 'get_network_errors') {
        const buffers = buffersFor(workspaceId);
        return { ok: true, errors: buffers.networkErrors(), previewRunId: buffers.previewRunId ?? 1 };
      }

      const knownFrameActions = new Set(['screenshot', 'get_dom', 'click', 'type', 'mobile']);
      if (!knownFrameActions.has(action)) {
        return { ok: false, error: `Unknown preview inspect action "${clipText(action, 60)}".` };
      }

      const projectOrigin = projectOriginFor(workspaceId);
      if (hasProjectOriginProvider && !projectOrigin) {
        return {
          ok: false,
          code: 'NO_PROJECT_PREVIEW_RUNNING',
          error: 'NO_PROJECT_PREVIEW_RUNNING: no project dev server is running for this workspace, so there is nothing to inspect. Start the project preview first (preview_control start), then retry. External/foreign tabs are never inspected.'
        };
      }

      const frame = await waitForPreviewFrame(win, workspaceId);
      if (!frame) {
        return { ok: false, code: 'PREVIEW_FRAME_NOT_OPEN', error: action === 'mobile'
          ? 'Mobile frame failed: the preview pane for this workspace is not open. Start the preview first, then inspect it.'
          : 'The preview pane for this workspace is not open. Start the preview first, then inspect it.' };
      }

      if (action === 'screenshot') {
        return await captureScreenshot(win, workspaceId);
      }

      if (action === 'mobile') {
        // True 375x812 emulation: resize the iframe element in the top document,
        // wait two paints, measure inside it, and restore the exact pre-probe
        // inline style. A unique recovery snapshot is installed before mutation
        // so even a timed-out resize IPC can be restored by the host.
        const frameUrl = (() => { try { return frame.url || ''; } catch { return ''; } })();
        const top = win.webContents.mainFrame;
        const recoveryKey = `__shadroxMobileRestore_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
        const stageFailure = (stage, detail) => `Mobile ${stage} failed: ${detail}`;
        let failure = null;
        let measured = null;
        let resizeAttempted = false;
        let resizeMayHaveChanged = false;
        try {
          resizeAttempted = true;
          let resize;
          try {
            resize = await withTimeout(top.executeJavaScript(buildResizePreviewScript(frameUrl, MOBILE_VIEWPORT_WIDTH, MOBILE_VIEWPORT_HEIGHT, recoveryKey), true), FRAME_SCRIPT_TIMEOUT_MS, 'mobile resize');
          } catch (error) {
            resizeMayHaveChanged = true;
            failure = stageFailure('resize', `${unwrapErrorMessage(error)} The preview may have been partially resized; restoration will be attempted.`);
          }
          if (!failure) {
            if (!resize || typeof resize !== 'object') {
              resizeMayHaveChanged = true;
              failure = stageFailure('resize', 'the preview returned no resize result. Ensure the pane is mounted and try again.');
            } else {
              resizeMayHaveChanged = resize.snapshot === true || resize.mutated === true || resize.found === true;
              if (resize.found !== true || resize.error) {
                failure = stageFailure('resize', `${resize.error || 'the preview iframe was not found'} Ensure the local preview pane is mounted, then retry.`);
              }
            }
          }
          if (!failure) {
            try {
              const reflow = await runFrameScript(frame, buildReflowScript(), 'mobile reflow');
              if (!reflow || reflow.ok === false || reflow.error) {
                failure = stageFailure('reflow', `${reflow?.error || 'the resized preview did not complete two animation frames'} Reload the preview and retry.`);
              }
            } catch (error) {
              failure = stageFailure('reflow', `${unwrapErrorMessage(error)} The viewport was resized but layout paint could not be confirmed.`);
            }
          }
          if (!failure) {
            try {
              const result = await runFrameScript(frame, buildMobileScript(), 'mobile measurement');
              if (!result || typeof result !== 'object') {
                failure = stageFailure('measurement', 'the preview did not return a mobile layout result. Reload the preview and retry.');
              } else if (result.error) {
                failure = stageFailure('measurement', clipText(result.error, 500));
              } else {
                const rawScrollWidth = Number(result.scrollWidth);
                const rawClientWidth = Number(result.clientWidth);
                if (!Number.isFinite(rawScrollWidth) || !Number.isFinite(rawClientWidth) || rawScrollWidth <= 0 || rawClientWidth <= 0) {
                  failure = stageFailure('measurement', `invalid viewport geometry (scrollWidth=${String(result.scrollWidth)}, clientWidth=${String(result.clientWidth)}). Reload the preview and retry.`);
                } else {
                  const scrollWidth = Math.round(rawScrollWidth);
                  const clientWidth = Math.round(rawClientWidth);
                  const offendingSelectors = Array.isArray(result.offendingSelectors)
                    ? result.offendingSelectors.filter((s) => typeof s === 'string' && s.length > 0).slice(0, MAX_MOBILE_OFFENDERS)
                    : [];
                  measured = { scrollWidth, clientWidth, offendingSelectors };
                }
              }
            } catch (error) {
              failure = stageFailure('measurement', `${unwrapErrorMessage(error)} The resized preview could not be measured.`);
            }
          }
        } finally {
          if (resizeAttempted) {
            try {
              const restore = await withTimeout(top.executeJavaScript(buildRestorePreviewScript(recoveryKey), true), FRAME_SCRIPT_TIMEOUT_MS, 'mobile restore');
              const restoreFailed = !restore || restore.found !== true || restore.restored === false || Boolean(restore.error);
              if (restoreFailed && resizeMayHaveChanged) {
                const detail = restore?.error || 'the original iframe style snapshot could not be restored';
                failure = failure ? `${failure} ${stageFailure('restore', `${detail} The pane may still be resized; reload it to recover.`)}` : stageFailure('restore', `${detail} The pane may still be resized; reload it to recover.`);
              }
            } catch (error) {
              if (resizeMayHaveChanged) {
                failure = failure ? `${failure} ${stageFailure('restore', `${unwrapErrorMessage(error)} The pane may still be resized; reload it to recover.`)}` : stageFailure('restore', `${unwrapErrorMessage(error)} The pane may still be resized; reload it to recover.`);
              }
            }
          }
        }
        if (failure) return { ok: false, error: clipText(failure, 900) };
        const overflow = measured.scrollWidth > measured.clientWidth + 1 || measured.offendingSelectors.length > 0;
        return { ok: !overflow, mobileOverflow: measured };
      }

      const selector = sanitizeInspectSelector(request.selector ?? 'body');
      if (!selector) {
        return { ok: false, error: `Provide a CSS selector of 1-${MAX_SELECTOR_LENGTH} characters without control characters.` };
      }

      if (action === 'get_dom') {
        const result = await runFrameScript(frame, buildDomScript(selector), 'get_dom');
        if (!result || typeof result !== 'object') return { ok: false, error: 'The preview did not return a DOM result.' };
        if (result.error) return { ok: false, error: clipText(result.error, 500) };
        if (!result.found) return { ok: false, error: `No element matches "${selector}" in the preview.` };
        return { ok: true, found: true, count: 1, tag: result.tag || '', html: clipText(result.html, MAX_DOM_HTML_CHARS) };
      }
      if (action === 'click') {
        const result = await runFrameScript(frame, buildClickScript(selector), 'click');
        if (!result || typeof result !== 'object') return { ok: false, error: 'The preview did not return a click result.' };
        if (result.error) return { ok: false, error: clipText(result.error, 500) };
        if (!result.found) return { ok: false, error: `No element matches "${selector}" in the preview.` };
        if (result.dispatched !== true) return { ok: false, error: `Click dispatch on "${selector}" was not confirmed. No application-state change is claimed.` };
        return {
          ok: true,
          found: true,
          clicked: true,
          dispatched: true,
          defaultPrevented: result.defaultPrevented === true,
          paintWaited: result.paintWaited === true,
          ...(typeof result.beforeUrl === 'string' ? { beforeUrl: clipText(result.beforeUrl, MAX_URL_CHARS) } : {}),
          ...(typeof result.afterUrl === 'string' ? { afterUrl: clipText(result.afterUrl, MAX_URL_CHARS) } : {}),
          tag: result.tag || ''
        };
      }
      if (action === 'type') {
        if (typeof request.text !== 'string' || request.text.length > MAX_TYPE_TEXT_LENGTH) {
          return { ok: false, error: `type needs text of 0-${MAX_TYPE_TEXT_LENGTH} characters.` };
        }
        const result = await runFrameScript(frame, buildTypeScript(selector, request.text), 'type');
        if (!result || typeof result !== 'object') return { ok: false, error: 'The preview did not return a type result.' };
        if (result.error) return { ok: false, error: clipText(result.error, 500) };
        if (!result.found) return { ok: false, error: `No element matches "${selector}" in the preview.` };
        return { ok: true, typed: Boolean(result.typed), tag: result.tag || '' };
      }

      return { ok: false, error: `Unknown preview inspect action "${clipText(action, 60)}".` };
    } catch (error) {
      return { ok: false, error: clipText(unwrapErrorMessage(error), 500) };
    }
  });

  return { buffersFor, attachListeners, resetWorkspaceBuffers };
}

module.exports = {
  MAX_SELECTOR_LENGTH,
  MAX_TYPE_TEXT_LENGTH,
  MAX_DOM_HTML_CHARS,
  MAX_CONSOLE_ENTRIES,
  MAX_NETWORK_ENTRIES,
  MOBILE_VIEWPORT_WIDTH,
  MOBILE_VIEWPORT_HEIGHT,
  sanitizeInspectSelector,
  buildDomScript,
  buildClickScript,
  buildTypeScript,
  buildMobileScript,
  buildResizePreviewScript,
  buildRestorePreviewScript,
  buildReflowScript,
  buildPreviewRectsScript,
  createInspectBuffers,
  isLoopbackPreviewUrl,
  originOfUrl,
  isProjectPreviewOriginUrl,
  matchPreviewFrameUrl,
  clampRect,
  normalizeConsoleLevel,
  registerPreviewInspect
};