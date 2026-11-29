import assert from 'node:assert/strict';
import test from 'node:test';

import type { Milestone, RunState } from '../autonomy/types';
import {
  MAX_VIEW_TRACE_LINES,
  autonomyRunView,
  milestoneRows,
  selectTaskMetrics
} from './runView';

function milestone(overrides: Partial<Milestone> = {}): Milestone {
  return {
    id: 'm1',
    title: 'wire the client',
    instruction: 'call the new api',
    expectedFiles: ['src/client.ts'],
    dependsOn: [],
    status: 'passed',
    attempts: [
      {
        index: 1,
        reply: 'ok',
        patchesApplied: 1,
        patchFailures: [],
        verification: { verdict: 'passed', diagnostics: [], notes: [] },
        startedAt: 1
      }
    ],
    ...overrides
  };
}

function runState(milestones: Milestone[], overrides: Partial<RunState> = {}): RunState {
  return { id: 'run-1', goal: 'refactor auth', status: 'running', milestones, startedAt: 1, ...overrides };
}

test('a solo run has no owner column but the row shape is intact', () => {
  const view = autonomyRunView(runState([milestone(), milestone({ id: 'm2', status: 'blocked', dependsOn: ['m1x'], attempts: [] })]));
  assert.ok(view);
  assert.equal(view.kind, 'run');
  assert.equal(view.title, 'Autonomous run');
  assert.equal(view.rows[0].owner, null);
  assert.equal(view.rows[1].blocker, 'a dependency did not pass');
});

test('held-back files are counted once and explained', () => {
  const view = autonomyRunView(
    runState([
      milestone({ expectedFiles: [], pendingReview: ['src/a.ts'], touchedFiles: ['src/b.ts'] }),
      milestone({ id: 'm2', expectedFiles: [], pendingReview: ['src/a.ts', 'src/c.ts'], touchedFiles: [] })
    ])
  );
  assert.deepEqual(view?.awaitingReview, ['src/a.ts', 'src/c.ts']);
  assert.match(view?.reviewLine ?? '', /2 files await your review/);
  assert.deepEqual(view?.rows[0].files, ['src/b.ts'], 'a held file is not also listed as changed');
});

test('nothing held back means no review line', () => {
  const view = autonomyRunView(runState([milestone()]));
  assert.deepEqual(view?.awaitingReview, []);
  assert.equal(view?.reviewLine, null);
});

test('the trace is capped and newest-last, and long lines are shortened', () => {
  const log = Array.from({ length: 30 }, (_, index) => `line ${index} ${'x'.repeat(400)}`);
  const view = autonomyRunView(runState([milestone()]), { log });
  assert.equal(view?.trace.length, MAX_VIEW_TRACE_LINES);
  assert.match(view?.trace.at(-1) ?? '', /^line 29/);
  assert.ok((view?.trace[0] ?? '').length < 300);
});

test('the escalation reason is copied through untouched', () => {
  const view = autonomyRunView(runState([milestone()]), { reason: 'Auto: this spans frontend, backend.' });
  assert.equal(view?.reason, 'Auto: this spans frontend, backend.');
});

test('no state is no view — a card must not render an empty skeleton', () => {
  assert.equal(autonomyRunView(null), null);
});

test('a milestone row reads its last attempt for attempt count and verdict', () => {
  const rows = milestoneRows([
    milestone({
      status: 'failed',
      attempts: [
        { index: 1, reply: '', patchesApplied: 0, patchFailures: [], verification: { verdict: 'failed', diagnostics: [], notes: ['nothing matched'] }, startedAt: 1 },
        { index: 2, reply: '', patchesApplied: 1, patchFailures: [], verification: { verdict: 'failed', diagnostics: [], notes: [] }, startedAt: 2 }
      ]
    })
  ]);
  assert.equal(rows[0].attempt, 'attempt 2');
  assert.equal(rows[0].check, 'failed');
  assert.equal(rows[0].blocker, 'the last attempt did not pass its check');
});

test('a run that is ready but has not written anything is planning, not running', () => {
  const view = autonomyRunView(runState([milestone({ status: 'pending' })], { status: 'ready' }));
  assert.equal(view?.status, 'planning');
  assert.equal(view?.canStop, true);
  assert.match(view?.statusLine ?? '', /planned$/);
});

test('autonomyRunView honors explicit isRunning=false so Pause/Stop unmount even on stale running status', () => {
  const view = autonomyRunView(runState([milestone({ status: 'running' })], { status: 'running' }), { isRunning: false });
  assert.equal(view?.canStop, false);
});

test('selectTaskMetrics tallies passed and total cleanly', () => {
  const statuses = ['passed', 'failed', 'blocked', 'unverified', 'pending', 'running'] as const;
  const metrics = selectTaskMetrics(statuses.map((status, index) => ({ id: `t${index}`, status })));
  assert.equal(metrics.passed, 1);
  assert.equal(metrics.total, 6);
  assert.equal(metrics.unverified, 1);
  assert.equal(metrics.tallyText, '1/6 passed · 1 unverified');
});