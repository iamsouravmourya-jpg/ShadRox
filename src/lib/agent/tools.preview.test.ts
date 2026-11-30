import assert from 'node:assert/strict';
import test from 'node:test';

import { runTool } from './tools';

function withBridge(stub: Record<string, unknown>, body: () => Promise<void>) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { value: { shadroxDesktop: stub }, configurable: true, writable: true });
  return body().finally(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else delete (globalThis as { window?: unknown }).window;
  });
}

const reloadCall = { name: 'preview_control', args: { action: 'reload' } };

test('preview_control reload uses the main-process reloadPreview and leaves the server running', async () => {
  let reloadedId = '';
  let started = 0;
  let stopped = 0;
  await withBridge(
    {
      reloadPreview: async (id: string) => {
        reloadedId = id;
        return { ok: true, reloaded: true };
      },
      startPreview: async () => {
        started += 1;
        return { status: 'ready', url: 'http://localhost:5173/' };
      },
      stopPreview: async () => {
        stopped += 1;
        return true;
      }
    },
    async () => {
      const outcome = await runTool('ws', reloadCall);
      assert.equal(outcome.ok, true);
      assert.match(String(outcome.content), /reloaded/i);
      assert.match(String(outcome.content), /server was left running/i);
      assert.equal(reloadedId, 'ws', 'the reload targets the opened workspace');
      assert.equal(started, 0, 'reload must not restart the dev server');
      assert.equal(stopped, 0, 'reload must not stop the dev server');
    }
  );
});

test('preview_control reload surfaces a failed reload honestly', async () => {
  await withBridge(
    {
      reloadPreview: async () => ({ ok: false, error: 'No ShadRox window is open to reload the preview in.' })
    },
    async () => {
      const outcome = await runTool('ws', reloadCall);
      assert.equal(outcome.ok, false);
      assert.match(String(outcome.error), /No ShadRox window/);
    }
  );
});

test('preview_control reload falls back cleanly when no reloadPreview channel exists', async () => {
  await withBridge(
    {
      // No reloadPreview: the tool must still succeed via the in-page event path
      // (the stub window has no dispatchEvent, so the guard safely no-ops).
      startPreview: async () => ({ status: 'ready', url: 'http://localhost:5173/' })
    },
    async () => {
      const outcome = await runTool('ws', reloadCall);
      assert.equal(outcome.ok, true);
      assert.match(String(outcome.content), /reloaded/i);
    }
  );
});

test('preview_control still rejects an unknown action', async () => {
  await withBridge({}, async () => {
    const outcome = await runTool('ws', { name: 'preview_control', args: { action: 'frobnicate' } });
    assert.equal(outcome.ok, false);
    assert.equal(outcome.refused, true);
    assert.match(String(outcome.error), /start.*stop.*restart.*reload.*status/i);
  });
});