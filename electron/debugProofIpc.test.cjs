const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const debugProofIpc = require('./ipc/debugProofIpc.cjs');

const proofChannels = [
  { channel: 'proof:append-receipt', method: 'appendReceipt' },
  { channel: 'proof:append-milestone', method: 'appendMilestone' },
  { channel: 'proof:receipts', method: 'receipts' },
  { channel: 'proof:records', method: 'records' },
  { channel: 'proof:verify', method: 'verify' }
];

test('debugProofIpc exports only proof ledger helpers and removes registerDebugHandlers', () => {
  assert.equal(typeof debugProofIpc.createCommandProofRecorder, 'function');
  assert.equal(typeof debugProofIpc.registerProofHandlers, 'function');
  assert.equal('registerDebugHandlers' in debugProofIpc, false);
});

test('no debug:* IPC channels remain in debugProofIpc, main.cjs, or preload.cjs', () => {
  const files = [
    path.join(__dirname, 'ipc', 'debugProofIpc.cjs'),
    path.join(__dirname, 'main.cjs'),
    path.join(__dirname, 'preload.cjs')
  ];
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    assert.equal(
      /['"`]debug:/.test(source),
      false,
      `${path.basename(file)} must not define or invoke debug:* IPC channels`
    );
  }
});

test('registerProofHandlers preserves 1:1 parity with preload.cjs and checks renderer trust', async () => {
  const preloadSource = fs.readFileSync(path.join(__dirname, 'preload.cjs'), 'utf8');
  const handlers = new Map();
  let trustChecks = 0;

  debugProofIpc.registerProofHandlers({
    ipcMain: {
      handle: (channel, fn) => handlers.set(channel, fn)
    },
    assertTrustedRenderer: () => {
      trustChecks += 1;
    },
    proofService: {
      appendReceipt: async () => ({
        record: { seq: 1, ts: 1, hash: 'h', keyId: 'k' },
        receiptHash: 'rh'
      }),
      appendMilestone: async () => ({ seq: 2, ts: 2, hash: 'h2', keyId: 'k' }),
      readReceipts: (scope) => [{ scope }],
      readRecords: (target) => [{ target }],
      verify: (target) => ({ ok: true, target })
    },
    workspaceAccess: {
      getWorkspace: () => null
    },
    getActiveWorkspaceId: () => null,
    PROOF_APP_SCOPE: '__app__'
  });

  for (const { channel, method } of proofChannels) {
    assert.equal(handlers.has(channel), true, `registerProofHandlers must register ${channel}`);
    assert.equal(
      preloadSource.includes(`ipcRenderer.invoke('${channel}'`),
      true,
      `preload.cjs must invoke ${channel}`
    );
    assert.match(preloadSource, new RegExp(`\\b${method}:\\s*\\(`), `preload.cjs must expose ${method}`);
  }

  const fakeEvent = { sender: {} };
  await handlers.get('proof:append-receipt')(fakeEvent, {}, 'failure');
  await handlers.get('proof:append-milestone')(fakeEvent, {});
  await handlers.get('proof:receipts')(fakeEvent);
  await handlers.get('proof:records')(fakeEvent, 'ws-1');
  await handlers.get('proof:verify')(fakeEvent, 'ws-1');

  assert.equal(trustChecks, proofChannels.length);
});
