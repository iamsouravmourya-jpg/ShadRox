import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getIndexCacheLastError,
  getIndexCachePersistenceStatus,
  loadWorkspaceIndexCache,
  resetIndexCachePersistenceStatus,
  saveWorkspaceIndexCache,
  subscribeIndexCachePersistence,
  type IndexPersistenceStatus
} from './indexPersistence';

function createFakeIndexIdb(options?: {
  failOpen?: Error;
  failWrite?: Error;
  abortWrite?: boolean;
}): {
  idb: IDBFactory;
  backing: Map<string, { cacheKey: string; envelope: string; updatedAt: number }>;
  setWriteFailure: (error: Error | null, abort?: boolean) => void;
} {
  const backing = new Map<string, { cacheKey: string; envelope: string; updatedAt: number }>();
  let failWrite = options?.failWrite ?? null;
  let abortWrite = options?.abortWrite ?? false;

  const makeRequest = <T,>(run: () => T) => {
    const req: {
      result?: T;
      error?: Error;
      onsuccess: ((ev: Event) => void) | null;
      onerror: ((ev: Event) => void) | null;
    } = {
      onsuccess: null,
      onerror: null
    };
    queueMicrotask(() => {
      try {
        req.result = run();
        req.onsuccess?.({} as Event);
      } catch (err) {
        req.error = err instanceof Error ? err : new Error(String(err));
        req.onerror?.({} as Event);
      }
    });
    return req as unknown as IDBRequest<T>;
  };

  const makeStore = (onWriteDone: (error?: Error) => void) => ({
    createIndex() {
      return {} as IDBIndex;
    },
    get(key: IDBValidKey) {
      return makeRequest(() => backing.get(String(key)));
    },
    getAll() {
      return makeRequest(() => [...backing.values()]);
    },
    put(value: { cacheKey: string; envelope: string; updatedAt: number }) {
      if (failWrite || abortWrite) {
        const req = makeRequest(() => {
          throw failWrite ?? new Error('Transaction aborted');
        });
        onWriteDone(failWrite ?? new Error('Transaction aborted'));
        return req;
      }
      const req = makeRequest(() => {
        backing.set(value.cacheKey, structuredClone(value));
        return value.cacheKey as IDBValidKey;
      });
      onWriteDone();
      return req;
    },
    delete(key: IDBValidKey) {
      return makeRequest(() => {
        backing.delete(String(key));
        return undefined;
      });
    }
  });

  const db = {
    close() {},
    objectStoreNames: {
      contains: () => true
    },
    createObjectStore() {
      return makeStore(() => {});
    },
    transaction() {
      const tx: {
        error?: Error;
        oncomplete: ((ev: Event) => void) | null;
        onerror: ((ev: Event) => void) | null;
        onabort: ((ev: Event) => void) | null;
        objectStore: () => ReturnType<typeof makeStore>;
      } = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        objectStore: () =>
          makeStore((writeErr) => {
            queueMicrotask(() => {
              if (abortWrite) {
                tx.error = writeErr;
                tx.onabort?.({} as Event);
              } else if (writeErr) {
                tx.error = writeErr;
                tx.onerror?.({} as Event);
              } else {
                tx.oncomplete?.({} as Event);
              }
            });
          })
      };
      return tx as unknown as IDBTransaction;
    }
  };

  const idb = {
    open() {
      const req: {
        result?: IDBDatabase;
        error?: Error;
        onupgradeneeded: ((ev: IDBVersionChangeEvent) => void) | null;
        onsuccess: ((ev: Event) => void) | null;
        onerror: ((ev: Event) => void) | null;
      } = {
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null
      };
      queueMicrotask(() => {
        if (options?.failOpen) {
          req.error = options.failOpen;
          req.onerror?.({} as Event);
          return;
        }
        req.result = db as unknown as IDBDatabase;
        req.onupgradeneeded?.({} as IDBVersionChangeEvent);
        req.onsuccess?.({} as Event);
      });
      return req as unknown as IDBOpenDBRequest;
    }
  };

  return {
    idb: idb as unknown as IDBFactory,
    backing,
    setWriteFailure(error: Error | null, abort = false) {
      failWrite = error;
      abortWrite = abort;
    }
  };
}

test('indexPersistence round-trips payloads via IndexedDB and surfaces write failures', async () => {
  resetIndexCachePersistenceStatus();
  const fake = createFakeIndexIdb();
  const seen: IndexPersistenceStatus[] = [];
  const unsub = subscribeIndexCachePersistence((status) => seen.push(status));

  try {
    await saveWorkspaceIndexCache('ws-1', 'semantic-index', '{"v":1}', undefined, {
      indexedDb: fake.idb
    });
    assert.equal(getIndexCachePersistenceStatus().degraded, false);
    assert.equal(getIndexCachePersistenceStatus().backend, 'indexeddb');
    assert.equal(getIndexCacheLastError(), null);

    const restored = await loadWorkspaceIndexCache('ws-1', 'semantic-index', undefined, {
      indexedDb: fake.idb
    });
    assert.equal(restored, '{"v":1}');

    const quotaError = Object.assign(new Error('Storage quota exhausted'), { name: 'QuotaExceededError' });
    fake.setWriteFailure(quotaError, false);
    await saveWorkspaceIndexCache('ws-1', 'ory-tags', '{"tags":[]}', undefined, {
      indexedDb: fake.idb
    });

    const degraded = getIndexCachePersistenceStatus();
    assert.equal(degraded.degraded, true);
    assert.equal(degraded.backend, 'indexeddb');
    assert.equal(degraded.operation, 'write');
    assert.match(degraded.lastError ?? '', /QuotaExceededError: Storage quota exhausted/);
    assert.equal(getIndexCacheLastError(), degraded.lastError);
    assert.equal(seen.some((s) => s.degraded), true);

    // Subsequent healthy write clears degraded state
    fake.setWriteFailure(null, false);
    await saveWorkspaceIndexCache('ws-1', 'ory-tags', '{"tags":[1]}', undefined, {
      indexedDb: fake.idb
    });
    assert.equal(getIndexCachePersistenceStatus().degraded, false);
    assert.equal(getIndexCacheLastError(), null);
  } finally {
    unsub();
    resetIndexCachePersistenceStatus();
  }
});

test('indexPersistence surfaces IndexedDB open failures instead of dropping writes silently', async () => {
  resetIndexCachePersistenceStatus();
  const fake = createFakeIndexIdb({ failOpen: new Error('IDB blocked by browser policy') });

  try {
    await saveWorkspaceIndexCache('ws-open-fail', 'semantic-index', '{"v":1}', undefined, {
      indexedDb: fake.idb
    });
    const status = getIndexCachePersistenceStatus();
    assert.equal(status.degraded, true);
    assert.equal(status.operation, 'open');
    assert.match(status.lastError ?? '', /IDB blocked by browser policy/);
  } finally {
    resetIndexCachePersistenceStatus();
  }
});
