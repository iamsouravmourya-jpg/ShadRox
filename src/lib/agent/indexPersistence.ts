import { getDesktopBridge } from '../desktop';
import { warnBridgeError } from '../diagnostics';
import { canUseIndexedDb } from '../persistence';

/**
 * Shared local large-index persistence layer for `semanticIndex.ts` and
 * `agent/repoMap.ts`. Handles snapshots exceeding the 1.5 MB `localStorage`
 * threshold via:
 *   1) Electron userData disk cache (`workspace:read-cache` / `write-cache`)
 *   2) Browser IndexedDB (`shadrox-index-cache`, bounded LRU of 20 entries)
 *   3) `localStorage` fast fallback when payload <= 1.5 MB
 *
 * Includes FNV-1a envelope checksum validation so corrupt/stale cache payloads
 * never poison startup state, and tracks/surfaces persistence write failures
 * instead of silently dropping durable saves.
 */

export type WorkspaceCacheKey = 'semantic-index' | 'ory-tags';

export const MAX_LOCAL_STORAGE_CACHE_CHARS = 1_500_000;
export const MAX_DISK_CACHE_CHARS = 16_000_000;

const IDB_NAME = 'shadrox-index-cache';
const IDB_VERSION = 1;
const IDB_STORE = 'indexCache';
const IDB_MAX_ENTRIES = 20;

export interface IndexPersistenceStatus {
  degraded: boolean;
  lastError: string | null;
  lastFailedAt: number | null;
  backend: 'disk' | 'indexeddb' | 'local-storage' | 'none';
  operation: 'open' | 'read' | 'write' | null;
}

export interface IndexCacheOptions {
  indexedDb?: IDBFactory | null;
}

const listeners = new Set<(status: IndexPersistenceStatus) => void>();
let persistenceStatus: IndexPersistenceStatus = {
  degraded: false,
  lastError: null,
  lastFailedAt: null,
  backend: 'none',
  operation: null
};

function formatPersistenceError(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) {
    return error.name && error.name !== 'Error' && !error.message.startsWith(error.name)
      ? `${error.name}: ${error.message}`
      : error.message;
  }
  if (error && typeof error === 'object') {
    const maybeErr = error as { name?: unknown; message?: unknown };
    if (typeof maybeErr.message === 'string' && maybeErr.message.trim()) {
      return typeof maybeErr.name === 'string' && maybeErr.name && maybeErr.name !== 'Error'
        ? `${maybeErr.name}: ${maybeErr.message}`
        : maybeErr.message;
    }
    if (typeof maybeErr.name === 'string' && maybeErr.name) return maybeErr.name;
  }
  const text = typeof error === 'string' ? error.trim() : '';
  return text || fallback;
}

function updatePersistenceStatus(next: IndexPersistenceStatus): void {
  const changed =
    persistenceStatus.degraded !== next.degraded ||
    persistenceStatus.lastError !== next.lastError ||
    persistenceStatus.backend !== next.backend ||
    persistenceStatus.operation !== next.operation;
  persistenceStatus = next;
  if (!changed) return;
  for (const listener of listeners) {
    try {
      listener({ ...next });
    } catch {
      /* listener isolation */
    }
  }
}

function markIndexDegraded(
  backend: IndexPersistenceStatus['backend'],
  operation: 'open' | 'read' | 'write',
  error: unknown
): void {
  const message = formatPersistenceError(error, `Index cache ${backend} ${operation} failed.`);
  warnBridgeError(`index-cache-${backend}-${operation}`, message);
  updatePersistenceStatus({
    degraded: true,
    lastError: message,
    lastFailedAt: Date.now(),
    backend,
    operation
  });
}

function markIndexHealthy(backend: IndexPersistenceStatus['backend']): void {
  updatePersistenceStatus({
    degraded: false,
    lastError: null,
    lastFailedAt: null,
    backend,
    operation: null
  });
}

export function getIndexCachePersistenceStatus(): IndexPersistenceStatus {
  return { ...persistenceStatus };
}

export function getIndexCacheLastError(): string | null {
  return persistenceStatus.lastError;
}

export function subscribeIndexCachePersistence(
  listener: (status: IndexPersistenceStatus) => void
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resetIndexCachePersistenceStatus(): void {
  persistenceStatus = {
    degraded: false,
    lastError: null,
    lastFailedAt: null,
    backend: 'none',
    operation: null
  };
}

interface CacheEnvelope {
  v: 1;
  checksum: string;
  payload: string;
}

interface StoredIdbRecord {
  cacheKey: string;
  envelope: string;
  updatedAt: number;
}

/** Deterministic 32-bit FNV-1a hex checksum for content and cache validation. */
export function fnv1aHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function wrapEnvelope(payload: string): string {
  const envelope: CacheEnvelope = {
    v: 1,
    checksum: fnv1aHash(payload),
    payload
  };
  return JSON.stringify(envelope);
}

function unwrapEnvelope(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw) as Partial<CacheEnvelope>;
    if (!parsed || parsed.v !== 1 || typeof parsed.payload !== 'string' || typeof parsed.checksum !== 'string') {
      return null;
    }
    if (fnv1aHash(parsed.payload) !== parsed.checksum) return null;
    return parsed.payload;
  } catch {
    return null;
  }
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };
    tx.oncomplete = () => finish(resolve);
    tx.onerror = () =>
      finish(() => reject(tx.error ?? new Error('IndexedDB transaction failed.')));
    tx.onabort = () =>
      finish(() => reject(tx.error ?? new Error('IndexedDB transaction aborted.')));
  });
}

function requestResult<T>(request: IDBRequest): Promise<T | null> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve((request.result as T) ?? null);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}

function resolveIdbFactory(options?: IndexCacheOptions): IDBFactory | null {
  if (options && 'indexedDb' in options) {
    return options.indexedDb ?? null;
  }
  if (!canUseIndexedDb()) return null;
  return indexedDB;
}

function openIndexCacheDb(options?: IndexCacheOptions): Promise<IDBDatabase | null> {
  const factory = resolveIdbFactory(options);
  if (!factory) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = factory.open(IDB_NAME, IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          const store = db.createObjectStore(IDB_STORE, { keyPath: 'cacheKey' });
          store.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        markIndexDegraded('indexeddb', 'open', request.error ?? new Error('IndexedDB open failed.'));
        resolve(null);
      };
    } catch (error) {
      markIndexDegraded('indexeddb', 'open', error);
      resolve(null);
    }
  });
}

async function pruneOldIdbEntries(store: IDBObjectStore): Promise<void> {
  try {
    const all = await requestResult<StoredIdbRecord[]>(store.getAll());
    if (!all || all.length <= IDB_MAX_ENTRIES) return;
    const oldest = all.slice().sort((a, b) => a.updatedAt - b.updatedAt).slice(0, all.length - IDB_MAX_ENTRIES);
    for (const record of oldest) {
      store.delete(record.cacheKey);
    }
  } catch {
    /* best-effort LRU pruning inside active write transaction */
  }
}

async function writeIdbEnvelope(
  cacheKey: string,
  envelope: string,
  options?: IndexCacheOptions
): Promise<'ok' | 'unavailable' | 'failed'> {
  const db = await openIndexCacheDb(options);
  if (!db) return resolveIdbFactory(options) ? 'failed' : 'unavailable';
  try {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const donePromise = transactionDone(tx);
    const store = tx.objectStore(IDB_STORE);
    store.put({ cacheKey, envelope, updatedAt: Date.now() } satisfies StoredIdbRecord);
    await pruneOldIdbEntries(store);
    await donePromise;
    markIndexHealthy('indexeddb');
    return 'ok';
  } catch (error) {
    markIndexDegraded('indexeddb', 'write', error);
    return 'failed';
  } finally {
    db.close?.();
  }
}

async function readIdbEnvelope(
  cacheKey: string,
  options?: IndexCacheOptions
): Promise<string | null> {
  const db = await openIndexCacheDb(options);
  if (!db) return null;
  try {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const store = tx.objectStore(IDB_STORE);
    const record = await requestResult<StoredIdbRecord>(store.get(cacheKey));
    return typeof record?.envelope === 'string' ? record.envelope : null;
  } catch (error) {
    markIndexDegraded('indexeddb', 'read', error);
    return null;
  } finally {
    db.close?.();
  }
}

/**
 * Persist a workspace index payload beyond `localStorage` limits.
 * Small payloads write synchronously-fast to `localStorage` as well; large
 * payloads (>1.5 MB) remove stale `localStorage` entries and store safely in
 * Electron userData cache and/or IndexedDB.
 */
export async function saveWorkspaceIndexCache(
  workspaceId: string,
  key: WorkspaceCacheKey,
  payload: string,
  localStorageKey?: string,
  options?: IndexCacheOptions
): Promise<void> {
  if (!workspaceId || payload.length > MAX_DISK_CACHE_CHARS) return;

  let localStorageError: unknown = null;
  let localStorageSaved = false;
  if (localStorageKey && typeof localStorage !== 'undefined') {
    try {
      if (payload.length <= MAX_LOCAL_STORAGE_CACHE_CHARS) {
        localStorage.setItem(localStorageKey, payload);
        localStorageSaved = true;
      } else {
        localStorage.removeItem(localStorageKey);
      }
    } catch (error) {
      localStorageError = error;
    }
  }

  const envelope = wrapEnvelope(payload);
  if (envelope.length > MAX_DISK_CACHE_CHARS) return;

  let diskSaved = false;
  let diskError: unknown = null;
  const desktop = getDesktopBridge();
  if (desktop?.writeWorkspaceCache) {
    try {
      await desktop.writeWorkspaceCache(workspaceId, key, envelope);
      diskSaved = true;
    } catch (error) {
      diskError = error;
      warnBridgeError('index-cache-disk-write', error);
    }
  }

  const idbOutcome = await writeIdbEnvelope(`${key}:${workspaceId}`, envelope, options);
  if (idbOutcome === 'ok') return;

  if (idbOutcome === 'failed') {
    // `writeIdbEnvelope` already surfaced the IndexedDB failure; preserve status.
    return;
  }

  if (diskSaved) {
    markIndexHealthy('disk');
    return;
  }

  if (diskError) {
    markIndexDegraded('disk', 'write', diskError);
    return;
  }

  if (localStorageSaved) {
    markIndexHealthy('local-storage');
    return;
  }

  if (localStorageError) {
    markIndexDegraded('local-storage', 'write', localStorageError);
  }
}

/**
 * Load a persisted workspace index payload from Electron disk cache, IndexedDB,
 * or `localStorage`, verifying envelope FNV-1a integrity when wrapped.
 */
export async function loadWorkspaceIndexCache(
  workspaceId: string,
  key: WorkspaceCacheKey,
  localStorageKey?: string,
  options?: IndexCacheOptions
): Promise<string | null> {
  if (!workspaceId) return null;

  const desktop = getDesktopBridge();
  if (desktop?.readWorkspaceCache) {
    try {
      const diskRaw = await desktop.readWorkspaceCache(workspaceId, key);
      if (typeof diskRaw === 'string' && diskRaw.length > 0) {
        const unwrapped = unwrapEnvelope(diskRaw);
        if (unwrapped !== null) return unwrapped;
      }
    } catch (error) {
      warnBridgeError('index-cache-disk-read', error);
    }
  }

  const idbRaw = await readIdbEnvelope(`${key}:${workspaceId}`, options);
  if (idbRaw) {
    const unwrapped = unwrapEnvelope(idbRaw);
    if (unwrapped !== null) return unwrapped;
  }

  if (localStorageKey && typeof localStorage !== 'undefined') {
    try {
      const localRaw = localStorage.getItem(localStorageKey);
      if (typeof localRaw === 'string' && localRaw.length > 0) return localRaw;
    } catch (error) {
      warnBridgeError('index-cache-local-read', error);
    }
  }

  return null;
}
