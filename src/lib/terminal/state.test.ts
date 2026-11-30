import test from 'node:test';
import assert from 'node:assert/strict';
import { ShellIntegrationParser } from './shellIntegration';
import {
  DEFAULT_HUNG_THRESHOLD_SECONDS,
  DEFAULT_STATE_CHANGE_WAIT_MS,
  MAX_HUNG_THRESHOLD_SECONDS,
  MIN_HUNG_THRESHOLD_SECONDS,
  readHungThresholdSetting,
  terminalStateManager,
  writeHungThresholdSetting
} from './state';
import type { TerminalStateSummary } from './state';

test('ShellIntegrationParser parses prompt and command lifecycle markers cleanly', () => {
  const parser = new ShellIntegrationParser('session-1', '/workspace');

  // Prompt start
  const step1 = parser.feed('\x1b]133;A\x07$ ');
  assert.equal(step1.cleanText, '$ ');
  assert.equal(parser.getState().isPromptActive, true);
  assert.equal(parser.getState().isExecuting, false);

  // Command input
  const step2 = parser.feed('\x1b]133;B\x07\x1b]633;E;npm test\x07npm test\r\n');
  assert.equal(step2.cleanText, 'npm test\r\n');
  assert.equal(parser.getState().isPromptActive, false);
  assert.equal(parser.getState().currentCommand, 'npm test');

  // Execution started
  const step3 = parser.feed('\x1b]133;C\x07Running 42 tests...\r\nAll passed.\r\n');
  assert.equal(step3.cleanText, 'Running 42 tests...\r\nAll passed.\r\n');
  assert.equal(parser.getState().isExecuting, true);

  // Command finished with exit code 0
  const step4 = parser.feed('\x1b]133;D;0\x07');
  assert.equal(step4.cleanText, '');
  assert.equal(parser.getState().isExecuting, false);
  assert.equal(parser.getState().lastCommand?.command, 'npm test');
  assert.equal(parser.getState().lastCommand?.exitCode, 0);
  assert.match(parser.getState().lastCommand?.outputTail || '', /Running 42 tests/);
});

test('ShellIntegrationParser handles nonzero exit codes and CWD updates', () => {
  const parser = new ShellIntegrationParser('session-2', '/repo');

  // CWD change via OSC 133;P;Cwd=
  parser.feed('\x1b]133;P;Cwd=/repo/packages/core\x07');
  assert.equal(parser.getState().cwd, '/repo/packages/core');

  // CWD change via OSC 7
  parser.feed('\x1b]7;file://localhost/repo/packages/client\x07');
  assert.equal(parser.getState().cwd, '/repo/packages/client');

  // Failing command
  parser.feed('\x1b]633;E;pytest\x07\x1b]133;C\x07Failing test assertion\r\n\x1b]133;D;2\x07');
  assert.equal(parser.getState().lastCommand?.command, 'pytest');
  assert.equal(parser.getState().lastCommand?.exitCode, 2);
  assert.match(parser.getState().lastCommand?.outputTail || '', /Failing test assertion/);
});

test('ShellIntegrationParser correctly reassembles split escape sequence fragments across chunks', () => {
  const parser = new ShellIntegrationParser('session-split', '/root');

  // Chunk 1 ends in middle of OSC sequence
  const part1 = parser.feed('Some output \x1b]133;');
  assert.equal(part1.cleanText, 'Some output ');

  // Chunk 2 finishes the sequence
  const part2 = parser.feed('D;127\x07Next line\r\n');
  assert.equal(part2.cleanText, 'Next line\r\n');
  assert.equal(parser.getState().isExecuting, false);
});

test('ShellIntegrationParser detects hung command duration', () => {
  const parser = new ShellIntegrationParser('session-hung', '/app');

  parser.feed('\x1b]633;E;sleep 100\x07\x1b]133;C\x07');
  assert.equal(parser.getState().isExecuting, true);

  const fiveSecondsLater = Date.now() + 5000;
  assert.ok(parser.getHungSeconds(fiveSecondsLater) >= 5);
});

test('terminalStateManager tracks active session summary and drops closed sessions', () => {
  terminalStateManager.clearAll();

  terminalStateManager.getOrCreateParser('sess-a', '/home/user/project');
  terminalStateManager.setActiveSession('sess-a');

  terminalStateManager.feed('sess-a', '\x1b]133;A\x07\x1b]633;E;git status\x07\x1b]133;C\x07branch main\r\n\x1b]133;D;0\x07');

  const summary = terminalStateManager.getSummary();
  assert.equal(summary.activeSessionId, 'sess-a');
  assert.equal(summary.activeCwd, '/home/user/project');
  assert.equal(summary.lastExitCode, 0);

  terminalStateManager.dropSession('sess-a');
  assert.equal(terminalStateManager.getSummary().activeSessionId, null);
});

test('ShellIntegrationParser keeps Windows paths inside OSC 633 cwd markers', () => {
  const parser = new ShellIntegrationParser('session-win', '');
  parser.feed('\x1b]633;P;Cwd=C:\\Users\\sourav\\proj\x07\x1b]633;E;npm test\x07\x1b]133;D;1\x07');
  assert.equal(parser.getState().cwd, 'C:\\Users\\sourav\\proj');
  assert.equal(parser.getState().lastCommand?.command, 'npm test');
  assert.equal(parser.getState().lastCommand?.exitCode, 1);
});

// ── hung detection ────────────────────────────────────────────────────────────

function seedRunningSession(command = 'npm run build'): void {
  terminalStateManager.clearAll();
  terminalStateManager.setHungThresholdSeconds(DEFAULT_HUNG_THRESHOLD_SECONDS);
  terminalStateManager.getOrCreateParser('hung-session', '/repo');
  terminalStateManager.setActiveSession('hung-session');
  terminalStateManager.feed('hung-session', `\x1b]133;A\x07\x1b]633;E;${command}\x07\x1b]133;C\x07building…\r\n`);
}

test('hung threshold defaults to 20s and is configurable and clamped', () => {
  assert.equal(terminalStateManager.getHungThresholdSeconds(), DEFAULT_HUNG_THRESHOLD_SECONDS);
  assert.equal(terminalStateManager.setHungThresholdSeconds(45), 45);
  assert.equal(terminalStateManager.getHungThresholdSeconds(), 45);
  assert.equal(terminalStateManager.setHungThresholdSeconds(1), MIN_HUNG_THRESHOLD_SECONDS);
  assert.equal(terminalStateManager.setHungThresholdSeconds(99999), MAX_HUNG_THRESHOLD_SECONDS);
  assert.equal(terminalStateManager.setHungThresholdSeconds(Number.NaN), DEFAULT_HUNG_THRESHOLD_SECONDS);
  terminalStateManager.setHungThresholdSeconds(DEFAULT_HUNG_THRESHOLD_SECONDS);
});

test('summary reports hung state and the countdown to it', () => {
  seedRunningSession();
  const quiet = Date.now() + 8_000;
  const soon = terminalStateManager.getSummary(quiet);
  assert.equal(soon.isExecuting, true);
  assert.equal(soon.isHung, false, '8s of silence must not be hung at the 20s default');
  assert.equal(soon.secondsToHung, 12);
  assert.equal(soon.hungThresholdSeconds, DEFAULT_HUNG_THRESHOLD_SECONDS);
  assert.equal(soon.awaitingInput, false, '8s of silence is still a busy build, not a prompt');

  const promptLike = terminalStateManager.getSummary(Date.now() + 12_000);
  assert.equal(promptLike.isHung, false);
  assert.equal(promptLike.awaitingInput, true, '12s of silence may be an interactive prompt');

  const late = terminalStateManager.getSummary(Date.now() + 25_000);
  assert.equal(late.isHung, true);
  assert.ok(late.hungSeconds >= 25);
  assert.equal(late.secondsToHung, 0);
  assert.equal(late.awaitingInput, false, 'a hung command is not merely awaiting input');
});

test('a lower configured threshold trips the same silence', () => {
  seedRunningSession();
  terminalStateManager.setHungThresholdSeconds(5);
  const summary = terminalStateManager.getSummary(Date.now() + 6_000);
  assert.equal(summary.isHung, true);
  assert.equal(summary.hungThresholdSeconds, 5);
  terminalStateManager.setHungThresholdSeconds(DEFAULT_HUNG_THRESHOLD_SECONDS);
});

test('one hung notice per command, re-armed by the next command', () => {
  seedRunningSession();
  const late = Date.now() + 30_000;
  assert.equal(terminalStateManager.consumeHungNotice('hung-session', late), true);
  assert.equal(terminalStateManager.consumeHungNotice('hung-session', late), false);
  assert.equal(terminalStateManager.consumeHungNotice('hung-session', late), false);

  // The same command keeps printing: still one notice for that run.
  terminalStateManager.feed('hung-session', 'still working\r\n');
  assert.equal(terminalStateManager.consumeHungNotice('hung-session', Date.now() + 30_000), false);

  // A new command execution gets its own notice.
  terminalStateManager.feed('hung-session', '\x1b]133;D;0\x07\x1b]133;A\x07\x1b]633;E;npm test\x07\x1b]133;C\x07');
  assert.equal(terminalStateManager.consumeHungNotice('hung-session', Date.now() + 30_000), true);
});

test('the hung flag clears when output resumes or the command exits', () => {
  seedRunningSession();
  assert.equal(terminalStateManager.getSummary(Date.now() + 30_000).isHung, true);

  terminalStateManager.feed('hung-session', 'chunk after the silence\r\n');
  const afterOutput = terminalStateManager.getSummary();
  assert.equal(afterOutput.isHung, false);
  assert.equal(afterOutput.hungSeconds, 0);

  terminalStateManager.feed('hung-session', '\x1b]133;D;0\x07');
  const afterExit = terminalStateManager.getSummary(Date.now() + 60_000);
  assert.equal(afterExit.isHung, false, 'an exited command is never hung');
  assert.equal(afterExit.hungSeconds, 0);
});

test('a real raw prompt is awaiting input and wins over the hung threshold', () => {
  const prompts = [
    'Proceed? (yes/no): ',
    'Overwrite? [y/N] \x1b[0m',
    'Continue? (Y/n)',
    'Delete file? ',
    'Enter first digit: ',
    'Password: ',
    'Select an option:\r\n  1. Yes\r\n  2. No\r\n',
    'Choose [1/2]: ',
    'Enter value > '
  ];
  for (const [index, prompt] of prompts.entries()) {
    terminalStateManager.clearAll();
    terminalStateManager.setHungThresholdSeconds(DEFAULT_HUNG_THRESHOLD_SECONDS);
    terminalStateManager.getOrCreateParser(`prompt-${index}`, '/repo');
    terminalStateManager.feed(`prompt-${index}`, `\x1b]633;E;node ask.js\x07\x1b]133;C\x07${prompt}`);
    const summary = terminalStateManager.getSummaryFor(`prompt-${index}`, Date.now() + 30_000);
    assert.equal(summary.isExecuting, true, prompt);
    assert.equal(summary.awaitingInput, true, prompt);
    assert.equal(summary.isHung, false, `a detected prompt must not be called hung: ${prompt}`);
    assert.equal(terminalStateManager.consumeHungNotice(`prompt-${index}`, Date.now() + 30_000), false);
  }
});

test('ordinary build output does not become a prompt or suppress hung detection', () => {
  const outputs = [
    'Tests: 42 passed\r\n',
    'Error: Cannot find module\r\n',
    'Local: http://localhost:3000/\r\n',
    '1. Compile\r\n2. Bundle\r\n',
    'Password: incorrect\r\n',
    'value: 42\r\n',
    'building => done\r\n'
  ];
  for (const [index, output] of outputs.entries()) {
    terminalStateManager.clearAll();
    terminalStateManager.getOrCreateParser(`build-${index}`, '/repo');
    terminalStateManager.feed(`build-${index}`, `\x1b]133;C\x07${output}`);
    const summary = terminalStateManager.getSummaryFor(`build-${index}`, Date.now() + 30_000);
    assert.equal(summary.awaitingInput, false, output);
    assert.equal(summary.isHung, true, output);
  }
});

test('a new command cannot inherit the previous command prompt tail', () => {
  terminalStateManager.clearAll();
  terminalStateManager.getOrCreateParser('tail-reset', '/repo');
  terminalStateManager.feed('tail-reset', '\x1b]133;C\x07Overwrite? [y/N] ');
  terminalStateManager.feed('tail-reset', '\x1b]133;D;0\x07\x1b]133;A\x07\x1b]633;E;npm test\x07\x1b]133;C\x07Tests: 42 passed\r\n');
  const summary = terminalStateManager.getSummaryFor('tail-reset', Date.now() + 30_000);
  assert.equal(summary.awaitingInput, false);
  assert.equal(summary.isHung, true);
  assert.doesNotMatch(terminalStateManager.getOutputTail('tail-reset'), /Overwrite/);
});

test('output/state revisions are monotonic and waits ignore unrelated sessions', async () => {
  terminalStateManager.clearAll();
  terminalStateManager.getOrCreateParser('revision-a', '/repo');
  terminalStateManager.getOrCreateParser('revision-b', '/repo');
  const before = terminalStateManager.getRevision('revision-a');
  assert.equal(DEFAULT_STATE_CHANGE_WAIT_MS, 250);
  assert.equal(await terminalStateManager.waitForChange('revision-a', before, 0), false);

  let settled = false;
  const waiting = terminalStateManager.waitForChange('revision-a', before, 1_000).then((changed) => {
    settled = true;
    return changed;
  });
  terminalStateManager.feed('revision-b', 'other tab\r\n');
  await Promise.resolve();
  assert.equal(settled, false, 'another tab must not satisfy this wait');
  terminalStateManager.feed('revision-a', '\x1b]133;C\x07Proceed? (yes/no):');
  assert.equal(await waiting, true);
  assert.ok(terminalStateManager.getRevision('revision-a') > before);
  assert.equal(await terminalStateManager.waitForChange('revision-a', terminalStateManager.getRevision('revision-a'), 5), false);
});

test('clearAll and resetSession remove raw tails and invalidate pending waits', async () => {
  terminalStateManager.clearAll();
  terminalStateManager.getOrCreateParser('cleanup', '/repo');
  terminalStateManager.feed('cleanup', '\x1b]133;C\x07Password: ');
  const executionId = terminalStateManager.getSessionState('cleanup')?.executionId;
  const waiting = terminalStateManager.waitForChange('cleanup', terminalStateManager.getRevision('cleanup'), 1_000);
  terminalStateManager.resetSession('cleanup');
  assert.equal(await waiting, true);
  assert.equal(terminalStateManager.getOutputTail('cleanup'), '');
  assert.equal(terminalStateManager.getSessionState('cleanup')?.isExecuting, false);
  assert.notEqual(terminalStateManager.getSessionState('cleanup')?.executionId, executionId);

  terminalStateManager.feed('cleanup', 'old shell prompt: ');
  const clearedWait = terminalStateManager.waitForChange('cleanup', terminalStateManager.getRevision('cleanup'), 1_000);
  terminalStateManager.clearAll();
  assert.equal(await clearedWait, false);
  assert.equal(terminalStateManager.getOutputTail('cleanup'), '');
  assert.equal(terminalStateManager.hasSession('cleanup'), false);
  terminalStateManager.getOrCreateParser('cleanup', '/repo');
  assert.equal(terminalStateManager.getOutputTail('cleanup'), '', 'reusing a cleared id must not resurrect old bytes');
});

test('hung fields are inert with no session', () => {
  terminalStateManager.clearAll();
  const summary: TerminalStateSummary = terminalStateManager.getSummary();
  assert.equal(summary.activeSessionId, null);
  assert.equal(summary.isHung, false);
  assert.equal(summary.awaitingInput, false);
  assert.equal(summary.hungSeconds, 0);
  assert.equal(summary.lastFailure, null);
  assert.equal(summary.hungThresholdSeconds, terminalStateManager.getHungThresholdSeconds());
});

test('hung threshold persists through the storage helpers', () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value)
  };
  assert.equal(readHungThresholdSetting(storage), DEFAULT_HUNG_THRESHOLD_SECONDS);
  writeHungThresholdSetting(storage, 30);
  assert.equal(readHungThresholdSetting(storage), 30);
  assert.equal(store.get('shadrox.terminal.hungSeconds'), '30');
  store.set('shadrox.terminal.hungSeconds', 'garbage');
  assert.equal(readHungThresholdSetting(storage), DEFAULT_HUNG_THRESHOLD_SECONDS);
  store.set('shadrox.terminal.hungSeconds', '0');
  assert.equal(readHungThresholdSetting(storage), DEFAULT_HUNG_THRESHOLD_SECONDS);
  assert.equal(readHungThresholdSetting(null), DEFAULT_HUNG_THRESHOLD_SECONDS);
  writeHungThresholdSetting(storage, 5000);
  assert.equal(readHungThresholdSetting(storage), MAX_HUNG_THRESHOLD_SECONDS);
});

// ── failure classification in the summary the agent reads ─────────────────────

test('summary classifies the failing command that just exited', () => {
  terminalStateManager.clearAll();
  terminalStateManager.getOrCreateParser('fail-session', '/repo');
  terminalStateManager.setActiveSession('fail-session');
  terminalStateManager.feed(
    'fail-session',
    "\x1b]633;E;node server.js\x07\x1b]133;C\x07Error: Cannot find module 'express'\r\n\x1b]133;D;1\x07"
  );

  const failure = terminalStateManager.getSummary().lastFailure;
  assert.ok(failure);
  assert.equal(failure.class, 'missing-dependency');
  assert.equal(failure.exitCode, 1);
  assert.equal(failure.command, 'node server.js');
  assert.match(failure.detail, /Cannot find module 'express'/);
  assert.ok(failure.repairHints.length > 0);
});

test('a clean exit has no failure to classify', () => {
  terminalStateManager.clearAll();
  terminalStateManager.getOrCreateParser('ok-session', '/repo');
  terminalStateManager.setActiveSession('ok-session');
  terminalStateManager.feed('ok-session', '\x1b]633;E;npm test\x07\x1b]133;C\x07all good\r\n\x1b]133;D;0\x07');

  const summary = terminalStateManager.getSummary();
  assert.equal(summary.lastExitCode, 0);
  assert.equal(summary.lastFailure, null);
});

test('dropSession clears the hung bookkeeping', () => {
  seedRunningSession();
  assert.equal(terminalStateManager.consumeHungNotice('hung-session', Date.now() + 30_000), true);
  terminalStateManager.feed('hung-session', '\x1b]133;D;0\x07\x1b]133;A\x07\x1b]633;E;npm test\x07\x1b]133;C\x07');
  terminalStateManager.dropSession('hung-session');
  assert.equal(terminalStateManager.hasSession('hung-session'), false);
  assert.equal(terminalStateManager.consumeHungNotice('hung-session', Date.now() + 30_000), false);
});

test('getSummaryFor reads a named tab, not the one the manager last activated', () => {
  terminalStateManager.clearAll();
  terminalStateManager.getOrCreateParser('tab-left', '/repo/left');
  terminalStateManager.getOrCreateParser('tab-right', '/repo/right');
  terminalStateManager.setActiveSession('tab-left');
  terminalStateManager.feed('tab-right', '\x1b]633;E;make deploy\x07\x1b]133;C\x07uploading…\r\n');

  const right = terminalStateManager.getSummaryFor('tab-right', Date.now() + 21_000);
  assert.equal(right.activeSessionId, 'tab-right');
  assert.equal(right.activeCommand, 'make deploy');
  assert.equal(right.isHung, true);

  // A tab the panel has not registered yet reports inert numbers, never a crash.
  const ghost = terminalStateManager.getSummaryFor('tab-ghost');
  assert.equal(ghost.isExecuting, false);
  assert.equal(ghost.isHung, false);
  assert.equal(terminalStateManager.getSummaryFor(null).activeSessionId, null);
});
