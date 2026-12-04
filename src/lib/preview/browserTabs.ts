export interface PreviewTab {
  id: string;
  url: string;
  history: string[];
  index: number;
  /** Bump to force an iframe remount (reload) without losing the URL. */
  reload: number;
}

const KNOWN_ASSET_OR_FILE_EXTENSIONS = new Set([
  'html', 'htm', 'css', 'scss', 'sass', 'less', 'js', 'mjs', 'cjs', 'jsx',
  'ts', 'tsx', 'json', 'md', 'mdx', 'txt', 'svg', 'png', 'jpg', 'jpeg',
  'gif', 'webp', 'ico', 'map', 'xml', 'yml', 'yaml', 'env', 'php', 'py',
  'rb', 'go', 'rs', 'wasm', 'pdf', 'csv'
]);

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0']);

let previewTabSeq = 0;

export function createPreviewTab(url: string, id?: string): PreviewTab {
  previewTabSeq += 1;
  return {
    id: id ?? `tab-${previewTabSeq}`,
    url,
    history: [url],
    index: 0,
    reload: 0
  };
}

export function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

/** A URL slug from the workspace name, e.g. "My App" -> "my-app". */
export function workspaceSlug(name?: string | null): string {
  const base = (name ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'workspace';
}

export function previewPortOf(url: string | null): number | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const port = Number(parsed.port);
    if (port > 0) return port;
    if (parsed.protocol === 'https:') return 443;
    if (parsed.protocol === 'http:') return 80;
    return null;
  } catch {
    return null;
  }
}

/**
 * Normalizes an HTTP(S) origin so loopback aliases (`127.0.0.1`, `localhost`, `[::1]`)
 * on the same scheme and port compare equal.
 */
export function normalizePreviewOrigin(value: string | null): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return parsed.origin;
    }
    const hostname = parsed.hostname.toLowerCase();
    const normalizedHost = LOOPBACK_HOSTS.has(hostname) ? 'localhost' : hostname;
    const defaultPort = parsed.protocol === 'https:' ? '443' : '80';
    const port = parsed.port && parsed.port !== defaultPort ? `:${parsed.port}` : '';
    return `${parsed.protocol}//${normalizedHost}${port}`;
  } catch {
    return null;
  }
}

export function isSameLocalOrigin(a: string | null | undefined, b: string | null | undefined): boolean {
  const normA = normalizePreviewOrigin(a ?? null);
  const normB = normalizePreviewOrigin(b ?? null);
  return Boolean(normA && normB && normA === normB);
}

/**
 * Determines whether a tab URL should render in the isolated external sandbox iframe
 * rather than the project's inspectable local iframe.
 */
export function isExternalTabUrl(
  tabUrl: string | null | undefined,
  projectUrl: string | null,
  fallbackPort: number | null
): boolean {
  if (!tabUrl || !isHttpUrl(tabUrl)) return false;
  const cleanProjectUrl = projectUrl?.trim() ? projectUrl : null;
  const target = cleanProjectUrl ?? (fallbackPort ? `http://localhost:${fallbackPort}/` : null);
  if (!target) return !LOOPBACK_HOSTS.has(hostnameOf(tabUrl));
  return !isSameLocalOrigin(tabUrl, target);
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Detects bare hostnames (`localhost:3000`, `127.0.0.1:5173/app`, `example.com`, `docs.site.dev/v1`)
 * without treating local asset paths (`about.html`, `styles.css`, `/dashboard`) as domains.
 */
function inferBareDomainScheme(trimmed: string): 'http' | 'https' | null {
  if (!trimmed || /^[./?#]/.test(trimmed) || /\s/.test(trimmed)) return null;

  const hostWithPort = trimmed.split(/[/?#]/, 1)[0];
  if (!hostWithPort) return null;

  if (/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(hostWithPort)) {
    return 'http';
  }

  const portMatch = /^([^:]+):(\d{1,5})$/.exec(hostWithPort);
  const hostOnly = portMatch ? portMatch[1] : hostWithPort;
  const hasExplicitPort = Boolean(portMatch);

  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(hostOnly)) return null;

  const labels = hostOnly.toLowerCase().split('.');
  const lastLabel = labels[labels.length - 1];
  if (!hasExplicitPort && labels.length === 2 && KNOWN_ASSET_OR_FILE_EXTENSIONS.has(lastLabel)) {
    return null;
  }
  return 'https';
}

/**
 * Resolves an address-bar entry to a concrete URL:
 * - Full `http://` / `https://` / `shadrox://` URLs pass through unchanged.
 * - Bare domains (`example.com`, `docs.example.com/guide`) resolve to `https://...` instead of
 *   being appended onto `http://127.0.0.1:<port>/example.com`.
 * - Bare loopback hosts (`localhost:3000`, `127.0.0.1:5173/about`) resolve to `http://...`.
 * - Routes (`/dashboard`, `settings`, `about.html`, `?q=1`) resolve against the running local
 *   server when available, or as `shadrox://<slug>/<route>` while idle/starting so user input is
 *   preserved cleanly instead of being discarded.
 */
export function resolveTabUrl(
  input: string,
  projectUrl: string | null,
  fallbackPort: number | null,
  slug: string
): string {
  const trimmed = input.trim();
  const cleanProjectUrl = projectUrl?.trim() ? projectUrl : null;
  const defaultIdle = `shadrox://${slug}/ready`;
  if (!trimmed) {
    return cleanProjectUrl ?? (fallbackPort ? `http://localhost:${fallbackPort}/` : defaultIdle);
  }
  if (isHttpUrl(trimmed) || trimmed.startsWith('shadrox://')) {
    return trimmed;
  }
  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`;
  }

  const domainScheme = inferBareDomainScheme(trimmed);
  if (domainScheme) {
    return `${domainScheme}://${trimmed}`;
  }

  const base = cleanProjectUrl ?? (fallbackPort ? `http://localhost:${fallbackPort}/` : null);
  if (base) {
    try {
      return new URL(trimmed, base).toString();
    } catch {
      return defaultIdle;
    }
  }

  const normalizedRoute =
    trimmed.startsWith('/') || trimmed.startsWith('?') || trimmed.startsWith('#')
      ? trimmed
      : `/${trimmed}`;
  return `shadrox://${slug}${normalizedRoute}`;
}

export function formatTabLabel(url: string): string {
  if (url.startsWith('shadrox://')) {
    try {
      const parsed = new URL(url);
      if (parsed.pathname === '/ready' && !parsed.search && !parsed.hash) {
        return 'Ready';
      }
      return `${parsed.pathname}${parsed.search}${parsed.hash}` || 'Ready';
    } catch {
      return 'Ready';
    }
  }
  try {
    const parsed = new URL(url);
    return parsed.host + (parsed.pathname === '/' ? '' : parsed.pathname);
  } catch {
    return url;
  }
}

/**
 * Synchronizes the `'project'` tab when `defaultTabUrl` transitions (e.g. idle -> ready or port change):
 * - NEVER resurrects `'project'` if the user explicitly closed it.
 * - NEVER overwrites user-navigated external URLs or custom routes unless moving from an idle
 *   `shadrox://` placeholder or migrating across a local port change.
 */
export function syncProjectTabOnDefaultChange(
  previous: PreviewTab[],
  prevDefaultUrl: string,
  nextDefaultUrl: string,
  slug: string
): PreviewTab[] {
  const projectTab = previous.find((tab) => tab.id === 'project');
  if (!projectTab) return previous;

  const idlePrefix = `shadrox://${slug}/`;
  let nextUrl: string | null = null;

  if (projectTab.url === prevDefaultUrl) {
    nextUrl = nextDefaultUrl;
  } else if (projectTab.url.startsWith(idlePrefix)) {
    const idleSuffix = projectTab.url.slice(idlePrefix.length);
    if (idleSuffix === 'ready' || idleSuffix === '') {
      nextUrl = nextDefaultUrl;
    } else if (isHttpUrl(nextDefaultUrl)) {
      try {
        nextUrl = new URL(`/${idleSuffix}`, nextDefaultUrl).toString();
      } catch {
        nextUrl = nextDefaultUrl;
      }
    }
  } else if (isSameLocalOrigin(projectTab.url, prevDefaultUrl) && isHttpUrl(nextDefaultUrl)) {
    // Port changed (e.g. 3000 -> 3001): preserve the user's current route/query/hash on the new origin.
    try {
      const currentParsed = new URL(projectTab.url);
      nextUrl = new URL(`${currentParsed.pathname}${currentParsed.search}${currentParsed.hash}`, nextDefaultUrl).toString();
    } catch {
      nextUrl = nextDefaultUrl;
    }
  }

  if (!nextUrl || nextUrl === projectTab.url) return previous;

  return previous.map((tab) => {
    if (tab.id !== 'project') return tab;
    const isFromIdlePlaceholder = tab.url.startsWith('shadrox://');
    if (isFromIdlePlaceholder) {
      const nextHistory = [...tab.history];
      nextHistory[tab.index] = nextUrl;
      return { ...tab, url: nextUrl, history: nextHistory };
    }
    const nextHistory = [...tab.history.slice(0, tab.index + 1), nextUrl];
    return { ...tab, url: nextUrl, history: nextHistory, index: nextHistory.length - 1 };
  });
}

export function navigateTabInList(tabs: PreviewTab[], tabId: string, resolvedUrl: string): PreviewTab[] {
  return tabs.map((tab) => {
    if (tab.id !== tabId) return tab;
    if (resolvedUrl === tab.url && tab.history[tab.index] === resolvedUrl) return tab;
    const history = [...tab.history.slice(0, tab.index + 1), resolvedUrl];
    return { ...tab, url: resolvedUrl, history, index: history.length - 1 };
  });
}

export function stepTabHistory(tabs: PreviewTab[], tabId: string, delta: -1 | 1): PreviewTab[] {
  return tabs.map((tab) => {
    if (tab.id !== tabId) return tab;
    const nextIndex = tab.index + delta;
    if (nextIndex < 0 || nextIndex >= tab.history.length) return tab;
    return { ...tab, index: nextIndex, url: tab.history[nextIndex] };
  });
}

export function closeTabInList(
  tabs: PreviewTab[],
  activeTabId: string,
  closingTabId: string,
  defaultTabUrl: string
): { tabs: PreviewTab[]; activeTabId: string } {
  if (tabs.length <= 1) {
    const reset = createPreviewTab(defaultTabUrl, 'project');
    return { tabs: [reset], activeTabId: reset.id };
  }
  const index = tabs.findIndex((tab) => tab.id === closingTabId);
  const next = tabs.filter((tab) => tab.id !== closingTabId);
  if (closingTabId !== activeTabId) {
    return { tabs: next, activeTabId };
  }
  const fallback = next[Math.max(0, index - 1)] ?? next[0];
  return { tabs: next, activeTabId: fallback.id };
}

export interface ConsoleEntry {
  type: 'log' | 'error' | 'warn';
  message: string;
  timestamp: string;
}

export interface LocalPreviewLogLike {
  type: string;
  message: string;
  level?: 'log' | 'warn' | 'error';
  timestamp?: number;
}

export function formatConsoleClock(at?: number): string {
  if (typeof at !== 'number' || !Number.isFinite(at)) return '--:--:--';
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '--:--:--';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * Merges Electron/dev-server logs with in-frame postMessage console entries without calling
 * `new Date()` during React render or dropping `console.log`/`console.warn` in local preview mode.
 */
export function mergePreviewConsoleEntries(
  localPreviewAvailable: boolean,
  localLogs: readonly LocalPreviewLogLike[],
  pageLogs: readonly ConsoleEntry[]
): ConsoleEntry[] {
  if (!localPreviewAvailable) {
    return [...pageLogs];
  }

  const mappedLocal: ConsoleEntry[] = localLogs.map((entry) => {
    const msg = typeof entry.message === 'string' ? entry.message : String(entry.message ?? '');
    const type: ConsoleEntry['type'] =
      entry.level === 'error' ||
      entry.type === 'stderr' ||
      entry.type === 'error' ||
      /^\[preview error\]/i.test(msg)
        ? 'error'
        : entry.level === 'warn' ||
            entry.type === 'status' ||
            entry.type === 'install' ||
            /^\[preview warn\]/i.test(msg)
          ? 'warn'
          : 'log';
    return {
      type,
      message: msg,
      timestamp: formatConsoleClock(entry.timestamp)
    };
  });

  if (pageLogs.length === 0) return mappedLocal;

  const seen = new Set(
    mappedLocal.map((entry) => {
      const stripped = entry.message.replace(/^\[preview (?:log|warn|error)\]\s*/i, '');
      return `${entry.type}\u0000${stripped}`;
    })
  );
  const merged = [...mappedLocal];
  for (const entry of pageLogs) {
    const key = `${entry.type}\u0000${entry.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(entry);
  }
  return merged.slice(-200);
}

