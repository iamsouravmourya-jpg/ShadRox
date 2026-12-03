import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatTurn } from '../ai';
import { serializeResults } from './toolProtocol';
import {
  compactToolObservations, computeLoopContextBudgetChars, summarizeAssistantToolPayload, summarizeObservation, isToolObservation, transcriptChars,
  upsertWorkingMemory, WORKING_MEMORY_HEADER,
  LOOP_CONTEXT_BUDGET_CHARS, MIN_LOOP_CONTEXT_BUDGET_CHARS, COMPACT_TRIGGER_SHARE, KEEP_RECENT_OBSERVATIONS,
  CAP_RECENT_OBSERVATION_CHARS, hardCapChatHistory
} from './loopContext';

const observation = (text: string, name = 'read_file'): ChatTurn => ({
  role: 'user',
  content: serializeResults([{ name, ok: true, content: text }])
});

test('a short transcript is returned untouched, by reference', () => {
  const messages: ChatTurn[] = [{ role: 'user', content: 'what is in a.ts?' }, observation('const a = 1;')];
  const result = compactToolObservations(messages);
  assert.equal(result.compacted, 0);
  assert.equal(result.messages, messages, 'below the trigger the same array comes back');
});

test('the trigger is 70% of the budget', () => {
  assert.equal(COMPACT_TRIGGER_SHARE, 0.7);
  assert.equal(LOOP_CONTEXT_BUDGET_CHARS, 1_500_000);
  assert.equal(KEEP_RECENT_OBSERVATIONS, 4);
});

test('old observations are summarized while the newest four stay verbatim', () => {
  const big = 'x'.repeat(600);
  const messages: ChatTurn[] = [{ role: 'user', content: 'build the thing' }];
  const obsIndices: number[] = [];
  for (let index = 0; index < 6; index += 1) {
    messages.push({ role: 'assistant', content: `round ${index}` });
    obsIndices.push(messages.length);
    messages.push(observation(`${big} ${index}`));
  }
  // A tiny budget so the trigger is crossed cheaply; the logic is budget-relative.
  const result = compactToolObservations(messages, 1_000);
  assert.equal(result.compacted, 2, 'six observations minus the four kept = two compacted');
  assert.match(result.messages[obsIndices[0]].content, /\[compacted observation/);
  assert.match(result.messages[obsIndices[1]].content, /\[compacted observation/);
  for (const index of obsIndices.slice(2)) {
    assert.equal(result.messages[index].content, messages[index].content, 'the newest four are byte-identical');
  }
  assert.equal(result.messages[0].content, 'build the thing', 'the user ask is never compacted');
  assert.ok(transcriptChars(result.messages) < transcriptChars(messages), 'compaction really shrinks the transcript');
});

test('a small observation is left alone even when old', () => {
  const messages: ChatTurn[] = [{ role: 'user', content: 'ask' }];
  for (let index = 0; index < 6; index += 1) {
    messages.push({ role: 'assistant', content: 'r' });
    messages.push(observation('tiny'));
  }
  const result = compactToolObservations(messages, 100);
  assert.equal(result.compacted, 0, 'nothing reaches the minimum compactable size');
  assert.equal(result.messages, messages);
});

test('summarizeObservation keeps one line per tool and the appended decision note', () => {
  const content = `${serializeResults([
    { name: 'read_file', ok: true, content: 'const a = 1;' },
    { name: 'search_text', ok: false, content: '', error: 'No text matches for "foo".' }
  ])}\n\nAlso: dropped.ts did not run this round.`;
  const summary = summarizeObservation(content);
  assert.match(summary, /read_file → ok: const a = 1;/);
  assert.match(summary, /search_text → error: No text matches/);
  assert.match(summary, /note: dropped\.ts did not run/);
  assert.doesNotMatch(summary, /SHADROX_UNTRUSTED_DATA/, 'the data markers are stripped');
});

test('summarizeObservation preserves the exact file path so an already-read file is not re-read', () => {
  const content = serializeResults([
    { name: 'read_file', ok: true, content: 'const a = 1;', path: 'src/lib/agent/tools.ts' },
    { name: 'edit_file', ok: true, content: 'changed 1 line', path: 'src/App.tsx' }
  ]);
  // The path rides in the serialized observation JSON...
  assert.ok(content.includes('"path": "src/App.tsx"'), 'serializeResults carries the path');
  // ...and survives compaction verbatim (no truncation, forward slashes kept).
  const summary = summarizeObservation(content);
  assert.match(summary, /read_file src\/lib\/agent\/tools\.ts → ok: const a = 1;/);
  assert.match(summary, /edit_file src\/App\.tsx → ok: changed 1 line/);
});

test('isToolObservation only flags user turns carrying a results fence', () => {
  assert.equal(isToolObservation(observation('x')), true);
  assert.equal(isToolObservation({ role: 'user', content: 'a plain question' }), false);
  assert.equal(isToolObservation({ role: 'assistant', content: '```shadrox:results\n[]\n```' }), false);
});

test('computeLoopContextBudgetChars scales safely with small and large context windows', () => {
  const small = computeLoopContextBudgetChars(8_192, 2_048, 8_000);
  assert.ok(small >= MIN_LOOP_CONTEXT_BUDGET_CHARS && small < LOOP_CONTEXT_BUDGET_CHARS);
  const medium = computeLoopContextBudgetChars(128_000, 8_192, 16_000);
  assert.ok(medium > small && medium < LOOP_CONTEXT_BUDGET_CHARS);
  const huge = computeLoopContextBudgetChars(1_000_000, 8_192, 16_000);
  assert.equal(huge, LOOP_CONTEXT_BUDGET_CHARS);
});

test('upsertWorkingMemory pins before the volatile tail without breaking prefix cache or last observation and survives compaction', () => {
  const base: ChatTurn[] = [{ role: 'user', content: 'upgrade app' }];
  for (let i = 0; i < 6; i += 1) {
    base.push({ role: 'assistant', content: `round ${i}` });
    base.push(observation(`${'y'.repeat(500)} ${i}`));
  }
  const withMemory = upsertWorkingMemory(base, {
    inspectedRanges: [{ path: 'src/App.tsx', startLine: 1, endLine: 200, totalLines: 1200 }],
    completedEdits: [{ path: 'api/ai/_endpoint.ts', op: 'edit_file' }],
    pendingRequirements: ['Update landing page version'],
    latestDiagnostics: []
  });
  assert.equal(withMemory[0].content, base[0].content);
  assert.equal(withMemory[1].content, base[1].content, 'earlier prefix turns stay byte-identical');
  assert.ok(withMemory[withMemory.length - 2].content.startsWith(WORKING_MEMORY_HEADER));
  assert.equal(withMemory[withMemory.length - 1].content, base[base.length - 1].content, 'latest observation stays at tail');
  const compacted = compactToolObservations(withMemory, 1_000);
  assert.ok(compacted.compacted > 0);
  const pinned = compacted.messages.find((m) => m.content.startsWith(WORKING_MEMORY_HEADER));
  assert.ok(pinned, 'working memory survives compaction');
  assert.match(pinned.content, /api\/ai\/_endpoint\.ts/);
  assert.match(pinned.content, /lines 1-200 of 1200/);
});

test('summarizeAssistantToolPayload and compactToolObservations shrink older write_file and apply_patch turns while keeping newest four verbatim', () => {
  const largeCode = 'export const line = "abcdef";\n'.repeat(30);
  const direct = summarizeAssistantToolPayload(
    'Applying file.\n```shadrox:tools\n' +
    JSON.stringify([
      { name: 'write_file', args: { path: 'src/Quiz.tsx', content: largeCode } },
      { name: 'apply_patch', args: { patches: [{ path: 'server.ts', old: largeCode, new: largeCode }] } },
      { name: 'patch_lines', args: { path: 'server.ts', start_line: 10, end_line: 40, replacement: largeCode } }
    ]) +
    '\n```'
  );
  assert.match(direct, /^Applying file\./);
  assert.match(direct, /\[compacted write_file content:/);
  assert.match(direct, /\[compacted old:/);
  assert.match(direct, /\[compacted new:/);
  assert.match(direct, /\[compacted patch_lines replacement:/);

  const messages: ChatTurn[] = [{ role: 'user', content: 'implement feature' }];
  const assistantIndices: number[] = [];
  for (let i = 0; i < 6; i += 1) {
    assistantIndices.push(messages.length);
    messages.push({
      role: 'assistant',
      content: '```shadrox:tools\n' + JSON.stringify([{ name: 'write_file', args: { path: `src/f${i}.ts`, content: `${largeCode}// ${i}` } }]) + '\n```'
    });
    messages.push(observation(`ok ${i}`));
  }
  const result = compactToolObservations(messages, 1_000);
  assert.match(result.messages[assistantIndices[0]].content, /\[compacted write_file content:/);
  assert.match(result.messages[assistantIndices[1]].content, /\[compacted write_file content:/);
  for (const idx of assistantIndices.slice(2)) {
    assert.equal(result.messages[idx].content, messages[idx].content, 'newest 4 assistant tool turns stay verbatim');
  }
});

test('hardCapChatHistory pins the system/first-user/working-memory turns and the tail, dropping the middle in order', () => {
  const messages: ChatTurn[] = [
    { role: 'system', content: 'WORKSPACE TOOLS — you have live access.' },
    { role: 'user', content: 'the original ask' },
    { role: 'user', content: `${WORKING_MEMORY_HEADER}\n- did: nothing yet` }
  ];
  for (let i = 0; i < 27; i += 1) messages.push(observation(`mid ${i}`));
  assert.equal(messages.length, 30);

  const capped = hardCapChatHistory(messages, 12);
  // Pinned (system, first user, working memory) + a 10-slot tail survive; the
  // middle is dropped. 3 pinned + 10 tail = 13.
  assert.equal(capped.length, 13);
  assert.equal(capped[0].content, messages[0].content, 'system pinned first');
  assert.ok(capped.some((m) => m.content === 'the original ask'), 'first user pinned');
  assert.ok(capped.some((m) => m.content.startsWith(WORKING_MEMORY_HEADER)), 'working memory pinned');
  assert.equal(capped[capped.length - 1].content, messages[messages.length - 1].content, 'tail end kept');
  assert.ok(!capped.some((m) => m.content === observation('mid 0').content), 'an early middle turn is dropped');
  // Order is preserved: the kept turns are a subsequence of the input.
  let cursor = 0;
  for (const turn of capped) {
    while (cursor < messages.length && messages[cursor] !== turn) cursor += 1;
    assert.ok(cursor < messages.length, 'kept turns stay in input order');
    cursor += 1;
  }
  // A transcript already under the cap is returned by reference (cache-stable).
  const short = messages.slice(0, 5);
  assert.equal(hardCapChatHistory(short, 12), short);
});

test('hardCapChatHistory never leaves an orphaned shadrox:results without its shadrox:tools anchor', () => {
  const messages: ChatTurn[] = [
    { role: 'system', content: 'WORKSPACE TOOLS' },
    { role: 'user', content: 'root ask' }
  ];
  for (let i = 0; i < 12; i += 1) {
    messages.push({ role: 'assistant', content: `\`\`\`shadrox:tools\n[{"name":"read_file","args":{"path":"f${i}.ts"}}]\n\`\`\`` });
    messages.push(observation(`content ${i}`));
  }
  // Ask for a cap whose raw arithmetic offset would land on an observation index.
  const capped = hardCapChatHistory(messages, 11);
  for (let i = 0; i < capped.length; i += 1) {
    if (capped[i].content.includes('```shadrox:results')) {
      assert.ok(i > 0 && capped[i - 1].content.includes('```shadrox:tools'), 'every kept tool result has its calling assistant turn immediately before it');
    }
  }
});

test('upsertWorkingMemory emits system role with diagnostics ordered first before requirements and ranges', () => {
  const base: ChatTurn[] = [
    { role: 'user', content: 'fix build' },
    { role: 'assistant', content: 'checking' },
    observation('ok')
  ];
  const updated = upsertWorkingMemory(base, {
    inspectedRanges: [{ path: 'src/a.ts', startLine: 1, endLine: 20 }],
    completedEdits: [{ path: 'src/a.ts', op: 'edit_file' }],
    pendingRequirements: ['Pass typecheck'],
    latestDiagnostics: ['src/a.ts:4 TS2322 Type string is not assignable to number']
  });
  const wm = updated[updated.length - 2];
  assert.equal(wm.role, 'system');
  assert.ok(wm.content.startsWith(WORKING_MEMORY_HEADER));
  const diagPos = wm.content.indexOf('Latest diagnostics/failures:');
  const reqPos = wm.content.indexOf('Pending requirements:');
  const editPos = wm.content.indexOf('Completed edits:');
  const rangePos = wm.content.indexOf('Inspected files/ranges:');
  assert.ok(diagPos > 0 && diagPos < reqPos && reqPos < editPos && editPos < rangePos);
});

test('compactToolObservations deduplicates superseded read_file observations and compactBodyPreview preserves signatures/errors', () => {
  const padding = '// spacer line for test\n'.repeat(25);
  const firstRead = serializeResults([{
    name: 'read_file',
    ok: true,
    path: 'src/auth.ts',
    content: `${padding}export function authenticateUser(token: string) { return token; }`
  }]);
  const newerRead = serializeResults([{
    name: 'read_files',
    ok: true,
    content: `[File: src/auth.ts | Total lines: 30 | Showing lines 1-30]\nexport function authenticateUser(token: string) { return token; }\n${padding}`
  }]);
  const messages: ChatTurn[] = [
    { role: 'user', content: 'audit auth' },
    { role: 'assistant', content: 'r0' },
    { role: 'user', content: firstRead },
    { role: 'assistant', content: 'r1' },
    observation(`${'a'.repeat(500)} 1`),
    { role: 'assistant', content: 'r2' },
    observation(`${'b'.repeat(500)} 2`),
    { role: 'assistant', content: 'r3' },
    { role: 'user', content: newerRead },
    { role: 'assistant', content: 'r4' },
    observation(`${'c'.repeat(500)} 4`)
  ];
  const compacted = compactToolObservations(messages, 1_000);
  assert.ok(compacted.compacted > 0);
  assert.match(compacted.messages[2].content, /read_file src\/auth\.ts → ok: \[superseded by newer read\]/);

  const diagSummary = summarizeObservation(
    serializeResults([{
      name: 'run_command',
      ok: false,
      content: '',
      error: `${' noise '.repeat(40)}\nsrc/auth.ts:14 - error TS2345: Argument of type 'number' is not assignable.`
    }])
  );
  assert.match(diagSummary, /\[key: .*TS2345/);
});