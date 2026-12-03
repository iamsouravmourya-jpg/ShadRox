'use strict';

const fs = require('node:fs');
const path = require('node:path');

const LOG_DIR_PARTS = ['.shadrox', 'logs'];
const MAX_LOG_CHARS = 20 * 1024 * 1024;
const MAX_LOG_FILES = 50;
const DEFAULT_READ_CHARS = 8_192;
const MAX_READ_CHARS = 200 * 1024;

function stripAnsi(text) {
  return String(text ?? '').replace(/\u001B(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007]*(?:\u0007|\u001B\\)|[@-Z\\-_])/g, '');
}

function countLines(text) {
  if (!text) return 0;
  let lines = 1;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) lines += 1;
  }
  return text.endsWith('\n') ? lines - 1 : lines;
}

function pruneOldLogs(logDir, maxFiles = MAX_LOG_FILES) {
  try {
    const entries = fs.readdirSync(logDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.log'))
      .map((entry) => {
        const full = path.join(logDir, entry.name);
        let mtimeMs = 0;
        try { mtimeMs = fs.statSync(full).mtimeMs; } catch { /* ignore */ }
        return { full, mtimeMs };
      });
    const excess = entries.length - maxFiles;
    if (excess <= 0) return;
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const item of entries.slice(0, excess)) {
      try { fs.unlinkSync(item.full); } catch { /* ignore */ }
    }
  } catch {
    /* ignore prune errors */
  }
}

/**
 * Creates a synchronous, best-effort disk log writer under `<cwd>/.shadrox/logs/`.
 * Never throws: if the workspace is read-only or missing, returns a no-op writer.
 */
function createJobLogWriter(cwd, jobId) {
  let fd = null;
  let absPath = null;
  let relPath = null;
  let totalChars = 0;
  let newlineCount = 0;
  let lastCharNewline = true;
  let truncated = false;
  let closed = false;

  try {
    if (typeof cwd === 'string' && cwd && fs.existsSync(cwd)) {
      const logDir = path.join(cwd, ...LOG_DIR_PARTS);
      fs.mkdirSync(logDir, { recursive: true });
      pruneOldLogs(logDir, MAX_LOG_FILES - 1);
      const fileName = `${jobId}-${Date.now()}.log`;
      absPath = path.join(logDir, fileName);
      relPath = [...LOG_DIR_PARTS, fileName].join('/');
      fd = fs.openSync(absPath, 'w');
    }
  } catch {
    fd = null;
    absPath = null;
    relPath = null;
  }

  return {
    get absPath() { return absPath; },
    get relPath() { return relPath; },
    get totalChars() { return totalChars; },
    get totalLines() {
      if (totalChars === 0) return 0;
      return lastCharNewline ? newlineCount : newlineCount + 1;
    },
    get truncated() { return truncated; },
    append(rawChunk) {
      if (closed || fd === null || truncated) return;
      const clean = stripAnsi(rawChunk);
      if (!clean) return;
      const remaining = MAX_LOG_CHARS - totalChars;
      if (remaining <= 0) {
        truncated = true;
        return;
      }
      const slice = clean.length > remaining ? clean.slice(0, remaining) : clean;
      if (clean.length > remaining) truncated = true;
      try {
        fs.writeSync(fd, slice, null, 'utf8');
        totalChars += slice.length;
        for (let i = 0; i < slice.length; i += 1) {
          if (slice.charCodeAt(i) === 10) newlineCount += 1;
        }
        lastCharNewline = slice.charCodeAt(slice.length - 1) === 10;
      } catch {
        this.close();
      }
    },
    close() {
      if (closed) return;
      closed = true;
      if (fd !== null) {
        try { fs.closeSync(fd); } catch { /* ignore */ }
        fd = null;
      }
    }
  };
}

/**
 * Reads a character range or searches matching lines from a saved job log file.
 * Returns null if the file does not exist or cannot be read.
 */
function readJobLog(absPath, options = {}) {
  if (!absPath || typeof absPath !== 'string') return null;
  let content;
  try {
    if (!fs.existsSync(absPath)) return null;
    content = fs.readFileSync(absPath, 'utf8');
  } catch {
    return null;
  }

  const totalChars = content.length;
  const totalLines = countLines(content);
  const chars = Number.isFinite(options.chars)
    ? Math.min(MAX_READ_CHARS, Math.max(1, Math.floor(options.chars)))
    : DEFAULT_READ_CHARS;

  const query = typeof options.query === 'string' ? options.query.trim() : '';
  if (query) {
    const needle = query.toLowerCase();
    const lines = content.split(/\r?\n/);
    const matches = [];
    let used = 0;
    let matchedLines = 0;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (!line.toLowerCase().includes(needle)) continue;
      matchedLines += 1;
      const formatted = `L${i + 1}: ${line}`;
      if (used + formatted.length + 1 <= chars) {
        matches.push(formatted);
        used += formatted.length + 1;
      }
    }
    const text = matches.join('\n');
    return {
      start: 0,
      end: text.length,
      totalChars,
      totalLines,
      matchedLines,
      text
    };
  }

  const range = options.range && typeof options.range === 'object' ? options.range : {};
  const start = Number.isFinite(range.start) ? Math.max(0, Math.floor(range.start)) : Math.max(0, totalChars - chars);
  const end = Math.max(start, Number.isFinite(range.end) ? Math.min(totalChars, Math.floor(range.end)) : totalChars);
  const clippedEnd = Math.min(end, start + MAX_READ_CHARS);
  return {
    start,
    end: clippedEnd,
    totalChars,
    totalLines,
    text: content.slice(start, clippedEnd)
  };
}

module.exports = {
  createJobLogWriter,
  readJobLog,
  stripAnsi,
  MAX_LOG_CHARS,
  MAX_LOG_FILES
};
