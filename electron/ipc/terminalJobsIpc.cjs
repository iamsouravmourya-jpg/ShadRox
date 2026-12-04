'use strict';

const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const treeKill = require('tree-kill');
const { runWithCommandApproval } = require('../command-approval.cjs');
const { classifyCommand, READINESS_LOG_PATTERN, extractReadyUrl } = require('../command-risk.cjs');
const { sanitizeRiskNotice } = require('../command-risk-notice.cjs');
const { findPlantedShim, WINDOWS_CMD_SHIMS } = require('../verify-allowlist.cjs');
const { resolveTerminalPlan, systemEnvironment, clampTerminalSize, normalizeTerminalSessionKey, isSafeExternalUrl } = require('../terminal-modes.cjs');
const { applyShellIntegration } = require('../shell-integration.cjs');
const { unwrapErrorMessage, safeSend } = require('../error-utils.cjs');
const { acquireInstallLock, isPackageInstallCommand } = require('../install-lock.cjs');
const { createJobLogWriter, readJobLog, stripAnsi } = require('../job-log.cjs');

let pty = null;
try { pty = require('node-pty'); } catch { /* PTY support may be unavailable in an unbuilt development install. */ }

/** Git/CLI commands run by the agent must never block on a pager or editor prompt. */
const NON_INTERACTIVE_ENV = {
	GIT_PAGER: 'cat',
	PAGER: 'cat',
	GIT_EDITOR: 'true',
	GCM_INTERACTIVE: 'never'
};

const TERMINAL_OUTPUT_COALESCE_MS = 8;
const TERMINAL_OUTPUT_FLUSH_BYTES = 256 * 1024;
const TERMINAL_OUTPUT_PAUSE_BYTES = 64 * 1024;

const COMMAND_IDLE_TIMEOUT_MS = 300_000;
const COMMAND_AUTO_BACKGROUND_MS = 120_000;
const SILENT_HANG_TIMEOUT_MS = 45_000;
const JOB_CEILING_MS = 30 * 60_000;
const JOB_BUFFER_BYTES = 200 * 1024;
const JOB_TAIL_CHARS = 4_000;
const JOB_READ_DEFAULT_CHARS = 8_192;
const FOREGROUND_OUTPUT_CAP = 2 * 1024 * 1024;
const OUTPUT_FLUSH_MS = 250;
const MAX_FINISHED_JOBS = 20;
const JOB_TERMINATION_WAIT_MS = 5_000;

let runtimeBridge = {
  getMainWindow: () => null,
  recordCommandProof: async () => {}
};

function recordCommandProof(workspaceId, command, run) {
  return runtimeBridge.recordCommandProof(workspaceId, command, run);
}

function terminalDescriptor(sessionId, sessionInfo, workspace) {
  return {
    sessionId,
    mode: sessionInfo.mode,
    label: sessionInfo.label,
    title: path.basename(workspace.root),
    cwd: workspace.root
  };
}

function createTerminalOutputForwarder(send, options = {}) {
  const coalesceMs = options.coalesceMs ?? TERMINAL_OUTPUT_COALESCE_MS;
  const flushBytes = options.flushBytes ?? TERMINAL_OUTPUT_FLUSH_BYTES;
  const pauseBytes = options.pauseBytes ?? TERMINAL_OUTPUT_PAUSE_BYTES;
  const setTimer = options.setTimeout || setTimeout;
  const clearTimer = options.clearTimeout || clearTimeout;
  let pending = '';
  let timer = null;
  let paused = false;
  let disposed = false;

  const resumePty = () => {
    if (!paused) return;
    paused = false;
    try { options.resume?.(); } catch { /* pty already gone */ }
  };

  const flush = () => {
    if (timer !== null) { clearTimer(timer); timer = null; }
    resumePty();
    if (!pending) return;
    const data = pending;
    pending = '';
    try { send(data); } catch { /* window gone */ }
  };

  return {
    push(data) {
      if (disposed || typeof data !== 'string' || data.length === 0) return;
      pending += data;
      if (timer === null) {
        const leading = pending;
        pending = '';
        try { send(leading); } catch { /* window gone */ }
        timer = setTimer(flush, coalesceMs);
        return;
      }
      if (pending.length >= flushBytes) { flush(); return; }
      if (!paused && pending.length >= pauseBytes) {
        paused = true;
        try { options.pause?.(); } catch { /* flow control unsupported on this pty */ }
      }
    },
    flush,
    dispose() { flush(); disposed = true; },
    pendingBytes() { return pending.length; }
  };
}

function tokenizeCommand(command) {
  const tokens = [];
  const pattern = /"([^"]*)"|'([^']*)'|([^\s]+)/g;
  let match;
  while ((match = pattern.exec(command)) !== null) tokens.push(match[1] ?? match[2] ?? match[3]);
  return tokens;
}

function quoteCmdToken(token) {
  return /\s/.test(token) ? `"${token.replace(/\\+$/, (run) => run + run)}"` : token;
}

function resolveWindowsExecutable(name, cwd, env) {
  const pathValue = env.PATH || env.Path || process.env.PATH || process.env.Path || '';
  let cwdKey;
  try { cwdKey = path.resolve(cwd).toLowerCase(); } catch { cwdKey = null; }
  for (const dir of pathValue.split(path.delimiter)) {
    if (!dir) continue;
    let dirKey;
    try { dirKey = path.resolve(dir).toLowerCase(); } catch { continue; }
    if (cwdKey && dirKey === cwdKey) continue;
    for (const suffix of ['.cmd', '.exe', '.bat', '.com']) {
      const candidate = path.join(dir, name + suffix);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
      } catch { /* unreadable PATH entry */ }
    }
  }
  return null;
}

/**
 * Spawns a simple (no shell-metacharacter) command on Windows.
 * Any `.cmd`/`.bat` shim (including `pnpm.cmd`, `yarn.cmd`, `vitest.cmd`, etc.)
 * must run with `shell: true` because Node/Electron rejects direct `spawn` of
 * batch shims with `EINVAL` (CVE-2024-27980).
 */
function spawnWindowsSimpleCommand(argv, cwd, env, spawnOptions) {
  const base = argv[0];
  const hasPathShape = /^[a-z]:[\\/]/i.test(base) || base.includes('/') || base.includes('\\');
  const explicitBatch = /\.(cmd|bat)$/i.test(base);

  if (hasPathShape) {
    if (explicitBatch) {
      const line = argv.map(quoteCmdToken).join(' ');
      return { child: spawn(line, [], { ...spawnOptions, shell: true }) };
    }
    return { child: spawn(base, argv.slice(1), { ...spawnOptions, shell: false }) };
  }

  const lookupName = explicitBatch ? base.replace(/\.(cmd|bat)$/i, '') : base;
  const resolved = resolveWindowsExecutable(lookupName, cwd, env);
  const isKnownShim = WINDOWS_CMD_SHIMS.has(lookupName.toLowerCase()) || explicitBatch;

  if (resolved) {
    if (isKnownShim || /\.(cmd|bat)$/i.test(resolved)) {
      const line = [resolved, ...argv.slice(1)].map(quoteCmdToken).join(' ');
      return { child: spawn(line, [], { ...spawnOptions, shell: true }) };
    }
    return { child: spawn(resolved, argv.slice(1), { ...spawnOptions, shell: false }) };
  }

  if (isKnownShim) {
    return { error: `Command not found on PATH: ${base}` };
  }

  const line = argv.map(quoteCmdToken).join(' ');
  return { child: spawn(line, [], { ...spawnOptions, shell: true }) };
}

function createOutputRing(limit) {
  let buffer = '';
  let total = 0;
  return {
    append(chunk) {
      const text = String(chunk ?? '');
      if (!text) return;
      buffer += text;
      total += text.length;
      if (buffer.length > limit) buffer = buffer.slice(buffer.length - limit);
    },
    get length() { return total; },
    get start() { return total - buffer.length; },
    text() { return buffer; },
    tail(count) { return buffer.slice(Math.max(0, buffer.length - count)); },
    slice(from, to) {
      const base = total - buffer.length;
      const start = Math.max(base, Number.isFinite(from) ? from : base);
      const end = Math.min(total, Number.isFinite(to) ? to : total);
      if (end <= start) return '';
      return buffer.slice(start - base, end - base);
    }
  };
}

function createJobRegistry() {
  const jobs = new Map();
  let counter = 0;
  return {
    create(fields) {
      counter += 1;
      const job = {
        id: `J${counter}`,
        status: 'running',
        exitCode: null,
        timedOut: false,
        backgrounded: false,
        ready: false,
        readyUrl: null,
        startedAt: Date.now(),
        endedAt: null,
        killedReason: null,
        child: null,
        finalizationWaiters: new Set(),
        output: createOutputRing(JOB_BUFFER_BYTES),
        ...fields
      };
      jobs.set(job.id, job);
      return job;
    },
    get(id) { return jobs.get(id) || null; },
    list(workspaceId) {
      return [...jobs.values()].filter((job) => !workspaceId || job.workspaceId === workspaceId);
    },
    prune() {
      const finished = [...jobs.values()].filter((job) => job.status !== 'running');
      const excess = finished.length - MAX_FINISHED_JOBS;
      if (excess <= 0) return;
      finished.sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0));
      for (const job of finished.slice(0, excess)) jobs.delete(job.id);
    }
  };
}

const commandJobs = createJobRegistry();

/** Resolve only after the normal finalize path has published the exit event. */
function waitForJobFinalization(job, timeoutMs = JOB_TERMINATION_WAIT_MS) {
  if (job.status !== 'running') return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const finish = (finalized) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      job.finalizationWaiters.delete(finish);
      resolve(finalized);
    };
    job.finalizationWaiters.add(finish);
    timer = setTimeout(() => finish(false), timeoutMs);
    if (job.status !== 'running') finish(true);
  });
}

function killProcessTree(child) {
  return new Promise((resolve) => {
    if (!child || child.pid === undefined || child.exitCode !== null || child.signalCode !== null) {
      resolve(false);
      return;
    }
    let settled = false;
    const done = (ok) => { if (!settled) { settled = true; resolve(ok); } };
    const fallbackTerminate = (primaryError) => {
      if (process.platform === 'win32') {
        execFile('taskkill', ['/F', '/T', '/PID', String(child.pid)], { windowsHide: true }, (tkError) => {
          if (!tkError) { done(true); return; }
          let directKilled = false;
          try { directKilled = Boolean(child.kill('SIGKILL')); } catch { /* already gone */ }
          if (!directKilled) {
            console.error('[jobs] killProcessTree failed on Windows', {
              pid: child.pid,
              primaryError: unwrapErrorMessage(primaryError),
              taskkillError: unwrapErrorMessage(tkError)
            });
          }
          done(directKilled);
        });
        return;
      }
      let killed = false;
      try {
        process.kill(-child.pid, 'SIGKILL');
        killed = true;
      } catch {
        try {
          process.kill(child.pid, 'SIGKILL');
          killed = true;
        } catch {
          try { killed = Boolean(child.kill('SIGKILL')); } catch { /* already gone */ }
        }
      }
      if (!killed) {
        console.error('[jobs] killProcessTree failed on POSIX', {
          pid: child.pid,
          primaryError: unwrapErrorMessage(primaryError)
        });
      }
      done(killed);
    };

    if (process.platform !== 'win32') {
      try { process.kill(-child.pid, 'SIGKILL'); done(true); return; } catch { /* fall through */ }
    }
    try {
      treeKill(child.pid, 'SIGKILL', (error) => {
        if (!error) { done(true); return; }
        fallbackTerminate(error);
      });
    } catch (error) {
      fallbackTerminate(error);
    }
  });
}

function checkReadyUrl(url, timeoutMs = 1500) {
  return new Promise((resolve) => {
    let parsed;
    try { parsed = new URL(url); } catch { resolve(false); return; }
    const port = Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80);
    let socket;
    try { socket = net.connect({ host: parsed.hostname || '127.0.0.1', port }); } catch { resolve(false); return; }
    const finish = (ok) => { socket.removeAllListeners(); socket.destroy(); resolve(ok); };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.once('timeout', () => finish(false));
  });
}

function emitJobEvent(payload) {
  try {
    const channel = payload && payload.type === 'output' ? 'terminal:job-output' : 'terminal:job';
    safeSend(runtimeBridge.getMainWindow(), channel, payload);
  } catch { /* window gone */ }
}

function emitJobOutput(payload) {
  try { safeSend(runtimeBridge.getMainWindow(), 'terminal:job-output', payload); } catch { /* window gone */ }
}

const agentPtySessions = new Map();

function disposeAgentPty(workspaceId) {
  const session = agentPtySessions.get(workspaceId);
  if (!session) return;
  session.dead = true;
  agentPtySessions.delete(workspaceId);
  try { session.dataSub?.dispose?.(); } catch { /* ignore */ }
  try { session.exitSub?.dispose?.(); } catch { /* ignore */ }
  try { session.ptyProcess?.kill?.(); } catch { /* already dead */ }
}

function getOrCreateAgentPty(workspaceId, initialCwd) {
  const existing = agentPtySessions.get(workspaceId);
  if (existing && !existing.dead && !existing.ptyBusy) return existing;

  const env = resolveTerminalPlan({ mode: 'agent' }).env;
  const isWin = process.platform === 'win32';
  const shellPath = isWin ? (env.ComSpec || 'cmd.exe') : (fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh');
  const shellArgs = isWin ? ['/Q', '/V:ON'] : (shellPath.endsWith('bash') ? ['--norc', '--noprofile'] : []);

  const ptyProcess = pty.spawn(shellPath, shellArgs, {
    name: 'xterm-256color',
    cols: 120,
    rows: 30,
    cwd: initialCwd,
    env: { ...env, ...NON_INTERACTIVE_ENV, TERM: 'xterm-256color' },
    useConpty: isWin,
    windowsHide: true
  });

  const session = {
    workspaceId,
    ptyProcess,
    cwd: initialCwd,
    isWin,
    dead: false,
    queue: Promise.resolve(),
    activeHandler: null,
    dataSub: null,
    exitSub: null,
    ptyBusy: false
  };

  session.dataSub = ptyProcess.onData((chunk) => {
    session.activeHandler?.onData(chunk);
  });
  session.exitSub = ptyProcess.onExit(({ exitCode }) => {
    session.dead = true;
    if (agentPtySessions.get(workspaceId) === session) {
      agentPtySessions.delete(workspaceId);
    }
    session.activeHandler?.onExit(exitCode);
  });

  agentPtySessions.set(workspaceId, session);
  return session;
}

function executeInPersistentPty(text, initialCwd, meta, risk, releaseLock) {
  const workspaceId = meta.workspaceId;
  let session;
  try {
    session = getOrCreateAgentPty(workspaceId, initialCwd);
  } catch {
    return executeCommandNow(text, initialCwd, meta, releaseLock);
  }

  const runTask = () => new Promise((resolve) => {
    if (session.dead) {
      try {
        session = getOrCreateAgentPty(workspaceId, session.cwd || initialCwd);
      } catch {
        executeCommandNow(text, initialCwd, meta, releaseLock).then(resolve);
        return;
      }
    }

    const releaseOnce = () => {
      if (typeof releaseLock === 'function') {
        const fn = releaseLock;
        releaseLock = null;
        fn();
      }
    };

    const currentCwd = session.cwd || initialCwd;
    if (process.platform === 'win32') {
      for (const segment of risk.segments) {
        const argv = Array.isArray(segment.argv) ? segment.argv.filter((arg) => typeof arg === 'string') : [];
        if (argv.length === 0) continue;
        const planted = findPlantedShim(argv, currentCwd, (candidate) => {
          try { return fs.existsSync(candidate); } catch { return false; }
        }, process.platform);
        if (planted) {
          releaseOnce();
          resolve({ stdout: '', stderr: `Refusing to run "${argv[0]}": a file with that name exists in the project folder.`, exitCode: 1, timedOut: false, tier: risk.tier, cwd: currentCwd });
          return;
        }
      }
    }

    const job = commandJobs.create({
      command: text,
      cwd: currentCwd,
      workspaceId,
      tier: risk.tier,
      devServer: false,
      autoApproved: Boolean(meta.autoApproved),
      isPty: true,
      pty: session.ptyProcess
    });
    job.logWriter = createJobLogWriter(initialCwd, job.id);

    const token = randomUUID().replace(/-/g, '').slice(0, 12);
    const markerPrefix = `__SHADROX_DONE_${token}__:`;
    const markerRegex = new RegExp(`${markerPrefix}(-?\\d+):([^\\r\\n]*)`);
    const ring = job.output;

    let settled = false;
    let rawOutput = '';
    let pendingEvent = '';
    let flushTimer = null;
    let idleTimer = null;
    let autoBgTimer = null;
    let silentHangTimer = null;
    const ceilingTimer = setTimeout(() => killActive('ceiling'), JOB_CEILING_MS);

    const settle = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const flushOutput = () => {
      flushTimer = null;
      if (!pendingEvent) return;
      const chunk = pendingEvent;
      pendingEvent = '';
      emitJobOutput({ type: 'output', jobId: job.id, workspaceId, chunk: stripAnsi(chunk) });
    };

    const clearTimers = () => {
      clearTimeout(ceilingTimer);
      if (idleTimer) clearTimeout(idleTimer);
      if (autoBgTimer) clearTimeout(autoBgTimer);
      if (silentHangTimer) clearTimeout(silentHangTimer);
      if (flushTimer) { clearTimeout(flushTimer); flushOutput(); }
    };

    const resetIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = null;
      if (job.backgrounded) return;
      idleTimer = setTimeout(() => killActive('idle'), COMMAND_IDLE_TIMEOUT_MS);
      if (silentHangTimer) clearTimeout(silentHangTimer);
      silentHangTimer = null;
      if (job.backgrounded) return;
      silentHangTimer = setTimeout(() => {
        silentHangTimer = null;
        killActive('silent-hang');
      }, SILENT_HANG_TIMEOUT_MS);
    };

    const cleanPtyOutput = (raw) => {
      let cleaned = stripAnsi(raw).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      const markerIdx = cleaned.indexOf(markerPrefix);
      if (markerIdx !== -1) cleaned = cleaned.slice(0, markerIdx);
      const lines = cleaned.split('\n');
      if (lines.length > 0 && lines[0].includes(markerPrefix)) lines.shift();
      return lines.join('\n').trimEnd();
    };

    const finalize = (exitCode, timedOut, note) => {
      if (job.status !== 'running') return;
      releaseOnce();
      session.activeHandler = null;
      session.ptyBusy = false;
      job.status = job.killedReason === 'user' ? 'killed' : timedOut ? 'timed_out' : 'exited';
      job.exitCode = exitCode;
      job.timedOut = timedOut;
      job.endedAt = Date.now();
      clearTimers();
      job.logWriter?.close();
      const logPath = job.logWriter?.relPath ?? null;
      const totalChars = job.logWriter?.totalChars || ring.length;
      const totalLines = job.logWriter?.totalLines ?? 0;
      emitJobEvent({ type: 'exit', jobId: job.id, workspaceId, exitCode, timedOut, status: job.status, durationMs: job.endedAt - job.startedAt });
      const cleanedOut = cleanPtyOutput(rawOutput);
      if (!settled) {
        settle({
          stdout: cleanedOut,
          stderr: note.trim(),
          exitCode,
          timedOut,
          tier: job.tier,
          jobId: job.id,
          logPath,
          totalChars,
          totalLines,
          cwd: session.cwd
        });
      } else if (job.backgrounded && workspaceId) {
        recordCommandProof(workspaceId, text, { stdout: cleanedOut, stderr: note, exitCode, timedOut, tier: job.tier, jobId: job.id, backgrounded: true });
      }
      commandJobs.prune();
      for (const done of [...job.finalizationWaiters]) done(true);
      job.finalizationWaiters.clear();
    };

    const killActive = (reason) => {
      if (job.status !== 'running' || job.killedReason) return;
      job.killedReason = reason;
      disposeAgentPty(workspaceId);
      const timedOut = reason === 'idle' || reason === 'ceiling' || reason === 'silent-hang';
      const note = reason === 'idle'
        ? `\n[killed after ${COMMAND_IDLE_TIMEOUT_MS / 1000}s with no output]`
        : reason === 'ceiling'
          ? `\n[killed at the ${JOB_CEILING_MS / 60000}-minute job ceiling]`
          : reason === 'silent-hang'
            ? `\n[silent hang: no output for ${SILENT_HANG_TIMEOUT_MS / 1000}s; process tree killed]`
            : '\n[killed by job_control]';
      finalize(1, timedOut, note);
    };

    job.killPty = () => killActive('user');
    job.resetIdle = resetIdle;

    const background = (reason) => {
      if (settled || job.backgrounded) return;
      job.backgrounded = true;
      if (autoBgTimer) { clearTimeout(autoBgTimer); autoBgTimer = null; }
      if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
      emitJobEvent({ type: 'backgrounded', jobId: job.id, workspaceId, command: text, tier: job.tier, reason });
      settle({
        stdout: cleanPtyOutput(ring.tail(JOB_TAIL_CHARS)),
        stderr: '',
        exitCode: null,
        timedOut: false,
        backgrounded: true,
        jobId: job.id,
        logPath: job.logWriter?.relPath ?? null,
        tier: job.tier,
        cwd: session.cwd,
        message: `still running, job id ${job.id}; use job_control`
      });
    };

    session.ptyBusy = true;
    session.activeHandler = {
      onData(chunk) {
        rawOutput += chunk;
        if (rawOutput.length > FOREGROUND_OUTPUT_CAP) {
          rawOutput = rawOutput.slice(rawOutput.length - FOREGROUND_OUTPUT_CAP);
        }
        ring.append(chunk);
        job.logWriter?.append(chunk);
        pendingEvent += chunk;
        if (pendingEvent.length > JOB_BUFFER_BYTES) pendingEvent = pendingEvent.slice(pendingEvent.length - JOB_BUFFER_BYTES);
        if (!flushTimer) flushTimer = setTimeout(flushOutput, OUTPUT_FLUSH_MS);
        resetIdle();

        const strippedTail = stripAnsi(rawOutput.slice(-4096));
        const match = markerRegex.exec(strippedTail);
        if (match) {
          const parsedCode = Number.parseInt(match[1], 10);
          const nextCwd = match[2] ? match[2].trim() : '';
          if (nextCwd) {
            try {
              if (fs.existsSync(nextCwd) && fs.statSync(nextCwd).isDirectory()) {
                session.cwd = nextCwd;
              }
            } catch { /* keep previous cwd */ }
          }
          finalize(Number.isFinite(parsedCode) ? parsedCode : 0, false, '');
        }
      },
      onExit(code) {
        if (job.status === 'running') {
          finalize(typeof code === 'number' ? code : 1, false, '');
        }
      }
    };

    emitJobEvent({ type: 'started', jobId: job.id, workspaceId, command: text, cwd: currentCwd, tier: job.tier, devServer: false, autoApproved: job.autoApproved });
    resetIdle();
    autoBgTimer = setTimeout(() => background('foreground-wait'), COMMAND_AUTO_BACKGROUND_MS);

    const wrappedCommand = session.isWin
      ? `${text} & echo ${markerPrefix}!ERRORLEVEL!:!CD!\r`
      : `${text}; __srx_ec=$?; printf '\\n${markerPrefix}%s:%s\\n' "$__srx_ec" "$PWD"\n`;
    try {
      if (session.dead) {
        finalize(1, false, 'Terminal session closed before the command could run.');
        return;
      }
      session.ptyProcess.write(wrappedCommand);
    } catch (error) {
      session.dead = true;
      finalize(1, false, `Failed to write to terminal: ${unwrapErrorMessage(error)}`);
    }
  });

  const next = session.queue.then(runTask, runTask);
  session.queue = next.then(() => {}, () => {});
  return next;
}

function executeCommand(command, cwd, meta = {}) {
  const text = typeof command === 'string' ? command : '';
  if (!text.trim()) {
    return Promise.resolve({ stdout: '', stderr: 'Command is empty.', exitCode: 1, timedOut: false });
  }
  const run = (releaseLock) => {
    const risk = meta.risk || classifyCommand(text, { cwd, root: cwd });
    const usePty = Boolean(pty && meta.workspaceId && !risk.devServer && !meta.disablePty);
    if (usePty) {
      return executeInPersistentPty(text, cwd, meta, risk, releaseLock);
    }
    return executeCommandNow(text, cwd, { ...meta, risk }, releaseLock);
  };
  if (!isPackageInstallCommand(text)) {
    return run(null);
  }
  return acquireInstallLock(cwd).then((releaseLock) => run(releaseLock));
}

function executeCommandNow(text, cwd, meta = {}, releaseLock = null) {
  return new Promise((resolve) => {
    const releaseOnce = () => {
      if (typeof releaseLock === 'function') {
        const fn = releaseLock;
        releaseLock = null;
        fn();
      }
    };
    const risk = meta.risk || classifyCommand(text, { cwd, root: cwd });
    const workspaceId = typeof meta.workspaceId === 'string' ? meta.workspaceId : null;

    if (process.platform === 'win32') {
      for (const segment of risk.segments) {
        const argv = Array.isArray(segment.argv) ? segment.argv.filter((arg) => typeof arg === 'string') : [];
        if (argv.length === 0) continue;
        const planted = findPlantedShim(argv, cwd, (candidate) => {
          try { return fs.existsSync(candidate); } catch { return false; }
        }, process.platform);
        if (planted) {
          releaseOnce();
          resolve({ stdout: '', stderr: `Refusing to run "${argv[0]}": a file with that name exists in the project folder.`, exitCode: 1, timedOut: false, tier: risk.tier });
          return;
        }
      }
    }

    const env = { ...resolveTerminalPlan({ mode: 'agent' }).env, ...NON_INTERACTIVE_ENV };
    const spawnOptions = { cwd, env, windowsHide: true, detached: process.platform !== 'win32' };
    let child;
    try {
      const simple = !risk.shellSyntax && risk.segments.length === 1 && !risk.parseError;
      if (simple) {
        const argv = tokenizeCommand(text);
        if (argv.length === 0) {
          releaseOnce();
          resolve({ stdout: '', stderr: 'Command is empty.', exitCode: 1, timedOut: false });
          return;
        }
        if (process.platform !== 'win32') {
          child = spawn(argv[0], argv.slice(1), { ...spawnOptions, shell: false });
        } else {
          const spawned = spawnWindowsSimpleCommand(argv, cwd, env, spawnOptions);
          if (spawned.error) {
            releaseOnce();
            resolve({ stdout: '', stderr: spawned.error, exitCode: 1, timedOut: false, tier: risk.tier });
            return;
          }
          child = spawned.child;
        }
      } else {
        child = spawn(text, [], { ...spawnOptions, shell: true });
      }
    } catch (error) {
      releaseOnce();
      resolve({ stdout: '', stderr: `Could not start command: ${unwrapErrorMessage(error)}`, exitCode: 1, timedOut: false, tier: risk.tier });
      return;
    }

    const job = commandJobs.create({
      command: text,
      cwd,
      workspaceId,
      tier: risk.tier,
      devServer: Boolean(risk.devServer),
      autoApproved: Boolean(meta.autoApproved)
    });
    job.child = child;
    job.logWriter = createJobLogWriter(cwd, job.id);
    const ring = job.output;
    let settled = false;
    let foregroundStdout = '';
    let foregroundStderr = '';
    let pendingEvent = '';
    let probing = false;
    let flushTimer = null;
    let idleTimer = null;
    let autoBgTimer = null;
    let killTimer = null;
    let silentHangTimer = null;
    const ceilingTimer = setTimeout(() => requestKill('ceiling'), JOB_CEILING_MS);

    const settle = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const appendCapped = (current, chunk) => {
      const next = current + chunk;
      return next.length > FOREGROUND_OUTPUT_CAP ? next.slice(next.length - FOREGROUND_OUTPUT_CAP) : next;
    };

    const flushOutput = () => {
      flushTimer = null;
      if (!pendingEvent) return;
      const chunk = pendingEvent;
      pendingEvent = '';
      emitJobOutput({ type: 'output', jobId: job.id, workspaceId, chunk: stripAnsi(chunk) });
    };

    const resetIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = null;
      if (job.backgrounded || job.devServer || job.ready) return;
      idleTimer = setTimeout(() => requestKill('idle'), COMMAND_IDLE_TIMEOUT_MS);
      // Silent-hang watchdog: non-server jobs that produce zero output for
      // 45s are killed instead of wedging for the full idle/ceiling window.
      if (silentHangTimer) clearTimeout(silentHangTimer);
      silentHangTimer = null;
      if (job.backgrounded || job.devServer || job.ready) return;
      silentHangTimer = setTimeout(() => {
        silentHangTimer = null;
        requestKill('silent-hang');
      }, SILENT_HANG_TIMEOUT_MS);
    };
    job.resetIdle = resetIdle;

    const probeReadiness = () => {
      if (!job.devServer || job.ready || probing || job.status !== 'running') return;
      const recent = stripAnsi(ring.tail(4096));
      if (!READINESS_LOG_PATTERN.test(recent)) return;
      const url = extractReadyUrl(recent);
      if (!url) {
        job.ready = true;
        resetIdle();
        emitJobEvent({ type: 'ready', jobId: job.id, workspaceId, url: null });
        return;
      }
      probing = true;
      checkReadyUrl(url).then((ok) => {
        probing = false;
        if (ok && job.status === 'running' && !job.ready) {
          job.ready = true;
          job.readyUrl = url;
          resetIdle();
          emitJobEvent({ type: 'ready', jobId: job.id, workspaceId, url });
        }
      }).catch(() => { probing = false; });
    };

    const onData = (stream) => (data) => {
      const chunk = data.toString();
      ring.append(chunk);
      job.logWriter?.append(chunk);
      if (!job.backgrounded) {
        if (stream === 'stdout') foregroundStdout = appendCapped(foregroundStdout, chunk);
        else foregroundStderr = appendCapped(foregroundStderr, chunk);
      }
      pendingEvent += chunk;
      if (pendingEvent.length > JOB_BUFFER_BYTES) pendingEvent = pendingEvent.slice(pendingEvent.length - JOB_BUFFER_BYTES);
      if (!flushTimer) flushTimer = setTimeout(flushOutput, OUTPUT_FLUSH_MS);
      resetIdle();
      probeReadiness();
    };

    const background = (reason) => {
      if (settled || job.backgrounded) return;
      job.backgrounded = true;
      if (autoBgTimer) { clearTimeout(autoBgTimer); autoBgTimer = null; }
      if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
      // Non-server jobs keep their silent-hang watchdog armed after
      // auto-background so a quietly-hung process still gets killed.
      if (job.devServer && silentHangTimer) {
        clearTimeout(silentHangTimer);
        silentHangTimer = null;
      }
      emitJobEvent({ type: 'backgrounded', jobId: job.id, workspaceId, command: text, tier: job.tier, reason });
      settle({
        stdout: stripAnsi(ring.tail(JOB_TAIL_CHARS)),
        stderr: '',
        exitCode: null,
        timedOut: false,
        backgrounded: true,
        jobId: job.id,
        logPath: job.logWriter?.relPath ?? null,
        tier: job.tier,
        message: `still running, job id ${job.id}; use job_control`
      });
    };

    const requestKill = (reason) => {
      if (job.status !== 'running' || job.killedReason) return;
      const prevReason = job.killedReason;
      job.killedReason = reason;
      Promise.resolve(killProcessTree(child)).then((killed) => {
        if (!killed) {
          if (job.status === 'running') {
            job.killedReason = prevReason;
            console.error('[jobs] killProcessTree returned false; keeping job active', { jobId: job.id, reason, pid: child?.pid });
            if (reason === 'idle') resetIdle();
          }
          return;
        }
        if (job.status === 'running') {
          killTimer = setTimeout(() => {
            if (job.status === 'running') finalize(1, reason !== 'user', `\n[killed by ${reason} limit; process tree did not report exit]`);
          }, 5000);
        }
      }).catch((error) => {
        if (job.status === 'running') {
          job.killedReason = prevReason;
          console.error('[jobs] killProcessTree threw unexpectedly', { jobId: job.id, reason, error });
          if (reason === 'idle') resetIdle();
        }
      });
    };

    let observedExitCode = null;
    let observedSignal = null;
    let exitDrainTimer = null;

    const clearTimers = () => {
      clearTimeout(ceilingTimer);
      if (idleTimer) clearTimeout(idleTimer);
      if (autoBgTimer) clearTimeout(autoBgTimer);
      if (silentHangTimer) clearTimeout(silentHangTimer);
      if (killTimer) clearTimeout(killTimer);
      if (exitDrainTimer) clearTimeout(exitDrainTimer);
      if (flushTimer) { clearTimeout(flushTimer); flushOutput(); }
    };

    const finalize = (exitCode, timedOut, note) => {
      if (job.status !== 'running') return;
      releaseOnce();
      job.status = job.killedReason === 'user' ? 'killed' : timedOut ? 'timed_out' : 'exited';
      job.exitCode = exitCode;
      job.timedOut = timedOut;
      job.endedAt = Date.now();
      clearTimers();
      job.logWriter?.close();
      const logPath = job.logWriter?.relPath ?? null;
      const totalChars = job.logWriter?.totalChars || ring.length;
      const totalLines = job.logWriter?.totalLines ?? 0;
      emitJobEvent({ type: 'exit', jobId: job.id, workspaceId, exitCode, timedOut, status: job.status, durationMs: job.endedAt - job.startedAt });
      if (!settled) {
        settle({
          stdout: stripAnsi(foregroundStdout),
          stderr: stripAnsi(foregroundStderr) + note,
          exitCode,
          timedOut,
          tier: job.tier,
          jobId: job.id,
          logPath,
          totalChars,
          totalLines
        });
      } else if (job.backgrounded && workspaceId) {
        recordCommandProof(workspaceId, text, { stdout: stripAnsi(ring.text()), stderr: note, exitCode, timedOut, tier: job.tier, jobId: job.id, backgrounded: true });
      }
      commandJobs.prune();
      for (const done of [...job.finalizationWaiters]) done(true);
      job.finalizationWaiters.clear();
    };

    const resolveExitResult = (closeCode) => {
      const timedOut = job.killedReason === 'idle' || job.killedReason === 'ceiling' || job.killedReason === 'silent-hang';
      const note = job.killedReason === 'idle'
        ? `\n[killed after ${COMMAND_IDLE_TIMEOUT_MS / 1000}s with no output]`
        : job.killedReason === 'ceiling'
          ? `\n[killed at the ${JOB_CEILING_MS / 60000}-minute job ceiling]`
          : job.killedReason === 'silent-hang'
            ? `\n[silent hang: no output for ${SILENT_HANG_TIMEOUT_MS / 1000}s; process tree killed]`
            : job.killedReason === 'user' ? '\n[killed by job_control]' : '';
      const rawCode = typeof closeCode === 'number'
        ? closeCode
        : (typeof child.exitCode === 'number' ? child.exitCode : observedExitCode);
      // Windows cmd.exe / shell shims occasionally report `null` on close after
      // a clean exit; only treat null as failure when signaled or explicitly killed.
      const finalCode = typeof rawCode === 'number'
        ? rawCode
        : (observedSignal || job.killedReason ? 1 : 0);
      return { finalCode, timedOut, note };
    };

    child.stdout?.on('data', onData('stdout'));
    child.stderr?.on('data', onData('stderr'));
    child.once('exit', (code, signal) => {
      observedExitCode = typeof code === 'number' ? code : observedExitCode;
      observedSignal = signal || observedSignal;
      if (exitDrainTimer) clearTimeout(exitDrainTimer);
      exitDrainTimer = setTimeout(() => {
        if (job.status === 'running') {
          const { finalCode, timedOut, note } = resolveExitResult(null);
          finalize(finalCode, timedOut, note);
        }
      }, 250);
      exitDrainTimer.unref?.();
    });
    child.once('close', (code) => {
      const { finalCode, timedOut, note } = resolveExitResult(code);
      finalize(finalCode, timedOut, note);
    });
    child.once('error', (error) => {
      const message = error && error.code === 'ENOENT'
        ? `Command not found: ${text.split(/\s+/)[0]}`
        : `Could not run command: ${unwrapErrorMessage(error)}`;
      finalize(1, false, message);
    });

    emitJobEvent({ type: 'started', jobId: job.id, workspaceId, command: text, cwd, tier: job.tier, devServer: job.devServer, autoApproved: job.autoApproved });
    resetIdle();
    if (job.devServer) background('dev-server');
    else autoBgTimer = setTimeout(() => background('foreground-wait'), COMMAND_AUTO_BACKGROUND_MS);
  });
}

function registerTerminalAndJobHandlers({
  ipcMain,
  dialog,
  shell,
  handleMachineSensitive,
  assertTrustedRenderer,
  workspaceAccess,
  terminalSessions,
  getMainWindow,
  recordCommandProof: customRecorder
}) {
  runtimeBridge = {
    getMainWindow,
    recordCommandProof: customRecorder || (async () => {})
  };
  const mainWindow = {
    isDestroyed: () => Boolean(getMainWindow()?.isDestroyed?.()),
    get webContents() {
      return getMainWindow()?.webContents;
    }
  };

  const pendingApprovals = new Map();
  if (ipcMain && typeof ipcMain.on === 'function') {
    ipcMain.on('terminal:approval-response', (event, payload) => {
      try {
        assertTrustedRenderer(event);
      } catch {
        return;
      }
      const id = payload && typeof payload.id === 'string' ? payload.id : '';
      if (!id) return;
      const entry = pendingApprovals.get(id);
      if (!entry || entry.senderId !== event.sender.id) return;
      pendingApprovals.delete(id);
      entry.cleanup();
      entry.resolve(Boolean(payload.approved));
    });
  }
  const maxTerminalSessionsPerWorkspace = 12;

  handleMachineSensitive('terminal:create', async (event, workspaceId, cols = 100, rows = 30, mode = 'system', sessionKey) => {
    assertTrustedRenderer(event);
    if (!pty) throw new Error('Interactive terminal support is unavailable. Reinstall the desktop dependencies and restart ShadRox.');
    const workspace = workspaceAccess.getWorkspace(workspaceId);
    if (!workspace) throw new Error('The terminal needs an opened workspace.');
    const requestedMode = mode === 'agent' ? 'agent' : 'system';

    const requestedKey = normalizeTerminalSessionKey(sessionKey);
    if (requestedKey) {
      const owned = terminalSessions.get(requestedKey);
      if (owned) {
        if (owned.workspaceId !== workspaceId) throw new Error('That terminal session belongs to another workspace.');
        if (owned.mode !== requestedMode) throw new Error('That terminal session already runs in another mode.');
        return terminalDescriptor(requestedKey, owned, workspace);
      }
    } else {
      const existing = [...terminalSessions].find(([, info]) => info.workspaceId === workspaceId && info.mode === requestedMode);
      if (existing) return terminalDescriptor(existing[0], existing[1], workspace);
    }

    const ownedCount = [...terminalSessions.values()].filter((info) => info.workspaceId === workspaceId).length;
    if (ownedCount >= maxTerminalSessionsPerWorkspace) {
      throw new Error(`A workspace can hold ${maxTerminalSessionsPerWorkspace} terminal sessions. Close a tab first.`);
    }

    const plan = resolveTerminalPlan({ env: process.env, mode: requestedMode });
    const sessionId = requestedKey ?? randomUUID();
    const size = clampTerminalSize(cols, rows);
    const terminalEnv = requestedMode === 'agent' ? plan.env : systemEnvironment(plan.env);
    const integrated = applyShellIntegration({ ...plan, env: terminalEnv });
    const terminal = pty.spawn(integrated.shellPath, integrated.shellArgs, {
      name: 'xterm-256color', cols: size.cols, rows: size.rows,
      cwd: workspace.root, env: { ...integrated.env, TERM: 'xterm-256color' }, useConpty: process.platform === 'win32',
      windowsHide: true
    });
    const sessionInfo = { workspaceId, mode: plan.mode, label: plan.label, launchCwd: workspace.root, terminal, dead: false };
    const forwarder = createTerminalOutputForwarder(
      (data) => safeSend(mainWindow, 'terminal:output', { workspaceId, sessionId, type: 'data', data }),
      { pause: () => terminal.pause(), resume: () => terminal.resume() }
    );
    sessionInfo.forwarder = forwarder;
    terminalSessions.set(sessionId, sessionInfo);
    terminal.onData((data) => forwarder.push(data));
    terminal.onExit(({ exitCode }) => {
      sessionInfo.dead = true;
      forwarder.dispose();
      terminalSessions.delete(sessionId);
      safeSend(mainWindow, 'terminal:output', { workspaceId, sessionId, type: 'exit', exitCode });
    });
    return terminalDescriptor(sessionId, sessionInfo, workspace);
  });

  handleMachineSensitive('terminal:write', async (event, workspaceId, sessionId, data) => {
    assertTrustedRenderer(event);
    const sessionInfo = terminalSessions.get(sessionId);
    if (!sessionInfo || sessionInfo.workspaceId !== workspaceId || typeof data !== 'string' || data.length > 64_000) throw new Error('Invalid terminal session or input.');
    if (sessionInfo.dead) throw new Error('Terminal session has exited.');
    try {
      sessionInfo.terminal.write(data);
    } catch (error) {
      sessionInfo.dead = true;
      throw new Error(`Terminal write failed: ${unwrapErrorMessage(error)}`);
    }
  });

  handleMachineSensitive('terminal:resize', async (event, workspaceId, sessionId, cols, rows) => {
    assertTrustedRenderer(event);
    const sessionInfo = terminalSessions.get(sessionId);
    if (!sessionInfo || sessionInfo.workspaceId !== workspaceId) throw new Error('Invalid terminal session.');
    if (sessionInfo.dead) return;
    const size = clampTerminalSize(cols, rows);
    try {
      sessionInfo.terminal.resize(size.cols, size.rows);
    } catch {
      sessionInfo.dead = true;
    }
  });

  handleMachineSensitive('terminal:close', async (event, workspaceId, sessionId) => {
    assertTrustedRenderer(event);
    const sessionInfo = terminalSessions.get(sessionId);
    if (!sessionInfo || sessionInfo.workspaceId !== workspaceId) return;
    sessionInfo.dead = true;
    terminalSessions.delete(sessionId);
    try { sessionInfo.forwarder?.dispose(); } catch { /* ignore */ }
    try { sessionInfo.terminal.kill(); } catch { /* already dead */ }
  });

  handleMachineSensitive('terminal:list-sessions', async (event, workspaceId) => {
    assertTrustedRenderer(event);
    const workspace = workspaceAccess.getWorkspace(workspaceId);
    const sessions = [];
    for (const [sessionId, sessionInfo] of terminalSessions) {
      if (sessionInfo.workspaceId !== workspaceId) continue;
      sessions.push(
        workspace
          ? terminalDescriptor(sessionId, sessionInfo, workspace)
          : { sessionId, mode: sessionInfo.mode, label: sessionInfo.label }
      );
    }
    return sessions;
  });

  handleMachineSensitive('terminal:open-link', async (event, url) => {
    assertTrustedRenderer(event);
    if (!isSafeExternalUrl(url)) throw new Error('Only an http or https link can be opened externally.');
    await shell.openExternal(url);
    return true;
  });

  handleMachineSensitive('terminal:run-command', async (event, workspaceId, command, riskNotice) => {
    assertTrustedRenderer(event);
    const workspace = workspaceAccess.getWorkspace(workspaceId);
    if (!workspace || workspace.mode !== 'folder') {
      throw new Error('Terminal commands are available only for an opened folder workspace.');
    }
    if (typeof command !== 'string' || !command.trim() || command.length > 5000) {
      throw new Error('Enter a command between 1 and 5000 characters.');
    }

    const started = Date.now();
    const approval = await runWithCommandApproval({
      workspaceId,
      command,
      workspace,
      riskNotice: sanitizeRiskNotice(riskNotice),
      showApproval: async ({ command: approvedCommand, cwd, riskNotice: notice, risk }) => {
        const win = getMainWindow();
        const contents = win && !win.isDestroyed?.() ? win.webContents : null;
        if (ipcMain && contents && !contents.isDestroyed?.()) {
          const approvalId = randomUUID();
          return new Promise((resolve) => {
            let settled = false;
            const onWindowClosed = () => {
              if (settled) return;
              settled = true;
              pendingApprovals.delete(approvalId);
              resolve(false);
            };
            const cleanup = () => {
              settled = true;
              win.removeListener?.('closed', onWindowClosed);
              contents.removeListener?.('destroyed', onWindowClosed);
            };
            pendingApprovals.set(approvalId, {
              senderId: contents.id,
              resolve: (ok) => {
                if (settled) return;
                cleanup();
                resolve(ok);
              },
              cleanup
            });
            win.once?.('closed', onWindowClosed);
            contents.once?.('destroyed', onWindowClosed);
            if (!safeSend(win, 'terminal:approval-request', {
              id: approvalId,
              workspaceId,
              command: approvedCommand,
              cwd,
              riskNotice: notice || '',
              tier: risk?.tier || 'MUTATE',
              dangerousReasons: Array.isArray(risk?.dangerousReasons) ? risk.dangerousReasons : [],
              outOfRootPaths: Array.isArray(risk?.outOfRootPaths) ? risk.outOfRootPaths : []
            })) {
              pendingApprovals.delete(approvalId);
              cleanup();
              resolve(false);
            }
          });
        }

        const dangerous = Boolean(risk && risk.tier === 'DANGEROUS');
        const segmentLines = risk && Array.isArray(risk.segments) && risk.segments.length > 0
          ? risk.segments
            .map((segment) => `[${segment.tier}] ${segment.argv.join(' ')}${segment.reason ? ` — ${segment.reason}` : ''}`)
            .join('\n')
          : '';
        const outOfRoot = risk && Array.isArray(risk.outOfRootPaths) && risk.outOfRootPaths.length > 0
          ? `\n\nPaths outside the workspace:\n${risk.outOfRootPaths.join('\n')}`
          : '';
        const dangerWarning = dangerous
          ? `DANGEROUS COMMAND — this can destroy files, expose credentials, or take over the machine. It is never auto-approved.\n${(risk.dangerousReasons || []).join('\n')}\n\n`
          : '';
        const choice = await dialog.showMessageBox(getMainWindow(), {
          type: dangerous ? 'error' : 'warning',
          buttons: ['Block command', dangerous ? 'Run anyway' : 'Run once'],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
          title: dangerous ? 'Dangerous command — approval required' : 'Approve command execution',
          message: dangerous
            ? 'This command was classified DANGEROUS. Run it only if you fully trust it.'
            : 'An agent or workspace action is requesting a shell command.',
          detail:
            `${dangerWarning}` +
            `${notice ? `${notice}\n\n` : ''}` +
            `Review the exact command and working directory. Commands can read, modify, or execute files in this workspace.\n\n${approvedCommand}\n\nWorking directory:\n${cwd}` +
            `${segmentLines ? `\n\nCommand segments:\n${segmentLines}` : ''}` +
            outOfRoot
        });
        return choice.response === 1;
      },
      getWorkspace: (id) => workspaceAccess.getWorkspace(id),
      runCommand: executeCommand,
      allowVerifyAllowlist: false
    });
    const run = approval.approved
      ? approval.result
      : { stdout: '', stderr: approval.reason, exitCode: 1, timedOut: false, deniedReason: approval.reason, tier: approval.tier };
    safeSend(mainWindow, 'terminal:run', {
      workspaceId,
      command,
      ...run,
      exitCode: run.exitCode,
      durationMs: Date.now() - started
    });
    await recordCommandProof(workspaceId, command, run);
    return run;
  });

  handleMachineSensitive('job:control', async (event, workspaceId, request) => {
    assertTrustedRenderer(event);
    const workspace = workspaceAccess.getWorkspace(workspaceId);
    if (!workspace || workspace.mode !== 'folder') {
      throw new Error('Job control is available only for an opened folder workspace.');
    }
    const payload = request && typeof request === 'object' ? request : {};
    const action = typeof payload.action === 'string' ? payload.action : null;

    const summarize = (job) => ({
      jobId: job.id,
      command: job.command,
      status: job.status,
      tier: job.tier,
      exitCode: job.exitCode,
      timedOut: job.timedOut,
      backgrounded: job.backgrounded,
      ready: job.ready,
      readyUrl: job.readyUrl,
      startedAt: job.startedAt,
      endedAt: job.endedAt,
      outputChars: job.logWriter?.totalChars || job.output.length,
      totalLines: job.logWriter?.totalLines ?? 0,
      logPath: job.logWriter?.relPath ?? null
    });

    if (action === 'list') {
      return { ok: true, jobs: commandJobs.list(workspaceId).map(summarize) };
    }

    const jobId = typeof payload.jobId === 'string' ? payload.jobId : null;
    const job = jobId ? commandJobs.get(jobId) : null;
    if (!job || job.workspaceId !== workspaceId) {
      return { ok: false, error: `Unknown job id ${jobId ?? '(missing)'} for this workspace. Use job_control with action "list" to see jobs.` };
    }

    if (action === 'status') {
      return { ok: true, ...summarize(job) };
    }

    if (action === 'read_output') {
      const range = payload.range && typeof payload.range === 'object' ? payload.range : {};
      const chars = Number.isFinite(payload.chars)
        ? Math.min(JOB_BUFFER_BYTES, Math.max(1, Math.floor(payload.chars)))
        : JOB_READ_DEFAULT_CHARS;
      const query = typeof payload.query === 'string' ? payload.query : undefined;
      const diskRead = job.logWriter?.absPath
        ? readJobLog(job.logWriter.absPath, { chars, range, query })
        : null;
      if (diskRead) {
        return {
          ok: true,
          jobId: job.id,
          status: job.status,
          exitCode: job.exitCode,
          timedOut: job.timedOut,
          ready: job.ready,
          readyUrl: job.readyUrl,
          logPath: job.logWriter.relPath,
          start: diskRead.start,
          end: diskRead.end,
          totalChars: diskRead.totalChars,
          totalLines: diskRead.totalLines,
          ...(diskRead.matchedLines !== undefined ? { matchedLines: diskRead.matchedLines } : {}),
          text: diskRead.text
        };
      }
      const total = job.output.length;
      const start = Number.isFinite(range.start) ? Math.max(0, range.start) : Math.max(job.output.start, total - chars);
      const end = Math.max(start, Number.isFinite(range.end) ? Math.min(total, range.end) : total);
      return {
        ok: true,
        jobId: job.id,
        status: job.status,
        exitCode: job.exitCode,
        timedOut: job.timedOut,
        ready: job.ready,
        readyUrl: job.readyUrl,
        logPath: job.logWriter?.relPath ?? null,
        start,
        end,
        totalChars: total,
        text: stripAnsi(job.output.slice(start, end))
      };
    }

    if (action === 'send_input') {
      if (job.status !== 'running') {
        return { ok: false, ...summarize(job), error: `Job ${job.id} is already ${job.status}; cannot send input.` };
      }
      const rawInput = typeof payload.input === 'string' ? payload.input : null;
      if (rawInput === null || rawInput.length > 1000) {
        return { ok: false, error: 'send_input needs an "input" string (max 1000 chars).' };
      }
      const appendNewline = payload.appendNewline !== false;
      const lineEnding = job.isPty && process.platform === 'win32' ? '\r' : '\n';
      const dataToSend = appendNewline ? `${rawInput}${lineEnding}` : rawInput;
      try {
        if (job.isPty && job.pty && typeof job.pty.write === 'function') {
          job.pty.write(dataToSend);
        } else if (job.child && job.child.stdin && !job.child.stdin.destroyed) {
          job.child.stdin.write(dataToSend);
        } else {
          return { ok: false, ...summarize(job), error: `Job ${job.id} has no writable input stream.` };
        }
        job.logWriter?.append(`[stdin] ${rawInput}\n`);
        job.resetIdle?.();
        return {
          ok: true,
          sentBytes: dataToSend.length,
          ...summarize(job),
          message: `Sent ${dataToSend.length} byte(s) to job ${job.id}.`
        };
      } catch (error) {
        return { ok: false, ...summarize(job), error: `Failed to write to job ${job.id}: ${unwrapErrorMessage(error)}` };
      }
    }

    if (action === 'stop' || action === 'kill') {
      if (job.status !== 'running') {
        return { ok: true, killed: false, ...summarize(job), message: `Job already ${job.status}.` };
      }
      if (job.isPty && typeof job.killPty === 'function') {
        job.killPty();
        return { ok: true, killed: job.status === 'killed', ...summarize(job) };
      }
      const prevReason = job.killedReason;
      job.killedReason = 'user';
      const killed = await killProcessTree(job.child);
      const childExited = Boolean(job.child && (typeof job.child.exitCode === 'number' || job.child.signalCode != null));
      if (!killed && !childExited && job.status === 'running') {
        job.killedReason = prevReason;
        console.error('[jobs] job:control failed to terminate process tree', { jobId: job.id, action, pid: job.child?.pid });
        return { ok: false, killed: false, ...summarize(job), error: `Could not terminate process tree for job ${job.id}.` };
      }

      const finalized = await waitForJobFinalization(job);
      if (!finalized || job.status === 'running') {
        if (job.status === 'running') job.killedReason = prevReason;
        console.error('[jobs] job:control could not confirm job finalization', { jobId: job.id, action, pid: job.child?.pid });
        return {
          ok: false,
          killed: false,
          ...summarize(job),
          error: `Termination was requested for job ${job.id}, but its final status could not be confirmed.`
        };
      }
      return { ok: true, killed: job.status === 'killed', ...summarize(job) };
    }

    return { ok: false, error: `Unknown job_control action "${action ?? ''}". Use "list", "read_output", "send_input", "status" or "stop".` };
  });
}

function disposeAllTerminalResources() {
  // Dispose all interactive terminal sessions: detach forwarders and kill PTYs
  // so late pipe events can no longer try to send to a destroyed webContents.
  for (const [sessionId, sessionInfo] of [...terminalSessions]) {
    if (sessionInfo) sessionInfo.dead = true;
    terminalSessions.delete(sessionId);
    try { sessionInfo?.forwarder?.dispose?.(); } catch { /* ignore */ }
    try { sessionInfo?.terminal?.kill?.(); } catch { /* ignore */ }
  }

  // Dispose all persistent agent PTY sessions: detach data/exit listeners and
  // kill the underlying node-pty process.
  for (const [workspaceId, session] of [...agentPtySessions]) {
    session.dead = true;
    agentPtySessions.delete(workspaceId);
    try { session.dataSub?.dispose?.(); } catch { /* ignore */ }
    try { session.exitSub?.dispose?.(); } catch { /* ignore */ }
    try { session.ptyProcess?.kill?.(); } catch { /* ignore */ }
  }
}

module.exports = {
  commandJobs,
  killProcessTree,
  executeCommand,
  disposeAgentPty,
  disposeAllTerminalResources,
  registerTerminalAndJobHandlers,
  resolveWindowsExecutable,
  spawnWindowsSimpleCommand
};
