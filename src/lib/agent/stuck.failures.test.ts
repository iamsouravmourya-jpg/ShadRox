import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createFailureRepeatTracker,
  createPerFileFailureTracker,
  failureNudge,
  failureBlockMessage,
  perFileFailureBlockMessage,
  perFileFailureNudge
} from './stuck';

const fail = (key: string, error: string) => ({ key, ok: false, error });

test('the first failure is silent; the second identical one nudges', () => {
  const tracker = createFailureRepeatTracker();
  assert.equal(tracker.note(fail('k', 'ENOENT')), null);
  assert.equal(tracker.note(fail('k', 'ENOENT')), 'nudge');
  assert.equal(tracker.isBlocked('k'), false);
});

test('the third identical failure blocks the call for the turn', () => {
  const tracker = createFailureRepeatTracker();
  tracker.note(fail('k', 'boom'));
  tracker.note(fail('k', 'boom'));
  assert.equal(tracker.note(fail('k', 'boom')), 'block');
  assert.equal(tracker.isBlocked('k'), true);
  assert.equal(tracker.note(fail('k', 'boom')), null, 'already blocked; no repeat verdict');
});

test('a different error on the same call is new information and resets the run', () => {
  const tracker = createFailureRepeatTracker();
  tracker.note(fail('k', 'error one'));
  tracker.note(fail('k', 'error two'));
  assert.equal(tracker.note(fail('k', 'error two')), 'nudge', 'the run restarted at error two');
  assert.equal(tracker.isBlocked('k'), false);
});

test('whitespace differences do not make a new error', () => {
  const tracker = createFailureRepeatTracker();
  tracker.note(fail('k', 'ENOENT:  no such\n file'));
  assert.equal(tracker.note(fail('k', 'ENOENT: no such file')), 'nudge');
});

test('a success or a guard refusal never counts', () => {
  const tracker = createFailureRepeatTracker();
  assert.equal(tracker.note({ key: 'k', ok: true }), null);
  assert.equal(tracker.note({ key: 'k', ok: false, refused: true, error: 'guard said no' }), null);
  assert.equal(tracker.note(fail('k', 'real failure')), null, 'the refusal did not start a run');
});

test('different calls track independently', () => {
  const tracker = createFailureRepeatTracker();
  tracker.note(fail('a', 'x'));
  tracker.note(fail('b', 'x'));
  assert.equal(tracker.note(fail('a', 'x')), 'nudge');
  assert.equal(tracker.isBlocked('b'), false);
});

test('reset clears runs and blocks after a successful mutation', () => {
  const tracker = createFailureRepeatTracker();
  tracker.note(fail('k', 'x'));
  tracker.note(fail('k', 'x'));
  tracker.note(fail('k', 'x'));
  assert.equal(tracker.isBlocked('k'), true);
  tracker.reset();
  assert.equal(tracker.isBlocked('k'), false, 'a verify blocked before a fix is free after it');
  assert.equal(tracker.note(fail('k', 'x')), null, 'the run starts over');
});

test('the nudge and block messages name the call and the next step', () => {
  assert.match(failureNudge('edit_file · a.ts'), /failed the same way twice/);
  assert.match(failureNudge('edit_file · a.ts'), /change approach/);
  assert.match(failureBlockMessage('edit_file · a.ts'), /blocked/);
  assert.match(failureBlockMessage('edit_file · a.ts'), /three times/);
});

test('per-file 3-strike circuit breaker nudges at 2, blocks at 3, ignores refusals, and resets on success', () => {
  const tracker = createPerFileFailureTracker();

  assert.equal(tracker.note({ path: './src\\App.tsx', ok: false }), null);
  assert.equal(tracker.note({ path: 'src/app.tsx', ok: false, refused: true }), null, 'refusals never count');
  assert.equal(tracker.note({ path: 'src/App.tsx', ok: false }), 'nudge');
  assert.equal(tracker.isBlocked('src/App.tsx'), false);

  // Distinct file stays untouched
  assert.equal(tracker.note({ path: 'src/Other.tsx', ok: false }), null);

  assert.equal(tracker.note({ path: 'src/App.tsx', ok: false }), 'block');
  assert.equal(tracker.isBlocked('./src\\App.tsx'), true);
  assert.equal(tracker.isBlocked('src/Other.tsx'), false);

  // A successful write/edit unblocks and resets that file
  assert.equal(tracker.note({ path: 'src/App.tsx', ok: true }), null);
  assert.equal(tracker.isBlocked('src/App.tsx'), false);
  assert.equal(tracker.note({ path: 'src/App.tsx', ok: false }), null);

  assert.match(perFileFailureNudge('src/App.tsx'), /twice this turn/);
  assert.match(perFileFailureBlockMessage('src/App.tsx'), /3 consecutive failed edit/);
});

test('resetAfterWrite clears file failure streaks while preserving execute streaks (verify/test_changed)', () => {
  const tracker = createFailureRepeatTracker();
  tracker.note({ key: 'edit_file:a.ts', ok: false, error: 'not found', scope: 'file' });
  tracker.note({ key: 'edit_file:a.ts', ok: false, error: 'not found', scope: 'file' });
  tracker.note({ key: 'edit_file:a.ts', ok: false, error: 'not found', scope: 'file' });
  assert.equal(tracker.isBlocked('edit_file:a.ts'), true);

  tracker.note({ key: 'verify', ok: false, error: 'TS2322 boom', scope: 'execute' });
  tracker.note({ key: 'verify', ok: false, error: 'TS2322 boom', scope: 'execute' });
  assert.equal(tracker.isBlocked('verify'), false);

  // An intervening unrelated file write resets file streaks but does not clear execute streaks.
  tracker.resetAfterWrite();
  assert.equal(tracker.isBlocked('edit_file:a.ts'), false, 'file streak cleared on write');
  assert.equal(tracker.note({ key: 'verify', ok: false, error: 'TS2322 boom', scope: 'execute' }), 'block', 'execute streak survived until 3rd identical verify failure');
  assert.equal(tracker.isBlocked('verify'), true);

  // Full reset clears everything (e.g., when a targeted error changes or explicitly reset).
  tracker.reset();
  assert.equal(tracker.isBlocked('verify'), false);
});