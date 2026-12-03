'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createJobLogWriter, readJobLog } = require('./job-log.cjs');
const { executeCommand, spawnWindowsSimpleCommand } = require('./ipc/terminalJobsIpc.cjs');

test('createJobLogWriter writes ANSI-stripped logs and readJobLog slices and searches them', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shadrox-joblog-'));
  try {
    const writer = createJobLogWriter(tmpDir, 'J1');
    assert.ok(writer.absPath);
    assert.match(writer.relPath, /^\.shadrox\/logs\/J1-\d+\.log$/);

    writer.append('\u001b[32mline 1 ok\u001b[39m\n');
    writer.append('line 2 middle FAIL: something broke\n');
    writer.append('line 3 done\n');
    writer.close();

    assert.equal(writer.totalLines, 3);
    assert.ok(fs.existsSync(writer.absPath));

    const full = readJobLog(writer.absPath, { range: { start: 0, end: 1000 } });
    assert.equal(full.totalLines, 3);
    assert.match(full.text, /^line 1 ok\nline 2 middle FAIL: something broke\nline 3 done\n$/);

    const middle = readJobLog(writer.absPath, { range: { start: 10, end: 24 } });
    assert.equal(middle.text, 'line 2 middle ');

    const search = readJobLog(writer.absPath, { query: 'fail' });
    assert.equal(search.matchedLines, 1);
    assert.equal(search.text, 'L2: line 2 middle FAIL: something broke');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('spawnWindowsSimpleCommand runs .cmd shims (e.g. pnpm.cmd) via shell without EINVAL', { skip: process.platform !== 'win32' }, async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'shadrox-cmdshim-'));
  const binDir = path.join(tmpRoot, 'bin');
  const workDir = path.join(tmpRoot, 'work');
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });

  const shimPath = path.join(binDir, 'fakepnpm.cmd');
  fs.writeFileSync(shimPath, '@echo off\r\necho fakepnpm-ok %1\r\n', 'utf8');

  try {
    const env = { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH || ''}` };
    const spawned = spawnWindowsSimpleCommand(['fakepnpm', '--version'], workDir, env, {
      cwd: workDir,
      env,
      windowsHide: true
    });
    assert.equal(spawned.error, undefined);
    assert.ok(spawned.child);

    const output = await new Promise((resolve, reject) => {
      let out = '';
      let err = '';
      spawned.child.stdout.on('data', (chunk) => { out += chunk.toString(); });
      spawned.child.stderr.on('data', (chunk) => { err += chunk.toString(); });
      spawned.child.once('error', reject);
      spawned.child.once('close', (code) => resolve({ code, out, err }));
    });

    assert.equal(output.code, 0, output.err);
    assert.match(output.out, /fakepnpm-ok --version/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('executeCommand returns jobId, logPath, and persists full foreground output on disk', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shadrox-exec-log-'));
  try {
    const result = await executeCommand('node -e "console.log(\'hello-log-disk\')"', workDir);
    assert.equal(result.exitCode, 0);
    assert.ok(result.jobId);
    assert.ok(result.logPath);
    assert.ok(result.totalLines >= 1);
    const fullDiskPath = path.join(workDir, result.logPath);
    assert.ok(fs.existsSync(fullDiskPath));
    assert.match(fs.readFileSync(fullDiskPath, 'utf8'), /hello-log-disk/);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});
