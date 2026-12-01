import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkspaceStateStore } from './workspaceStateStore';
import type { PromptCheckpointSnapshot } from './chatCheckpoints';
import type { SubagentActivityRecord } from './types';

function createFakeIdb(options?: {
  failOpen?: Error;
  failWrite?: Error;
  abortWrite?: boolean;
}): {
  idb: IDBFactory;
  backing: Map<string, unknown>;
  setWriteFailure: (error: Error | null, abort?: boolean) => void;
} {
  const backing = new Map<string, unknown>();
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
    put(value: { workspaceKey: string }) {
      if (failWrite || abortWrite) {
        const req = makeRequest(() => {
          throw failWrite ?? new Error('Transaction aborted');
        });
        onWriteDone(failWrite ?? new Error('Transaction aborted'));
        return req;
      }
      const req = makeRequest(() => {
        backing.set(value.workspaceKey, structuredClone(value));
        return value.workspaceKey as IDBValidKey;
      });
      onWriteDone();
      return req;
    },
    delete(key: IDBValidKey) {
      const req = makeRequest(() => {
        backing.delete(String(key));
        return undefined;
      });
      onWriteDone();
      return req;
    }
  });

  const db = {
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

test('workspaceStateStore persists checkpoints and subagents across fresh instances without clobbering concurrent writes', async () => {
  const fake = createFakeIdb();
  const storeA = createWorkspaceStateStore({ indexedDb: fake.idb });

  const checkpoints: PromptCheckpointSnapshot[] = [
    {
      userMessageId: 'u1',
      promptText: 'add auth',
      workspaceKey: 'folder-a',
      createdAt: 100,
      priorFiles: { 'src/App.tsx': 'old app', nul: 'ignored-reserved' },
      createdPaths: ['src/auth.ts', 'CON']
    }
  ];
  const subagents: Record<string, SubagentActivityRecord[]> = {
    m1: [
      { id: 'sa1', index: 1, title: 'Frontend', label: 'Scan UI', status: 'done', stepsCount: 2, summary: 'Ready' },
      { id: 'sa2', index: 2, title: 'Backend', label: 'Scan API', status: 'running', stepsCount: 1 }
    ]
  };

  await Promise.all([
    storeA.saveCheckpoints('folder-a', checkpoints),
    storeA.saveSubagents('folder-a', subagents)
  ]);

  // Simulate app restart with a fresh store instance over the same IndexedDB backing
  const storeB = createWorkspaceStateStore({ indexedDb: fake.idb });
  const loaded = await storeB.load('folder-a');
  assert.equal(loaded.promptCheckpoints.length, 1);
  assert.deepEqual(loaded.promptCheckpoints[0].priorFiles, { 'src/App.tsx': 'old app' });
  assert.deepEqual(loaded.promptCheckpoints[0].createdPaths, ['src/auth.ts']);
  assert.equal(loaded.subagentsByMessage.m1.length, 2);
  assert.equal(loaded.subagentsByMessage.m1[0].status, 'done');
  assert.equal(loaded.subagentsByMessage.m1[1].status, 'error');
  assert.match(loaded.subagentsByMessage.m1[1].summary ?? '', /Interrupted/);
  assert.equal(storeA.getPersistenceStatus().mode, 'indexeddb');
  assert.equal(storeA.getPersistenceStatus().degraded, false);

  // Clearing checkpoints keeps subagents; clearing subagents drops record cleanly
  await storeB.clearCheckpoints('folder-a');
  const afterCpClear = await storeB.load('folder-a');
  assert.equal(afterCpClear.promptCheckpoints.length, 0);
  assert.equal(afterCpClear.subagentsByMessage.m1.length, 2);

  await storeB.clearSubagents('folder-a');
  const afterAllClear = await storeB.load('folder-a');
  assert.deepEqual(afterAllClear, { promptCheckpoints: [], subagentsByMessage: {} });
  assert.equal(fake.backing.has('folder-a'), false);
});

test('workspaceStateStore falls back safely when IndexedDB is unavailable', async () => {
  const store = createWorkspaceStateStore({ indexedDb: null });
  await store.saveSubagents('folder-mem', {
    m1: [{ id: 's1', label: 'Explore', status: 'done', summary: 'Found' }]
  });
  const loaded = await store.load('folder-mem');
  assert.equal(loaded.subagentsByMessage.m1[0].summary, 'Found');
  assert.equal(store.getPersistenceStatus().mode, 'memory-fallback');
  assert.equal(store.getPersistenceStatus().degraded, false);
  assert.equal(store.getLastError(), null);
  await store.clearAll('folder-mem');
  assert.deepEqual(await store.load('folder-mem'), { promptCheckpoints: [], subagentsByMessage: {} });
});

test('workspaceStateStore surfaces write failures instead of silent fallback and recovers when writes succeed again', async () => {
  const quotaErr = Object.assign(new Error('Quota exceeded'), { name: 'QuotaExceededError' });
  const fake = createFakeIdb({ failWrite: quotaErr });
  const events: Array<{ mode: string; degraded: boolean; lastError: string | null }> = [];

  const store = createWorkspaceStateStore({
    indexedDb: fake.idb,
    onDegraded: (status) => events.push({ mode: status.mode, degraded: status.degraded, lastError: status.lastError })
  });

  await store.saveSubagents('folder-quota', {
    m1: [{ id: 's1', label: 'Explore', status: 'done', summary: 'Kept in RAM' }]
  });

  const statusAfterFail = store.getPersistenceStatus();
  assert.equal(statusAfterFail.mode, 'memory-fallback');
  assert.equal(statusAfterFail.degraded, true);
  assert.equal(statusAfterFail.operation, 'write');
  assert.match(statusAfterFail.lastError ?? '', /QuotaExceededError: Quota exceeded/);
  assert.equal(store.getLastError(), statusAfterFail.lastError);
  assert.equal(events.length, 1);

  // In-session fallback still preserves state cleanly
  const loaded = await store.load('folder-quota');
  assert.equal(loaded.subagentsByMessage.m1[0].summary, 'Kept in RAM');

  // When quota clears and IndexedDB write succeeds again, status recovers
  fake.setWriteFailure(null, false);
  await store.saveSubagents('folder-quota', {
    m1: [{ id: 's1', label: 'Explore', status: 'done', summary: 'Persisted' }]
  });
  assert.equal(store.getPersistenceStatus().mode, 'indexeddb');
  assert.equal(store.getPersistenceStatus().degraded, false);
  assert.equal(store.getLastError(), null);
  assert.equal(fake.backing.has('folder-quota'), true);
});

test('workspaceStateStore surfaces IndexedDB open failures cleanly', async () => {
  const fake = createFakeIdb({ failOpen: new Error('Blocked DB open') });
  const listenerSnapshots: boolean[] = [];
  const store = createWorkspaceStateStore({ indexedDb: fake.idb });
  const unsub = store.onPersistenceStatusChange((s) => listenerSnapshots.push(s.degraded));

  await store.saveSubagents('folder-open-fail', {
    m1: [{ id: 's1', label: 'Run', status: 'done', summary: 'RAM only' }]
  });
  unsub();

  const status = store.getPersistenceStatus();
  assert.equal(status.mode, 'memory-fallback');
  assert.equal(status.degraded, true);
  assert.equal(status.operation, 'open');
  assert.match(status.lastError ?? '', /Blocked DB open/);
  assert.deepEqual(listenerSnapshots, [true]);
});
