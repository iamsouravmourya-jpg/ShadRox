import assert from 'node:assert/strict';
import test from 'node:test';
import {
  allowsEffect,
  classifyTurnIntent,
  holdReplyApply,
  normalizePermissionMode,
  promptLooksMutating,
  shouldGatePlanApproval,
  type ApplyHold,
  type ToolEffect
} from './runPolicy';

const EFFECTS: ToolEffect[] = ['read', 'write', 'execute', 'external', 'control'];

test('control and read are allowed in every mode', () => {
  for (const mode of ['ask', 'plan', 'agent', 'team'] as const) {
    assert.equal(allowsEffect(mode, 'control'), true, `${mode} control`);
    assert.equal(allowsEffect(mode, 'read'), true, `${mode} read`);
  }
});

test('only agent and team modes allow the mutating effects', () => {
  for (const effect of ['write', 'execute', 'external'] as const) {
    assert.equal(allowsEffect('agent', effect), true, `agent ${effect}`);
    assert.equal(allowsEffect('team', effect), true, `team ${effect}`);
    assert.equal(allowsEffect('ask', effect), false, `ask ${effect}`);
    assert.equal(allowsEffect('plan', effect), false, `plan ${effect}`);
  }
});

test('ask is the fail-closed default for anything unrecognized', () => {
  for (const value of [undefined, null, '', 'Ask', 'PLAN', 'yolo', 7, {}]) {
    assert.equal(normalizePermissionMode(value), 'ask', `value: ${String(value)}`);
  }
});

test('only the explicit literals survive normalization', () => {
  assert.equal(normalizePermissionMode('plan'), 'plan');
  assert.equal(normalizePermissionMode('agent'), 'agent');
  assert.equal(normalizePermissionMode('team'), 'team');
  assert.equal(normalizePermissionMode('ask'), 'ask');
});

test('every mode makes a decision for every effect (no undefined behavior)', () => {
  for (const mode of ['ask', 'plan', 'agent', 'team'] as const) {
    for (const effect of EFFECTS) {
      assert.equal(typeof allowsEffect(mode, effect), 'boolean', `${mode}/${effect}`);
    }
  }
});

test('ask and plan hold a reply write even when auto-apply is on', () => {
  for (const mode of ['ask', 'plan'] as const) {
    assert.equal(
      holdReplyApply({ autoApplyChanges: true, awaitingPlanApproval: false, permissionMode: mode }),
      'permission-mode',
      `${mode} must not write from a reply`
    );
  }
  assert.equal(
    holdReplyApply({ autoApplyChanges: true, awaitingPlanApproval: false, permissionMode: 'agent' }),
    'none'
  );
  assert.equal(
    holdReplyApply({ autoApplyChanges: true, awaitingPlanApproval: false, permissionMode: 'team' }),
    'none'
  );
});

test('an open plan gate on an ask or plan turn still never writes', () => {
  const ask = holdReplyApply({ autoApplyChanges: true, awaitingPlanApproval: true, permissionMode: 'ask' });
  const plan = holdReplyApply({ autoApplyChanges: true, awaitingPlanApproval: true, permissionMode: 'plan' });
  assert.equal(ask, 'plan-approval');
  assert.equal(plan, 'plan-approval');
  // Whichever hold fires first, neither combination is allowed to reach 'none'.
  for (const awaitingPlanApproval of [true, false]) {
    for (const mode of ['ask', 'plan'] as const) {
      const hold: ApplyHold = holdReplyApply({ autoApplyChanges: true, awaitingPlanApproval, permissionMode: mode });
      assert.notEqual(hold, 'none', `${mode}/${awaitingPlanApproval}`);
    }
  }
});

test('auto-apply off holds silently before any other decision', () => {
  for (const mode of ['ask', 'plan', 'agent', 'team'] as const) {
    for (const awaitingPlanApproval of [true, false]) {
      assert.equal(
        holdReplyApply({ autoApplyChanges: false, awaitingPlanApproval, permissionMode: mode }),
        'auto-apply-off',
        `${mode}/${awaitingPlanApproval}`
      );
    }
  }
});

test('only an agent or team turn with auto-apply and no plan gate writes by itself', () => {
  assert.equal(
    holdReplyApply({ autoApplyChanges: true, awaitingPlanApproval: false, permissionMode: 'agent' }),
    'none'
  );
  assert.equal(
    holdReplyApply({ autoApplyChanges: true, awaitingPlanApproval: false, permissionMode: 'team' }),
    'none'
  );
});

test('shouldGatePlanApproval never gates agent or team turns, even with many steps and files', () => {
  assert.equal(shouldGatePlanApproval('agent', 12, 8), false);
  assert.equal(shouldGatePlanApproval('team', 12, 8), false);
  assert.equal(shouldGatePlanApproval('ask', 3, 1), true);
  assert.equal(shouldGatePlanApproval('plan', 1, 2), true);
  assert.equal(shouldGatePlanApproval('ask', 2, 1), false);
});

test('code and framework questions without file extensions route to advisory instead of conversational', () => {
  assert.equal(classifyTurnIntent({ prompt: 'what is a closure?', workspaceOpen: true }).kind, 'conversational');
  for (const prompt of [
    'why does my React effect run twice?',
    'how do hooks re-render in Next.js?',
    'why is my useEffect firing on mount?'
  ]) {
    const intent = classifyTurnIntent({ prompt, workspaceOpen: true });
    assert.equal(intent.kind, 'advisory', `Expected advisory for "${prompt}"`);
    assert.equal(intent.writesFiles, false);
    assert.equal(intent.skipVerify, true);
  }
});

test('exploration and mutation combinations always route to execution', () => {
  for (const prompt of [
    'find and fix the auth bug',
    'check and update the header',
    'inspect and patch server.ts',
    'scan and add error handling'
  ]) {
    const intent = classifyTurnIntent({ prompt, workspaceOpen: true });
    assert.equal(intent.kind, 'execution', `Expected execution for "${prompt}"`);
    assert.equal(intent.writesFiles, true);
  }
});

test('Hinglish and English conversational meta follow-ups route to conversational zero-tool fast-path', () => {
  for (const prompt of [
    'kyu nhi kar raha hai',
    'pehle kyu nahi kiya?',
    'ab jakar hua',
    'why didn\'t you do that earlier?',
    'what were you doing?'
  ]) {
    const intent = classifyTurnIntent({ prompt, workspaceOpen: true });
    assert.equal(intent.kind, 'conversational', `Expected conversational for "${prompt}"`);
    assert.equal(intent.enabledBundles.size, 0);
    assert.equal(intent.writesFiles, false);
  }

  // Follow-up containing concrete file/stack cues still stays in execution/advisory
  const concrete = classifyTurnIntent({ prompt: 'kyu nhi kar raha hai server.ts ko fix?', workspaceOpen: true });
  assert.notEqual(concrete.kind, 'conversational');
});

test('explicit ask me cues unlock interaction bundle for ask_user', () => {
  const intent = classifyTurnIntent({ prompt: 'ask me which option to use before updating src/hooks', workspaceOpen: true });
  assert.ok(intent.enabledBundles.has('interaction'));
});

test('a no-edit clause does not cancel mutation requested outside its scope', () => {
  for (const prompt of [
    'fix the bug but do not edit tests',
    'update the footer, do not change styles',
    "don't touch tests; patch the failing handler",
    'review and fix the parser, but do not edit snapshots',
    'explain how to fix the auth bug, then patch it without editing tests',
    'explain how to fix the auth bug; update the footer without changing styles',
    'remember to run tests. Then fix the bug without editing snapshots',
    'save a note to memory that we use tabs. Then fix the bug without editing tests',
    'remember this convention and fix the bug, but do not edit tests',
    'explain the issue and fix it without editing code',
    'why is the footer blank? Fix it without changing styles',
    'update the footer without changing styles and do not edit tests'
  ]) {
    const intent = classifyTurnIntent({ prompt, workspaceOpen: true });
    assert.equal(intent.kind, 'execution', `Expected execution for "${prompt}"`);
    assert.equal(intent.writesFiles, true);
    assert.equal(intent.skipVerify, false);
    assert.equal(promptLooksMutating(prompt), true);
  }
});

test('pure explanation, review, and memory-only no-edit prompts stay advisory', () => {
  for (const prompt of [
    'explain how to fix the auth bug without editing code',
    'explain how to fix and update the auth flow without editing code',
    'can you explain whether we should change state management? do not edit files',
    'review the proposed fix and do not modify files',
    'review the proposed fix, do not modify files, and do not change styles',
    'why is the footer blank? Do not change anything.',
    'remember that this project uses tabs, without editing code',
    'remember to run tests and update docs, but do not edit code',
    'memory note: always run tests and update snapshots; no changes',
    'add a note for future that we should fix lint warnings; do not edit files',
    'add a memory note that releases require a changelog; do not edit files',
    'do not change anything, just explain the fix',
    'no edits. Review how to fix and update the footer',
    'without editing code, can you explain how to fix the auth bug?',
    'do not edit code, remember to run tests and update docs',
    'save a note to memory that we run tests before releases, do not edit files',
    'do not edit tests and review the proposed fix',
    'why does the fix fail without editing code?',
    'explain how to fix the footer without editing code and without changing styles'
  ]) {
    const intent = classifyTurnIntent({ prompt, workspaceOpen: true });
    assert.equal(intent.kind, 'advisory', `Expected advisory for "${prompt}"`);
    assert.equal(intent.writesFiles, false);
    assert.equal(intent.skipVerify, true);
    assert.equal(promptLooksMutating(prompt), false);
  }
});

test('explicit remember and memory prompts keep the memory bundle enabled', () => {
  for (const prompt of [
    'remember that we use tabs, without editing code',
    'memory: the release checklist lives in docs; no edits',
    'memory_note: run tests before releases; do not edit files',
    'note for future: keep public APIs stable; no changes',
    'save a note to memory that releases use pnpm; no edits',
    'please remember this convention and do not touch files'
  ]) {
    const intent = classifyTurnIntent({ prompt, workspaceOpen: true });
    assert.equal(intent.enabledBundles.has('memory'), true, `Expected memory bundle for "${prompt}"`);
  }
  const plainMemory = classifyTurnIntent({ prompt: 'remember that this repo uses pnpm', workspaceOpen: true });
  assert.equal(plainMemory.enabledBundles.has('memory'), true);
});

test('code_intel and apply_patch bundles auto-unlock cleanly for refactor/architecture/multi-file cues without bloating simple edits', () => {
  const refactorIntent = classifyTurnIntent({
    prompt: 'refactor extract auth helper and trace dependents across src/auth/session.ts and api/ai/chat.ts',
    workspaceOpen: true
  });
  assert.equal(refactorIntent.enabledBundles.has('code_intel'), true);
  assert.equal(refactorIntent.enabledBundles.has('apply_patch'), true);

  const wireIntent = classifyTurnIntent({
    prompt: 'wire the new settings endpoint in server.ts and client',
    workspaceOpen: true
  });
  assert.equal(wireIntent.enabledBundles.has('code_intel'), true);
  assert.equal(wireIntent.enabledBundles.has('apply_patch'), true);

  const simpleEdit = classifyTurnIntent({
    prompt: 'fix typo in src/App.tsx header text',
    workspaceOpen: true
  });
  assert.equal(simpleEdit.enabledBundles.has('code_intel'), false);
  assert.equal(simpleEdit.enabledBundles.has('apply_patch'), false);
});

test('audit, review, and security prompts auto-unlock git and code_intel bundles on Round 1', () => {
  for (const prompt of [
    'Perform a deep-dive security audit of the entire codebase',
    'Review the workspace architecture for race conditions',
    'Check security across the auth endpoints'
  ]) {
    const intent = classifyTurnIntent({ prompt, workspaceOpen: true, hasGitRepo: true });
    assert.equal(intent.enabledBundles.has('git'), true, `Expected git bundle for "${prompt}"`);
    assert.equal(intent.enabledBundles.has('code_intel'), true, `Expected code_intel bundle for "${prompt}"`);
  }
});

