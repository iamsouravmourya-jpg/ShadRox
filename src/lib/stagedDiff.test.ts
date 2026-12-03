import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLineDiff } from './stagedDiff';

test('a brand-new file (null old) is all additions with new line numbers', () => {
  const rows = buildLineDiff(null, 'alpha\nbeta\ngamma', 3);
  assert.deepEqual(rows.map((r) => r.type), ['add', 'add', 'add']);
  assert.deepEqual(rows.map((r) => r.newLine), [1, 2, 3]);
  assert.deepEqual(rows.map((r) => r.text), ['alpha', 'beta', 'gamma']);
});

test('an identical file produces only context rows (no add/del)', () => {
  const rows = buildLineDiff('a\nb\nc', 'a\nb\nc', 3);
  assert.ok(rows.every((r) => r.type === 'context'));
  assert.equal(rows.length, 3);
});

test('a modified line shows red/green del+add with surrounding context', () => {
  const rows = buildLineDiff('a\nb\nc', 'a\nB\nc', 3);
  const types = rows.map((r) => r.type);
  assert.ok(types.includes('del'), 'the old line is removed');
  assert.ok(types.includes('add'), 'the new line is added');
  const del = rows.find((r) => r.type === 'del');
  const add = rows.find((r) => r.type === 'add');
  assert.equal(del?.text, 'b');
  assert.equal(add?.text, 'B');
});

test('long unchanged runs collapse into gap rows with a count', () => {
  const before = Array.from({ length: 20 }, (_, i) => `line${i + 1}`).join('\n');
  const after = before.replace('line10', 'LINE10');
  const rows = buildLineDiff(before, after, 2);
  const gaps = rows.filter((r) => r.type === 'gap');
  // A mid-file change has an unchanged run above and below it: each long run
  // collapses into its own gap row.
  assert.equal(gaps.length, 2, 'one collapsed gap per long unchanged run');
  const hidden = gaps.reduce((sum, g) => sum + (g.gapCount ?? 0), 0);
  assert.ok(hidden > 0, 'the gaps report how many lines they hide');
  // The change itself is still visible.
  assert.ok(rows.some((r) => r.type === 'del' && r.text === 'line10'));
  assert.ok(rows.some((r) => r.type === 'add' && r.text === 'LINE10'));
});

test('appending lines keeps prior lines as context and adds the tail', () => {
  const rows = buildLineDiff('a\nb', 'a\nb\nc\nd', 3);
  assert.deepEqual(rows.map((r) => r.type), ['context', 'context', 'add', 'add']);
  assert.deepEqual(rows.filter((r) => r.type === 'add').map((r) => r.text), ['c', 'd']);
});

test('CRLF old text is normalized before diffing', () => {
  const rows = buildLineDiff('a\r\nb\r\nc', 'a\r\nB\r\nc', 3);
  assert.ok(rows.some((r) => r.type === 'del' && r.text === 'b'));
  assert.ok(rows.some((r) => r.type === 'add' && r.text === 'B'));
});