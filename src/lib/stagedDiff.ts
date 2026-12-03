/**
 * Line-level diff for the staged-review editor tab.
 *
 * Produces an ordered list of rows (equal / add / del) from the on-disk
 * (old) and staged (new) text, then collapses long runs of unchanged lines
 * into a single `gap` row so the reviewer sees only what changed plus a little
 * surrounding context. Pure and deterministic so it can be unit-tested without
 * a DOM.
 */

export interface DiffRow {
  type: 'context' | 'add' | 'del' | 'gap';
  /** 1-based line number in the old (disk) file, when the row maps to one. */
  oldLine?: number;
  /** 1-based line number in the new (staged) file, when the row maps to one. */
  newLine?: number;
  /** The row's text; empty for a `gap` row. */
  text: string;
  /** How many unchanged lines a `gap` row stands in for. */
  gapCount?: number;
}

interface RawRow {
  type: 'context' | 'add' | 'del';
  oldLine?: number;
  newLine?: number;
  text: string;
}

function splitLines(text: string | null): string[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Full LCS walk for bounded inputs; returns the raw aligned rows. */
function lcsRows(before: string[], after: string[]): RawRow[] {
  const cols = after.length + 1;
  let prev = new Uint32Array(cols);
  let curr = new Uint32Array(cols);
  for (let i = 1; i <= before.length; i += 1) {
    for (let j = 1; j <= after.length; j += 1) {
      curr[j] = before[i - 1] === after[j - 1]
        ? prev[j - 1] + 1
        : Math.max(prev[j], curr[j - 1]);
    }
    const swap = prev;
    prev = curr;
    curr = swap;
    curr.fill(0);
  }
  // Backtrack through a recomputed table to emit ordered rows.
  const table: number[][] = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0));
  for (let i = 1; i <= before.length; i += 1) {
    for (let j = 1; j <= after.length; j += 1) {
      table[i][j] = before[i - 1] === after[j - 1]
        ? table[i - 1][j - 1] + 1
        : Math.max(table[i - 1][j], table[i][j - 1]);
    }
  }
  const rows: RawRow[] = [];
  let i = before.length;
  let j = after.length;
  while (i > 0 && j > 0) {
    if (before[i - 1] === after[j - 1]) {
      rows.push({ type: 'context', oldLine: i, newLine: j, text: before[i - 1] });
      i -= 1;
      j -= 1;
    } else if (table[i - 1][j] >= table[i][j - 1]) {
      rows.push({ type: 'del', oldLine: i, text: before[i - 1] });
      i -= 1;
    } else {
      rows.push({ type: 'add', newLine: j, text: after[j - 1] });
      j -= 1;
    }
  }
  while (i > 0) {
    rows.push({ type: 'del', oldLine: i, text: before[i - 1] });
    i -= 1;
  }
  while (j > 0) {
    rows.push({ type: 'add', newLine: j, text: after[j - 1] });
    j -= 1;
  }
  rows.reverse();
  return rows;
}

/** Prefix/suffix trim + single block replace for very large inputs. */
function blockRows(before: string[], after: string[]): RawRow[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let endBefore = before.length - 1;
  let endAfter = after.length - 1;
  while (endBefore >= start && endAfter >= start && before[endBefore] === after[endAfter]) {
    endBefore -= 1;
    endAfter -= 1;
  }
  const rows: RawRow[] = [];
  for (let k = 0; k < start; k += 1) rows.push({ type: 'context', oldLine: k + 1, newLine: k + 1, text: before[k] });
  for (let k = start; k <= endBefore; k += 1) rows.push({ type: 'del', oldLine: k + 1, text: before[k] });
  for (let k = start; k <= endAfter; k += 1) rows.push({ type: 'add', newLine: k + 1, text: after[k] });
  const tail = before.length - 1 - endBefore;
  for (let t = 0; t < tail; t += 1) {
    rows.push({ type: 'context', oldLine: endBefore + 2 + t, newLine: endAfter + 2 + t, text: before[endBefore + 1 + t] });
  }
  return rows;
}

/** Collapse unchanged runs longer than 2*context into a single gap row. */
function collapseGaps(rows: RawRow[], context: number): DiffRow[] {
  const keep = Math.max(1, context);
  const out: DiffRow[] = [];
  let idx = 0;
  while (idx < rows.length) {
    if (rows[idx].type !== 'context') {
      out.push(rows[idx]);
      idx += 1;
      continue;
    }
    let runEnd = idx;
    while (runEnd < rows.length && rows[runEnd].type === 'context') runEnd += 1;
    const runLength = runEnd - idx;
    if (runLength <= keep * 2) {
      for (let k = idx; k < runEnd; k += 1) out.push(rows[k]);
    } else {
      for (let k = idx; k < idx + keep; k += 1) out.push(rows[k]);
      const hidden = runLength - keep * 2;
      out.push({ type: 'gap', text: '', gapCount: hidden });
      for (let k = runEnd - keep; k < runEnd; k += 1) out.push(rows[k]);
    }
    idx = runEnd;
  }
  return out;
}

export function buildLineDiff(oldText: string | null, newText: string, contextLines = 3): DiffRow[] {
  const before = splitLines(oldText);
  const after = splitLines(newText);
  if (before.length === 0 && after.length === 0) return [];
  let raw: RawRow[];
  if (before.length * after.length <= 250_000) {
    raw = lcsRows(before, after);
  } else {
    raw = blockRows(before, after);
  }
  return collapseGaps(raw, contextLines);
}