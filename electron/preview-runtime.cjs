const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const { createServer: createNetServer } = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { unwrapErrorMessage } = require('./error-utils.cjs');
const { acquireInstallLock } = require('./install-lock.cjs');

const PACKAGE_MANAGERS = {
  npm: { command: 'npm', installArgs: ['install', '--no-audit', '--no-fund'] },
  pnpm: { command: 'pnpm', installArgs: ['install'] },
  yarn: { command: 'yarn', installArgs: ['install'] },
  bun: { command: 'bun', installArgs: ['install'] }
};

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

/**
 * A lockfile only records what the project was installed with; it says nothing
 * about whether that manager exists on this machine. Preview used to trust the
 * lockfile and then die with `'bun.cmd' is not recognized`, so every candidate
 * is now checked against PATH and falls back to the next one.
 */
function isCommandAvailable(command) {
  const entries = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const extensions = process.platform === 'win32'
    ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
    : [''];
  return entries.some((directory) =>
    extensions.some((extension) => require('node:fs').existsSync(path.join(directory, command + extension)))
  );
}

/**
 * Resolve a runtime command to an absolute executable from PATH only, never
 * from the workspace or the process cwd. Windows' CreateProcess searches the
 * current directory first, so spawning bare "python" inside an opened folder
 * could run a workspace-planted python.exe before the real interpreter. PATH
 * entries that point inside the workspace are skipped for the same reason.
 * The one intentional exception is a Maven wrapper (mvnw), which is project
 * code by design and only resolves inside the selected project directory.
 */
function resolveExecutable(command, { root = null, cwd = null } = {}) {
  const fsSync = require('node:fs');
  const extensions = process.platform === 'win32'
    ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
    : [''];
  const directories = (process.env.PATH || '').split(path.delimiter).filter(Boolean);

  for (const directory of directories) {
    const resolvedDirectory = path.resolve(directory);
    if (root && isInsideDirectory(root, resolvedDirectory)) continue;
    for (const extension of extensions) {
      const candidate = path.join(resolvedDirectory, command + extension);
      try {
        if (fsSync.statSync(candidate).isFile()) return candidate;
      } catch {
        // Not present in this PATH entry.
      }
    }
  }

  if (/^mvnw(?:\.cmd)?$/i.test(command) && cwd) {
    const names = process.platform === 'win32' ? ['mvnw.cmd', 'mvnw.bat'] : ['mvnw'];
    for (const name of names) {
      const candidate = path.join(cwd, name);
      if (root && !isInsideDirectory(root, candidate)) continue;
      try {
        if (fsSync.statSync(candidate).isFile()) return candidate;
      } catch {
        // No wrapper in the selected project.
      }
    }
  }

  return null;
}

function getPackageManager(manifest, root, isAvailable = isCommandAvailable) {
  const declared = typeof manifest.packageManager === 'string'
    ? manifest.packageManager.split('@')[0]
    : '';
  if (PACKAGE_MANAGERS[declared] && isAvailable(declared)) return declared;
  const fsSync = require('node:fs');
  if (fsSync.existsSync(path.join(root, 'pnpm-lock.yaml')) && isAvailable('pnpm')) return 'pnpm';
  if (fsSync.existsSync(path.join(root, 'yarn.lock')) && isAvailable('yarn')) return 'yarn';
  if ((fsSync.existsSync(path.join(root, 'bun.lockb')) ||
      fsSync.existsSync(path.join(root, 'bun.lock'))) && isAvailable('bun')) return 'bun';
  // The existing node_modules store is the strongest signal of which manager can
  // safely operate on it. npm's arborist crashes (#resolveLinks null,
  // "isDescendantOf") when it rebuilds the ideal tree over a pnpm/bun symlink
  // store, so prefer the manager that built the store even when the lockfile
  // names a different (uninstalled) one.
  const layout = nodeModulesManager(root);
  if (layout && isAvailable(layout)) return layout;
  return 'npm';
}

/** Which manager built the existing node_modules store, read from its layout. */
function nodeModulesManager(root) {
  const fsSync = require('node:fs');
  if (fsSync.existsSync(path.join(root, 'node_modules', '.pnpm'))) return 'pnpm';
  if (fsSync.existsSync(path.join(root, 'node_modules', '.bun'))) return 'bun';
  return null;
}

function lockfileManager(root) {
  const fs = require('node:fs');
  if (fs.existsSync(path.join(root, 'pnpm-lock.yaml'))) return 'pnpm';
  if (fs.existsSync(path.join(root, 'yarn.lock'))) return 'yarn';
  if (fs.existsSync(path.join(root, 'bun.lockb')) || fs.existsSync(path.join(root, 'bun.lock'))) return 'bun';
  return null;
}

// Installing with a manager foreign to the lockfile rewrites the dependency
// tree and can fail on peer resolution the lockfile never had; keep the
// fallback non-polluting and say so in the console instead of silently npm-ing
// a bun/pnpm project.
function installArgsFor(manager, root) {
  const foreign = lockfileManager(root);
  if (!foreign || foreign === manager) {
    return { args: PACKAGE_MANAGERS[manager].installArgs, notice: null };
  }
  const notice = `${foreign} lockfile found but ${foreign} is not installed; ${manager} will install without writing a lockfile. Install ${foreign} for an exact reproduction.`;
  if (manager === 'npm') {
    return { args: ['install', '--no-audit', '--no-fund', '--no-package-lock', '--legacy-peer-deps'], notice };
  }
  return { args: PACKAGE_MANAGERS[manager].installArgs, notice };
}

function getPreviewScript(manifest) {
  const scripts = manifest && typeof manifest.scripts === 'object' && manifest.scripts;
  if (!scripts) return null;
  for (const name of ['dev', 'start', 'preview', 'serve']) {
    if (typeof scripts[name] === 'string' && scripts[name].trim()) {
      return { name, command: scripts[name] };
    }
  }
  return null;
}

async function findMissingDependencies(manifest, root) {
  const safeManifest = manifest && typeof manifest === 'object' ? manifest : {};
  const dependencies = Object.keys({
    ...(safeManifest.dependencies && typeof safeManifest.dependencies === 'object' ? safeManifest.dependencies : {}),
    ...(safeManifest.devDependencies && typeof safeManifest.devDependencies === 'object' ? safeManifest.devDependencies : {}),
    ...(safeManifest.optionalDependencies && typeof safeManifest.optionalDependencies === 'object' ? safeManifest.optionalDependencies : {})
  });
  const missing = [];
  for (const dependency of dependencies) {
    const packagePath = path.join(root, 'node_modules', ...dependency.split('/'));
    if (!await fs.access(packagePath).then(() => true, () => false)) missing.push(dependency);
  }
  return missing;
}

async function findPreviewProjects(root) {
  const realRoot = await fs.realpath(root);
  const ignored = new Set(['.git', 'node_modules', 'dist', 'build', '.next', 'out', 'coverage', '.cache', '.turbo', '.vercel', 'vendor']);
  const queue = [{ directory: realRoot, depth: 0 }];
  const candidates = [];
  let visited = 0;
  while (queue.length > 0 && visited < 5000) {
    const current = queue.shift();
    let contents;
    try {
      contents = await fs.readFile(path.join(current.directory, 'package.json'), 'utf8');
      const manifest = JSON.parse(contents);
      const script = getPreviewScript(manifest);
      if (script) {
        candidates.push({
          root: current.directory,
          relativePath: path.relative(realRoot, current.directory).split(path.sep).join('/') || '.',
          manifest,
          manifestHash: createHash('sha256').update(contents).digest('hex'),
          script,
          packageManager: getPackageManager(manifest, current.directory)
        });
      }
    } catch {
      // A malformed manifest is not a runnable candidate; keep scanning subfolders.
    }
    if (current.depth >= 10) continue;
    let entries;
    try {
      entries = await fs.readdir(current.directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.') || ignored.has(entry.name)) continue;
      visited += 1;
      const directory = path.join(current.directory, entry.name);
      queue.push({ directory, depth: current.depth + 1 });
    }
  }
  if (queue.length > 0) throw new Error('Project detection reached its directory scan limit. Open the intended project subfolder directly.');
  return candidates.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

async function findStaticPreviewProjects(root) {
  const realRoot = await fs.realpath(root);
  const ignored = new Set(['.git', 'node_modules', 'coverage', '.cache', '.turbo', '.vercel', 'vendor']);
  const queue = [{ directory: realRoot, depth: 0 }];
  const candidates = [];
  let visited = 0;
  while (queue.length > 0 && visited < 5000) {
    const current = queue.shift();
    try {
      const entries = await fs.readdir(current.directory, { withFileTypes: true });
      if (entries.some((entry) => entry.isFile() && entry.name.toLowerCase() === 'index.html')) {
        candidates.push({
          root: current.directory,
          relativePath: path.relative(realRoot, current.directory).split(path.sep).join('/') || '.',
          kind: 'static'
        });
      }
      if (current.depth >= 10) continue;
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.') || ignored.has(entry.name)) continue;
        visited += 1;
        queue.push({ directory: path.join(current.directory, entry.name), depth: current.depth + 1 });
      }
    } catch {
      // Unreadable folders do not prevent scanning the rest of the workspace.
    }
  }
  if (queue.length > 0) throw new Error('Static project detection reached its directory scan limit. Open the intended project subfolder directly.');
  return candidates.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

async function findPreviewProject(root) {
  const candidates = await findPreviewProjects(root);
  const rootProject = candidates.find((candidate) => candidate.relativePath === '.');
  if (rootProject) return rootProject;
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) {
    throw new Error('More than one runnable package.json was found. Select a project folder to choose its preview root.');
  }
  throw new Error('No runnable package.json found. Add a "dev", "start", "preview", or "serve" script to run this project locally.');
}

function getRunArgs(manager, script, scriptCommand, portOverride) {
  const args = manager === 'yarn' ? ['run', script.name] : ['run', script.name];
  const command = scriptCommand.toLowerCase();
  const isNext = /\bnext\b/.test(command);
  const extra = [];
  if (/\b(vite|astro|nuxt|angular|webpack-dev-server|webpack|parcel)\b/.test(command)) {
    extra.push('--host', '127.0.0.1');
  }
  // Next.js deliberately gets no --hostname: bound to its own default it serves
  // the HMR websocket from the same origin the pane loads, so hot reload keeps
  // working in preview instead of being blocked as a cross-origin request.
  if (portOverride && getPortOverrideStrategy(scriptCommand) === 'flag') {
    if (isNext) {
      // Next.js 16 treats `-p` after a `--` separator as a project directory
      // ("Invalid project directory provided: ...\-p"), so the port flag must be
      // appended WITHOUT the `--` shim. Other managers/CLIs keep the separator.
      args.push('-p', String(portOverride));
      if (extra.length > 0) args.push('--', ...extra);
      return args;
    }
    extra.push('--port', String(portOverride));
  }
  // Appended last so it wins over the port the script pins for itself, but
  // only for CLIs that parse the flag; `node server.js --port 4000` would just
  // add ignored argv entries while the PORT env override below does the work.
  if (extra.length > 0) args.push('--', ...extra);
  return args;
}

/** The port a dev script pins for itself, or null when it picks its own. */
function getScriptPort(scriptCommand) {
  const text = String(scriptCommand ?? '');
  const env = text.match(/\bPORT=(\d{2,5})\b/i);
  if (env) return Number(env[1]);
  const flag = text.match(/(?:^|\s)(?:-p|--port)[= ]?(\d{2,5})(?=\s|$)/);
  return flag ? Number(flag[1]) : null;
}

/** The port a framework binds when its script pins none. */
const FRAMEWORK_DEFAULT_PORTS = [
  [/\bnext\b/, 3000],
  [/\bnuxt\b/, 3000],
  [/\bvite\b/, 5173],
  [/\bastro\b/, 4321],
  [/\bangular|\bng serve\b/, 4200],
  [/\bwebpack-dev-server\b/, 8080],
  [/\bparcel\b/, 1234]
];

function getFrameworkDefaultPort(scriptCommand) {
  const text = String(scriptCommand ?? '').toLowerCase();
  for (const [pattern, port] of FRAMEWORK_DEFAULT_PORTS) {
    if (pattern.test(text)) return port;
  }
  return null;
}

/**
 * How a busy port can be moved off the intended one: 'flag' CLIs accept a
 * trailing `--port`, 'env' scripts follow the PORT convention, and null means
 * the command pins its port in a way ShadRox cannot override — an inline
 * `PORT=NN` assignment re-sets the port after the child environment we pass,
 * and unknown runners may ignore both. A conflict with null must surface to
 * the user instead of spawning a server doomed to EADDRINUSE.
 */
function getPortOverrideStrategy(scriptCommand) {
  const text = String(scriptCommand ?? '').toLowerCase();
  if (/\b(vite|next|astro|nuxt|webpack-dev-server|webpack|parcel|ng|angular)\b/.test(text)) return 'flag';
  if (/\bport=\d+/.test(text)) return null;
  if (/^\s*(?:node|nodemon|tsx|ts-node|deno|bun|npx)\b/.test(text) || /\b(?:react-scripts|serve)\b/.test(text)) return 'env';
  return null;
}

function portOfUrl(url) {
  try {
    const parsed = new URL(url);
    return Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80);
  } catch {
    return null;
  }
}

function portConflictError(port, holderId) {
  const heldBy = holderId ? 'another ShadRox preview' : 'another local application';
  const fix = holderId ? 'Stop that preview' : 'Close the other application';
  const error = new Error(
    `Port ${port} is already in use by ${heldBy}, and this project's dev script pins that port ` +
    `in a way ShadRox cannot override. ${fix} or change the project's port, then start the preview again.`
  );
  error.code = 'PREVIEW_PORT_CONFLICT';
  error.port = port;
  return error;
}

/** Ask the OS for a port nothing is holding, used when every common port is busy. */
function findFreePort() {
  return new Promise((resolve) => {
    const probe = createNetServer();
    probe.once('error', () => resolve(null));
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => resolve(typeof address === 'object' && address ? address.port : null));
    });
  });
}

/**
 * True when 127.0.0.1:<port> cannot be bound. A bind check rather than an HTTP
 * probe: a listener that answers nothing still blocks the port.
 */
function isPortBusy(port) {
  return new Promise((resolve) => {
    const probe = createNetServer();
    probe.once('error', (error) => resolve(error?.code === 'EADDRINUSE' || error?.code === 'EACCES'));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(false)));
  });
}

function parsePreviewUrl(text) {
  const matches = text.match(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|\[::\]):\d+(?:\/[^\s]*)?/gi);
  if (!matches || matches.length === 0) return null;
  // Keep the host the server printed: Next.js treats 127.0.0.1 as a foreign
  // origin and silently blocks its own HMR websocket, so a rewritten URL made
  // hot reload dead in the preview pane.
  return matches[matches.length - 1]
    .replace('0.0.0.0', '127.0.0.1')
    .replace('[::1]', '127.0.0.1')
    .replace('[::]', '127.0.0.1')
    .replace(/[),.;]+$/, '');
}

const COMMON_DEV_PORTS = [3000, 3001, 3002, 4173, 4174, 4200, 4321, 5000, 5173, 5174, 8000, 8001, 8080, 8081, 9000];

async function findAvailableDevPort(excludedPorts = new Set(), isBusy = isPortBusy) {
  for (const port of COMMON_DEV_PORTS) {
    if (excludedPorts.has(port) || await isBusy(port)) continue;
    return port;
  }
  return findFreePort();
}

/**
 * Vite's relocation rule: walk upward port-by-port from the occupied one
 * until a bind check passes, instead of jumping to an unrelated common port.
 * Bounded to 50 probes, then falls back to the common dev-port list and an
 * OS-allocated ephemeral port.
 */
async function findNextFreeDevPort(startPort, { excludedPorts = new Set(), maxAttempts = 50, isBusy = isPortBusy } = {}) {
  for (let offset = 1; offset <= maxAttempts; offset++) {
    const port = startPort + offset;
    if (port > 65535) break;
    if (excludedPorts.has(port)) continue;
    if (!await isBusy(port)) return port;
  }
  return findAvailableDevPort(new Set([...excludedPorts, startPort]), isBusy);
}

async function findExistingNextDevServer(output, root) {
  const cleanOutput = output.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');
  const legacyLockNotice = /another next dev server is already running/i.test(cleanOutput);
  const modernLockNotice = /you can access (?:the )?existing server at/i.test(cleanOutput);
  if (!legacyLockNotice && !modernLockNotice) return null;

  const directory = cleanOutput.match(/\bDir:\s*(.+?)(?:\s+-\s+Log:|\r?\n|$)/i)?.[1]?.trim();
  const url = parsePreviewUrl(cleanOutput);
  if (!url) return null;

  if (directory) {
    const [serverRoot, projectRoot] = await Promise.all([
      fs.realpath(directory).catch(() => null),
      fs.realpath(root).catch(() => null)
    ]);
    if (!serverRoot || !projectRoot) return null;

    const normalize = (value) => path.resolve(value).replace(/[\\/]+$/, '');
    const sameRoot = process.platform === 'win32'
      ? normalize(serverRoot).toLowerCase() === normalize(projectRoot).toLowerCase()
      : normalize(serverRoot) === normalize(projectRoot);
    return sameRoot ? url : null;
  }

  if (!modernLockNotice) return null;

  try {
    const lock = JSON.parse(await fs.readFile(path.join(root, '.next', 'dev', 'lock'), 'utf8'));
    if (!Number.isSafeInteger(lock.pid) || lock.pid <= 0 ||
      !Number.isInteger(lock.port) || lock.port < 1 || lock.port > 65535 ||
      !isProcessAlive(lock.pid)) {
      return null;
    }

    const lockUrl = new URL(lock.appUrl);
    const reportedUrl = new URL(url);
    const loopbackHosts = new Set(['127.0.0.1', 'localhost', '0.0.0.0', '::1', '[::1]']);
    if (
      !['http:', 'https:'].includes(lockUrl.protocol) ||
      !loopbackHosts.has(lockUrl.hostname) ||
      Number(lockUrl.port) !== lock.port ||
      Number(reportedUrl.port) !== lock.port
    ) {
      return null;
    }
    return lockUrl.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

/**
 * Dev servers ShadRox spawned are remembered in a JSON file so a *next*
 * session can clean them up. `before-quit` stops previews on a normal exit,
 * but a force-killed app leaves `npm run dev` trees behind holding the port;
 * the pane then points at a dead server after relaunch. PIDs only, resolved
 * against the same project root, so foreign servers are never touched.
 */
function readOrphanEntries(orphansFile) {
  if (!orphansFile) return [];
  try {
    const parsed = JSON.parse(require('node:fs').readFileSync(orphansFile, 'utf8'));
    return Array.isArray(parsed?.entries) ? parsed.entries : [];
  } catch {
    return [];
  }
}

function writeOrphanEntries(orphansFile, entries) {
  if (!orphansFile) return;
  try {
    const fsSync = require('node:fs');
    const payload = JSON.stringify({ entries: entries.slice(-30) });
    // Rename, not truncate: a force-kill mid-write would otherwise leave a
    // half-written file that readOrphanEntries silently reads as "no orphans".
    const tempPath = `${orphansFile}.${process.pid}.tmp`;
    fsSync.writeFileSync(tempPath, payload);
    fsSync.renameSync(tempPath, orphansFile);
  } catch { /* best-effort registry */ }
}

/** Binaries a ShadRox preview tree can legitimately be made of. */
const DEV_SERVER_IMAGE_NAMES = new Set([
  'node', 'node.exe', 'npm', 'npm.cmd', 'npx', 'npx.cmd',
  'pnpm', 'pnpm.cmd', 'yarn', 'yarn.cmd', 'bun', 'bun.exe', 'deno', 'deno.exe'
]);

function queryProcessImage(pid, spawnProcess = spawn) {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const args = isWin
      ? ['/fi', `PID eq ${pid}`, '/nh', '/fo', 'CSV']
      : ['-o', 'comm=', '-p', String(pid)];
    let child;
    try {
      child = spawnProcess(isWin ? 'tasklist.exe' : 'ps', args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore']
      });
    } catch {
      return resolve(null);
    }
    let out = '';
    child.stdout?.on('data', (chunk) => { out += chunk; });
    child.once('error', () => resolve(null));
    child.once('close', () => {
      const image = isWin ? (out.match(/^\s*"([^"]+)"/) || [])[1] : out.trim();
      resolve(image ? String(image).toLowerCase() : null);
    });
  });
}

/**
 * Windows recycles PIDs, so a registry entry from a previous boot can name a
 * process that is now something the user cares about. Only kill what still
 * looks like a dev server; when the identity cannot be read at all, fall back
 * to the recorded behaviour rather than strand the orphan forever.
 */
async function isDevServerProcess(pid, spawnProcess) {
  const image = await queryProcessImage(pid, spawnProcess);
  if (!image) return true;
  const base = image.split(/[\\/]/).pop();
  return DEV_SERVER_IMAGE_NAMES.has(base) || base === 'node';
}

function killProcessTree(pid, spawnProcess = spawn) {
  if (process.platform !== 'win32') {
    // Signalling is synchronous here, so the taskkill/read-back race
    // the Windows branch cannot avoid does not exist.
    try {
      process.kill(-pid, 'SIGKILL');
      return Promise.resolve(true);
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
        return Promise.resolve(true);
      } catch {
        return Promise.resolve(false);
      }
    }
  }
  return new Promise((resolve) => {
    const killer = spawnProcess('taskkill.exe', ['/pid', String(pid), '/t', '/f'], {
      windowsHide: true,
      stdio: 'ignore'
    });
    killer.once('error', () => resolve(false));
    killer.once('close', (code) => resolve(code === 0));
  });
}

/** Kill dev servers a previous ShadRox session left behind for this project. */
async function reapOrphanedPreviews(orphansFile, root, spawnProcess) {
  if (!orphansFile) return 0;
  const target = normalizeProjectRoot(root);
  const entries = readOrphanEntries(orphansFile).filter((entry) => isProcessAlive(entry.pid));
  let killed = 0;
  for (const entry of entries) {
    if (normalizeProjectRoot(entry.root) !== target) continue;
    if (!await isDevServerProcess(entry.pid, spawnProcess)) continue;
    if (await killProcessTree(entry.pid, spawnProcess)) killed += 1;
  }
  // Drop this root's entries whether or not the kill landed: a PID that no
  // longer belongs to a dev server is stale data, and taskkill reports success
  // before Windows finishes releasing the handle, so a liveness re-check here
  // would keep a dead entry forever.
  writeOrphanEntries(orphansFile, entries.filter((entry) => normalizeProjectRoot(entry.root) !== target));
  return killed;
}

function normalizeProjectRoot(value) {
  return path.resolve(value).replace(/[\\/]+$/, '').toLowerCase();
}

function recordOrphanChild(orphansFile, pid, root) {
  if (!orphansFile || !Number.isSafeInteger(pid)) return;
  const entries = readOrphanEntries(orphansFile).filter((entry) => isProcessAlive(entry.pid));
  entries.push({ pid, root: path.resolve(root), createdAt: Date.now() });
  writeOrphanEntries(orphansFile, entries);
}

function forgetOrphanChild(orphansFile, pid) {
  if (!orphansFile) return;
  writeOrphanEntries(orphansFile, readOrphanEntries(orphansFile).filter((entry) => entry.pid !== pid));
}

/**
 * Next.js records its running dev server in `.next/dev/lock`. When ShadRox is
 * force-killed the server can die without removing the lock, and the next
 * `next dev` refuses to start ("existing server at ...") while the preview
 * pane keeps pointing at a dead port. When the recorded PID is gone the lock
 * is stale: remove it so the project can start again.
 */
async function removeStaleNextDevLock(root, isNextCommand) {
  if (!isNextCommand) return false;
  const lockPath = path.join(root, '.next', 'dev', 'lock');
  try {
    const lock = JSON.parse(await fs.readFile(lockPath, 'utf8'));
    if (!Number.isSafeInteger(lock.pid) || lock.pid <= 0 || isProcessAlive(lock.pid)) return false;
    await fs.unlink(lockPath);
    return true;
  } catch {
    return false;
  }
}

/** Dev servers that ship their own hot module replacement. */
function hasHmrSupport(command) {
  return /\b(vite|next|nuxt|astro|angular|webpack-dev-server|webpack|parcel|remix|svelte-kit)\b/i.test(command);
}

function probeHttp(url, timeoutMs = 700) {
  return new Promise((resolve) => {
    let target;
    try { target = new URL(url); } catch { resolve(false); return; }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') { resolve(false); return; }
    if (!['127.0.0.1', 'localhost', '::1'].includes(target.hostname)) { resolve(false); return; }
    const transport = target.protocol === 'https:' ? https : http;
    const options = target.protocol === 'https:' ? { rejectUnauthorized: false } : undefined;
    const request = transport.get(target, options, (response) => {
      response.resume();
      // A development server may keep a response stream open (for example, an
      // event stream). Receiving headers is enough to establish readiness.
      resolve(response.statusCode < 500);
      response.once('error', () => resolve(false));
    });
    request.setTimeout(timeoutMs, () => request.destroy());
    request.once('error', () => resolve(false));
  });
}

function isInsideDirectory(root, target) {
  if (typeof root !== 'string' || typeof target !== 'string') return false;
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === '' ||
    (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}

/**
 * Runtime adapter plans are data produced in the main process, but startPlan
 * still re-validates every field: an absolute command name, bounded string
 * args, a cwd inside the workspace, and a real port. Nothing from a renderer
 * ever reaches `spawn` unchecked.
 */
function normalizeRuntimePlan(plan, root) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    throw new Error('A runtime preview plan object is required.');
  }
  if (plan.kind !== undefined && plan.kind !== 'backend' && plan.kind !== 'frontend') {
    throw new Error('The runtime preview plan kind must be "frontend" or "backend".');
  }

  const command = typeof plan.command === 'string' ? plan.command.trim() : '';
  if (!command) throw new Error('The runtime preview plan needs a command to spawn.');
  if (command.length > 1024 || command.includes('\0') || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(command)) {
    throw new Error('The runtime preview plan command must be a plain executable name.');
  }

  const args = plan.args === undefined ? [] : plan.args;
  if (!Array.isArray(args) || args.length > 128) {
    throw new Error('Runtime preview args must be an array of at most 128 strings.');
  }
  const normalizedArgs = args.map((argument) => {
    if (typeof argument !== 'string' || argument.length > 8192 || argument.includes('\0')) {
      throw new Error('Runtime preview args must be strings without NUL bytes.');
    }
    return argument;
  });

  let cwd = plan.cwd;
  if (cwd === undefined || cwd === null || cwd === '') cwd = root;
  if (typeof cwd !== 'string' || !cwd) {
    throw new Error('The runtime preview plan needs a working directory.');
  }
  if (!path.isAbsolute(cwd)) {
    if (typeof root !== 'string' || !path.isAbsolute(root)) {
      throw new Error('A relative runtime plan working directory needs an absolute workspace root.');
    }
    cwd = path.resolve(root, cwd);
  }
  if (typeof root === 'string' && path.isAbsolute(root) && !isInsideDirectory(root, cwd)) {
    throw new Error('The runtime preview plan working directory is outside the opened workspace.');
  }

  const port = plan.port;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('The runtime preview plan needs a port between 1 and 65535.');
  }

  const healthPath = typeof plan.healthPath === 'string' ? plan.healthPath : '/';
  if (!healthPath.startsWith('/') || healthPath.length > 512 || /[\0\r\n]/.test(healthPath)) {
    throw new Error('The runtime preview plan healthPath must be a local path starting with "/".');
  }

  return { command, args: normalizedArgs, cwd, port, healthPath };
}

const PREVIEW_STOP_TIMEOUT_MS = 10_000;

function createPreviewRuntime({
  spawnProcess = spawn,
  onOutput = () => {},
  onBackendOutput = () => {},
  readyTimeout = 60_000,
  orphansFile = null
} = {}) {
  const processes = new Map();
  // Backend plans run beside a frontend preview, so they get their own map and
  // their own output channel instead of colliding in `processes`.
  const backendProcesses = new Map();
  // Bounded per-workspace status and recent ANSI-stripped output for preview_control status.
  const statusStates = new Map();
  const previewRunIds = new Map();
  let inspectHandle = null;

  function currentRunId(workspaceId) {
    return previewRunIds.get(workspaceId) ?? 1;
  }

  function bumpPreviewRunId(workspaceId) {
    const next = (previewRunIds.get(workspaceId) ?? 0) + 1;
    previewRunIds.set(workspaceId, next);
    return next;
  }

  function recordStatus(workspaceId, type, message, extra = null) {
    if (typeof workspaceId !== 'string' || !workspaceId) return;
    const prev = statusStates.get(workspaceId) ?? {
      status: 'idle',
      url: null,
      port: null,
      script: null,
      hmr: false,
      owned: true,
      reused: false,
      lastError: null,
      recentOutput: '',
      previewRunId: currentRunId(workspaceId)
    };
    const clean = String(message ?? '').replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');
    const combined = clean ? `${prev.recentOutput}${prev.recentOutput && !prev.recentOutput.endsWith('\n') ? '\n' : ''}${clean}`.slice(-6000) : prev.recentOutput;
    let status = prev.status;
    let lastError = prev.lastError;
    if (type === 'ready') {
      status = 'ready';
      lastError = null;
    } else if (type === 'stopped') {
      status = 'stopped';
    } else if (type === 'error') {
      status = 'error';
      lastError = clean.trim().slice(0, 600);
    } else if (type === 'status' || type === 'install') {
      if (status === 'idle' || status === 'stopped' || status === 'error') status = 'starting';
    }
    statusStates.set(workspaceId, {
      ...prev,
      status,
      lastError,
      recentOutput: combined,
      ...(extra ?? {})
    });
  }

  // Dev servers emit thousands of tiny stdout chunks. Forwarding each one over
  // IPC made the renderer and the main process spend their time on messages
  // instead of the preview. Streams are coalesced per workspace and flushed
  // every 100ms; state changes flush immediately so ordering is preserved.
  const pendingOutput = new Map();
  let outputTimer = null;

  function flushOutput() {
    if (outputTimer !== null) {
      clearTimeout(outputTimer);
      outputTimer = null;
    }
    for (const entry of pendingOutput.values()) entry.emit(entry.payload);
    pendingOutput.clear();
  }

  function queueOutput(key, emitFn, payload) {
    const existing = pendingOutput.get(key);
    if (existing) existing.payload.message += payload.message;
    else pendingOutput.set(key, { emit: emitFn, payload: { ...payload } });
    if (outputTimer !== null) return;
    outputTimer = setTimeout(flushOutput, 100);
    outputTimer.unref?.();
  }

  function emit(workspaceId, type, message, extra = null) {
    const text = typeof message === 'string' ? message : unwrapErrorMessage(message);
    const previewRunId = currentRunId(workspaceId);
    recordStatus(workspaceId, type, text, extra);
    if (type === 'stdout' || type === 'stderr') {
      queueOutput(`${workspaceId}:out:${type}`, onOutput, { workspaceId, type, message: text, previewRunId });
      return;
    }
    flushOutput();
    onOutput({ workspaceId, type, message: text, previewRunId });
  }

  function emitBackend(workspaceId, type, message) {
    const text = String(message);
    if (type === 'stdout' || type === 'stderr') {
      queueOutput(`${workspaceId}:backend:${type}`, onBackendOutput, { workspaceId, type, message: text });
      return;
    }
    flushOutput();
    onBackendOutput({ workspaceId, type, message: text });
  }

  function spawnCommand(manager, args, root, env, { cmdShim = true, skipLoopbackHost = false } = {}) {
    const windows = process.platform === 'win32';
    const useShim = windows && cmdShim;
    const executable = useShim ? (process.env.ComSpec || 'cmd.exe') : manager;
    const shimName = /\.(cmd|bat)$/i.test(manager) ? manager : `${manager}.cmd`;
    const commandText = `${shimName} ${args.join(' ')}`;
    // cmd /s strips the first and last quote of a wrapped command, so an
    // absolute shim path with spaces needs the whole command wrapped once.
    const commandArgs = useShim
      ? ['/d', '/s', '/c', /[\s"]/.test(shimName) ? `"${commandText}"` : commandText]
      : args;
    const inheritedVariables = new Set([
      'ALL_PROXY', 'APPDATA', 'COMSPEC', 'HOMEDRIVE', 'HOMEPATH', 'HOME',
      'LANG', 'LC_ALL', 'LOCALAPPDATA', 'NO_PROXY', 'OS', 'PATH', 'PATHEXT',
      'PROGRAMFILES', 'SYSTEMROOT', 'TEMP', 'TMP', 'USERPROFILE', 'WINDIR'
    ]);
    const safeEnv = Object.fromEntries(
      Object.entries(process.env).filter(([key]) =>
        inheritedVariables.has(key.toUpperCase()) ||
        /^(HTTP|HTTPS)_PROXY$/i.test(key)
      )
    );
    const loopbackHost = skipLoopbackHost ? {} : { HOST: '127.0.0.1', HOSTNAME: '127.0.0.1' };
    return spawnProcess(executable, commandArgs, {
      cwd: root,
      env: { ...safeEnv, BROWSER: 'none', ...loopbackHost, ...env },
      shell: false,
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
  }

  function waitForExit(child, workspaceId, stage) {
    return new Promise((resolve, reject) => {
      let output = '';
      child.stdout?.on('data', (chunk) => {
        const text = String(chunk);
        output += text;
        emit(workspaceId, stage, text);
      });
      child.stderr?.on('data', (chunk) => {
        const text = String(chunk);
        output += text;
        emit(workspaceId, stage, text);
      });
      child.once('error', reject);
      child.once('close', (code) => {
        if (code === 0) resolve(output);
        else reject(new Error(`${stage === 'install' ? 'Dependency installation' : 'Preview command'} exited with code ${code ?? 'unknown'}.`));
      });
    });
  }

  function assertManagerAvailable(manager) {
    if (isCommandAvailable(manager)) return;
    throw new Error(
      `${manager} was not found on PATH, so the preview cannot install or start dependencies. ` +
      'Install Node.js (it includes npm), then retry. You can also open the System terminal tab and install a package manager there.'
    );
  }

  async function installDependencies(manager, root, workspaceId, installArgs) {
    assertManagerAvailable(manager);
    const releaseLock = await acquireInstallLock(root);
    try {
      const child = spawnCommand(manager, installArgs ?? PACKAGE_MANAGERS[manager].installArgs, root);
      processes.set(workspaceId, { child, url: null, rejectReady: null, owned: true, reused: false, script: 'install' });
      try {
        await waitForExit(child, workspaceId, 'install');
      } finally {
        if (processes.get(workspaceId)?.child === child) processes.delete(workspaceId);
      }
    } finally {
      releaseLock();
    }
  }

  async function startStatic(workspaceId, root) {
    // Only the frontend preview being replaced is stopped here; a backend
    // preview belongs to its own lifecycle and to preview:stop.
    await stopFrontend(workspaceId);
    const runId = bumpPreviewRunId(workspaceId);
    statusStates.set(workspaceId, {
      status: 'starting',
      url: null,
      port: null,
      script: null,
      hmr: false,
      owned: true,
      reused: false,
      lastError: null,
      recentOutput: '',
      previewRunId: runId
    });
    inspectHandle?.resetWorkspaceBuffers?.(workspaceId, runId);
    const realRoot = await fs.realpath(root);
    const entry = path.join(realRoot, 'index.html');
    const entryStat = await fs.stat(entry).catch(() => null);
    if (!entryStat?.isFile()) throw new Error('Static local preview requires an index.html file at the project root.');
    const server = http.createServer(async (request, response) => {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        response.writeHead(405, { Allow: 'GET, HEAD' }).end();
        return;
      }
      try {
        const requestUrl = new URL(request.url || '/', 'http://127.0.0.1');
        const decodedPath = decodeURIComponent(requestUrl.pathname);
        const relativePath = decodedPath.replace(/^\/+/, '');
        if (relativePath.split('/').some((segment) => segment.startsWith('.'))) {
          response.writeHead(403).end('Forbidden');
          return;
        }
        let target = path.resolve(realRoot, relativePath);
        if (target !== realRoot && !target.startsWith(`${realRoot}${path.sep}`)) {
          response.writeHead(403).end('Forbidden');
          return;
        }

        let stat;
        try {
          stat = await fs.stat(target);
          if (stat.isDirectory()) target = path.join(target, 'index.html');
          stat = await fs.stat(target);
        } catch {
          if (requestUrl.pathname !== '/') target = path.join(realRoot, 'index.html');
          stat = await fs.stat(target);
        }
        const realTarget = await fs.realpath(target);
        if (realTarget !== realRoot && !realTarget.startsWith(`${realRoot}${path.sep}`)) {
          response.writeHead(403).end('Forbidden');
          return;
        }
        if (!stat.isFile()) {
          response.writeHead(404).end('Not found');
          return;
        }
        const body = request.method === 'HEAD' ? null : await fs.readFile(realTarget);
        response.writeHead(200, {
          'Content-Type': MIME_TYPES[path.extname(realTarget).toLowerCase()] || 'application/octet-stream',
          'Content-Length': stat.size,
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' http: https:; style-src 'self' 'unsafe-inline' http: https:; img-src 'self' data: blob: http: https:; font-src 'self' data: http: https:; connect-src 'self' http: https: ws: wss:; frame-src 'self' http: https:; object-src 'none'; base-uri 'self'"
        });
        response.end(body);
      } catch {
        response.writeHead(404).end('Not found');
      }
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
      await new Promise((resolve) => server.close(resolve));
      throw new Error('Static preview server failed to bind a local port.');
    }
    const url = `http://127.0.0.1:${address.port}/`;
    processes.set(workspaceId, { server, url, script: 'static', hmr: false, owned: true, reused: false });
    emit(workspaceId, 'ready', `Static project served at ${url}`, {
      url,
      port: address.port,
      script: 'static',
      hmr: false,
      owned: true,
      reused: false
    });
    return { status: 'ready', url, port: address.port, script: 'static', hmr: false, owned: true, reused: false };
  }

  function waitForChildClose(child, label) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        child.removeListener('close', onClose);
        if (error) reject(error); else resolve();
      };
      const onClose = () => finish();
      const timer = setTimeout(() => finish(new Error(`${label} did not close within ${PREVIEW_STOP_TIMEOUT_MS}ms.`)), PREVIEW_STOP_TIMEOUT_MS);
      timer.unref?.();
      child.once('close', onClose);
      // Keep a late process error from crashing after a stop timeout.
      child.on('error', () => {});
    });
  }

  function waitForKillerClose(killer) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        killer.removeListener('error', onError);
        killer.removeListener('close', onClose);
        resolve(result);
      };
      const onError = (error) => finish({ error });
      const onClose = (code) => finish({ code });
      const timer = setTimeout(() => finish({ error: new Error('taskkill did not close within the stop deadline.') }), PREVIEW_STOP_TIMEOUT_MS);
      timer.unref?.();
      killer.once('error', onError);
      killer.once('close', onClose);
    });
  }

  async function terminateOwnedChild(record) {
    const child = record.child;
    // Attach before signaling: a fake or fast process may close synchronously
    // from kill(), and that event must not be missed.
    const closed = waitForChildClose(child, 'Owned preview process');
    let signalError = null;
    if (process.platform === 'win32' && Number.isInteger(child.pid)) {
      const killer = spawnProcess('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], {
        windowsHide: true,
        stdio: 'ignore'
      });
      const result = await waitForKillerClose(killer);
      if (result.error || result.code !== 0) {
        signalError = result.error || new Error(`taskkill exited ${result.code ?? 'unknown'}.`);
        try { child.kill(); } catch (error) { signalError = error; }
      }
    } else {
      if (record.usesProcessGroup && Number.isInteger(child.pid)) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch (error) {
          if (error?.code !== 'ESRCH') signalError = error;
        }
      }
      try { child.kill(); } catch (error) { signalError = error; }
    }
    try {
      await closed;
    } catch (error) {
      throw new Error(`Could not confirm owned preview shutdown: ${unwrapErrorMessage(error)}${signalError ? ` ${unwrapErrorMessage(signalError)}` : ''}`);
    }
  }

  function stopFrontend(workspaceId) {
    const record = processes.get(workspaceId);
    if (!record) return Promise.resolve(false);
    if (record.stopPromise) return record.stopPromise;
    if (record.owned === false) {
      // Reused/external servers are detached, never killed or reported as owned.
      processes.delete(workspaceId);
      emit(workspaceId, 'stopped', `Detached from the external preview server at ${record.url || 'the current URL'}; it was left running.`, {
        url: null, port: null, hmr: false, owned: false, reused: true
      });
      return Promise.resolve(true);
    }
    record.stopping = true;
    if (record.rejectReady) {
      const rejectReady = record.rejectReady;
      record.rejectReady = null;
      rejectReady(new Error('Preview stopped before the local server became ready.'));
    }
    record.stopPromise = (async () => {
      try {
        if (record.server) {
          await new Promise((resolve, reject) => {
            record.server.close((error) => error ? reject(error) : resolve());
          });
        } else if (record.child) {
          await terminateOwnedChild(record);
        }
        if (processes.get(workspaceId) === record) processes.delete(workspaceId);
        if (record.child) forgetOrphanChild(orphansFile, record.child.pid);
        emit(workspaceId, 'stopped', 'Local preview stopped; the owned server has closed.', { url: null, port: null, hmr: false, owned: false, reused: false });
        return true;
      } catch (error) {
        record.stopping = false;
        record.stopPromise = null;
        const message = `Could not stop the owned local preview: ${unwrapErrorMessage(error)}`;
        emit(workspaceId, 'error', message, { owned: true, reused: false });
        throw new Error(message);
      }
    })();
    return record.stopPromise;
  }

  /**
   * Workspace id of a session this runtime launched and still tracks on the
   * given port, or null when the holder is a foreign process. Used only for
   * message wording: another workspace's preview is never killed here, it is
   * relocated around like any other occupant.
   */
  function trackedSessionOnPort(port) {
    for (const records of [processes, backendProcesses]) {
      for (const [trackedId, record] of records) {
        if (record.url && portOfUrl(record.url) === port) return trackedId;
      }
    }
    return null;
  }

  async function start(workspaceId, root, approvedManifestHash, retryCount = 0, conflictPorts = new Set()) {
    if (typeof workspaceId !== 'string' || !workspaceId || typeof root !== 'string' || !path.isAbsolute(root)) {
      throw new Error('A valid folder workspace is required to start local preview.');
    }
    await stopFrontend(workspaceId);
    if (retryCount === 0) {
      const runId = bumpPreviewRunId(workspaceId);
      statusStates.set(workspaceId, {
        status: 'starting',
        url: null,
        port: null,
        script: null,
        hmr: false,
        lastError: null,
        recentOutput: '',
        previewRunId: runId
      });
      inspectHandle?.resetWorkspaceBuffers?.(workspaceId, runId);
    }

    const project = await findPreviewProject(root);
    if (approvedManifestHash && project.manifestHash !== approvedManifestHash) {
      throw new Error('The project package.json changed after approval. Review it and start the preview again.');
    }
    root = project.root;
    const manifest = project.manifest;
    const script = getPreviewScript(manifest);

    const manager = getPackageManager(manifest, root);
    assertManagerAvailable(manager);
    const missingDependencies = await findMissingDependencies(manifest, root);
    if (missingDependencies.length > 0) {
      const { args: installArgs, notice: installNotice } = installArgsFor(manager, root);
      if (installNotice) emit(workspaceId, 'status', installNotice);
      emit(workspaceId, 'status', `Installing ${missingDependencies.length} missing project dependencies...`);
      await installDependencies(manager, root, workspaceId, installArgs);
      emit(workspaceId, 'status', 'Dependencies installed. Starting local project...');
    }

    // Self-heal runs BEFORE any port decision. An orphan from a force-killed
    // session still holds the intended port at this point, and Next keeps its
    // dev lock while that orphan's PID is alive — deciding the port first made
    // the new session relocate to 3001 while 3000 freed itself a second later.
    const isNextCommand = /\bnext\b/i.test(script.command);
    const intendedPort = getScriptPort(script.command) ?? getFrameworkDefaultPort(script.command);
    const orphanCount = await reapOrphanedPreviews(orphansFile, root, spawnProcess);
    if (orphanCount > 0) {
      emit(workspaceId, 'status', `Terminated ${orphanCount} leftover preview server(s) from a previous ShadRox session.`);
      // taskkill's exit fires before Windows releases the listening socket.
      if (intendedPort) {
        const releaseDeadline = Date.now() + 3000;
        while (Date.now() < releaseDeadline && await isPortBusy(intendedPort)) {
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
      }
    }
    if (await removeStaleNextDevLock(root, isNextCommand)) {
      emit(workspaceId, 'status', 'Removed a stale Next.js dev-server lock left by a previous session.');
    }

    // A 180 ms budget used to miss an unrelated server already listening on a
    // common dev port under machine load. Preview would then adopt that server
    // as the project. The normal probe budget is cheap here: these run in
    // parallel and only slow the start by the one port that actually answers.
    const baselinePorts = new Set((await Promise.all(COMMON_DEV_PORTS.map(async (port) =>
      (await isPortBusy(port) || await probeHttp(`http://127.0.0.1:${port}/`, 250)) ? port : null
    ))).filter(Number.isInteger));

    // The intended port is the one the script pins for itself, or the
    // framework's well-known default when it pins none. `stopFrontend` above
    // already killed this workspace's own previous session, so anything still
    // holding the port afterwards is foreign: never kill it, move to the next
    // free port like Vite's strictPort fallback instead. A script that offers
    // no override at all gets a structured error the UI can explain.
    const overrideStrategy = getPortOverrideStrategy(script.command);
    let portOverride = null;
    if (intendedPort &&
      (conflictPorts.has(intendedPort) || baselinePorts.has(intendedPort) || await isPortBusy(intendedPort))) {
      if (!overrideStrategy) {
        const error = portConflictError(intendedPort, trackedSessionOnPort(intendedPort));
        emit(workspaceId, 'error', error.message);
        throw error;
      }
      portOverride = await findNextFreeDevPort(intendedPort, {
        excludedPorts: new Set([...baselinePorts, ...conflictPorts, intendedPort])
      });
      if (!portOverride) {
        const error = new Error(
          `Port ${intendedPort} is in use and no free local port was found to start this project. ` +
          'Stop some local servers, then start the preview again.'
        );
        error.code = 'PREVIEW_PORT_CONFLICT';
        error.port = intendedPort;
        emit(workspaceId, 'error', error.message);
        throw error;
      }
      baselinePorts.add(intendedPort);
      const holderId = trackedSessionOnPort(intendedPort);
      emit(workspaceId, 'status',
        `Port ${intendedPort} is already used by ${holderId ? 'another ShadRox preview' : 'another local server'}. ` +
        `Starting on port ${portOverride} instead.`);
    }

    const child = spawnCommand(
      manager,
      getRunArgs(manager, script, script.command, portOverride),
      root,
      portOverride ? { PORT: String(portOverride) } : undefined,
      { skipLoopbackHost: isNextCommand }
    );
    const record = {
      child,
      url: null,
      rejectReady: null,
      script: script.name,
      hmr: hasHmrSupport(script.command),
      owned: true,
      reused: false,
      usesProcessGroup: process.platform !== 'win32' && spawnProcess === spawn
    };
    processes.set(workspaceId, record);
    recordOrphanChild(orphansFile, child.pid, root);
    emit(workspaceId, 'status', `Running "${manager} run ${script.name}"...`, { url: null, port: null, script: script.name, hmr: record.hmr, owned: true, reused: false });

    return new Promise((resolve, reject) => {
      let settled = false;
      let buffer = '';
      let readinessTimer = null;
      let duplicateNextServerDetected = false;
      const hintedUrls = new Set();
      const probingUrls = new Set();
      let checking = false;
      const checkUrl = async (url, { fromHint = false } = {}) => {
        if (settled || probingUrls.has(url)) return;
        probingUrls.add(url);
        try {
          const port = Number(new URL(url).port);
          const exitCode = record.child.exitCode;
          // The baseline snapshot only fences off the blind port scan: a port
          // that answered before this start may have been freed (or claimed)
          // by the child since. When the child announces a URL itself, that
          // claim outranks the old snapshot — otherwise a leftover server on
          // the very port the project binds made readiness wait forever.
          if ((!fromHint && baselinePorts.has(port)) || (exitCode !== null && exitCode !== undefined)) return;
          if (await probeHttp(url)) {
            if (settled || duplicateNextServerDetected || readinessTimer !== null) return;
            readinessTimer = setTimeout(() => {
              readinessTimer = null;
              if (settled || duplicateNextServerDetected || record.child.exitCode != null) return;
              void (async () => {
                // The port scan probes 127.0.0.1, but Next.js only accepts HMR
                // from the host it printed (localhost). When the scan wins the
                // race, swap back to the hinted URL for the same port so hot
                // reload stays same-origin inside the preview pane.
                const hinted = [...hintedUrls].find((hint) => hint !== url && portOfUrl(hint) === port);
                const finalUrl = hinted && (await probeHttp(hinted)) ? hinted : url;
                if (settled || duplicateNextServerDetected || record.child.exitCode != null) return;
                settled = true;
                clearTimeout(timeout);
                clearInterval(probeTimer);
                record.url = finalUrl;
                record.rejectReady = null;
                const finalPort = portOfUrl(finalUrl);
                const hmr = hasHmrSupport(script.command);
                emit(workspaceId, 'ready', `Local preview is responding at ${finalUrl}`, { url: finalUrl, port: finalPort, script: script.name, hmr, owned: true, reused: false });
                resolve({ status: 'ready', url: finalUrl, port: finalPort, script: script.name, hmr, owned: true, reused: false });
              })();
            }, 350);
          }
        } finally {
          probingUrls.delete(url);
        }
      };
      const probeTimer = setInterval(async () => {
        if (settled || checking || duplicateNextServerDetected) return;
        checking = true;
        try {
          const urls = [...hintedUrls];
          for (const port of COMMON_DEV_PORTS) {
            if (!baselinePorts.has(port)) urls.push(`http://127.0.0.1:${port}/`);
          }
          await Promise.all([...new Set(urls)].map(checkUrl));
        } finally {
          checking = false;
        }
      }, 450);
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        clearTimeout(readinessTimer);
        clearInterval(probeTimer);
        record.rejectReady = null;
        void stop(workspaceId);
        const hints = [...hintedUrls];
        const hintDetail = hints.length ? ` Detected URL: ${hints.join(', ')}.` : ' No local URL was detected in server output.';
        reject(new Error(`Project server did not become HTTP-ready on a detected localhost address within ${Math.round(readyTimeout / 1000)} seconds.${hintDetail} Check the Console for startup errors or choose a supported run script.`));
      }, readyTimeout);
      const fail = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        clearTimeout(readinessTimer);
        clearInterval(probeTimer);
        if (!record.stopping) processes.delete(workspaceId);
        reject(error);
      };
      record.rejectReady = fail;

      const onData = (stream, chunk) => {
        const text = String(chunk);
        buffer = (buffer + text).slice(-16_384);
        emit(workspaceId, stream, text);
        const url = parsePreviewUrl(buffer);
        const reportsExistingNextServer = /another next dev server is already running/i.test(buffer);
        if (reportsExistingNextServer) {
          duplicateNextServerDetected = true;
          clearTimeout(readinessTimer);
          readinessTimer = null;
        }
        if (url && !settled && !reportsExistingNextServer) {
          hintedUrls.add(url);
          void checkUrl(url, { fromHint: true });
        }
        if (reportsExistingNextServer && url) hintedUrls.add(url);
      };

      child.stdout?.on('data', (chunk) => onData('stdout', chunk));
      child.stderr?.on('data', (chunk) => onData('stderr', chunk));
      child.once('error', fail);
      child.once('close', async (code) => {
        if (processes.get(workspaceId) !== record || record.stopping) return;
        clearTimeout(readinessTimer);
        const existingNextUrl = await findExistingNextDevServer(buffer, root);
        if (existingNextUrl && await probeHttp(existingNextUrl)) {
          const wasSettled = settled;
          settled = true;
          clearTimeout(timeout);
          clearInterval(probeTimer);
          record.url = existingNextUrl;
          record.rejectReady = null;
          record.owned = false;
          record.reused = true;
          record.child = null;
          record.server = null;
          forgetOrphanChild(orphansFile, child.pid);
          emit(workspaceId, 'ready', `Reusing the existing external project server at ${existingNextUrl}; ShadRox does not own it and will only detach on stop.`, {
            url: existingNextUrl,
            port: portOfUrl(existingNextUrl),
            script: script.name,
            hmr: true,
            owned: false,
            reused: true
          });
          if (!wasSettled) resolve({ status: 'ready', url: existingNextUrl, port: portOfUrl(existingNextUrl), script: script.name, hmr: true, owned: false, reused: true });
          return;
        }
        // The server's own lines say why it died (EADDRINUSE, a syntax error,
        // a missing script); the exit code alone tells the user nothing.
        const lines = buffer
          .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')
          .replace(/,?\s*(?:or\s+)?run\s+taskkill(?:\.exe)?\s+\/pid\s+\d+\s+\/f[^\r\n]*/gi, '')
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean);
        const isReason = (line) =>
          /EADDR|ENOENT|EPERM|error|failed|cannot |Cannot |unknown option|not found|Missing/i.test(line);
        const reason = lines.filter(isReason).slice(-1)[0];
        const tail = (reason ? [reason] : lines.slice(-2))
          .join(' ')
          .slice(0, 400);
        const message = `Project process exited with code ${code ?? 'unknown'}.${tail ? ` ${tail}` : ''}`;
        emit(workspaceId, 'error', message, { url: null, port: null, hmr: false });
        if (!settled) fail(new Error(message));
        processes.delete(workspaceId);
      });
    }).catch((error) => {
      // A structured conflict is the user-facing verdict already; retrying it
      // would just re-run the same bind check.
      if (error?.code === 'PREVIEW_PORT_CONFLICT') throw error;
      const message = unwrapErrorMessage(error);
      if (
        retryCount >= 2 ||
        !/(?:EADDRINUSE|address already in use|port \d+ is already in use)/i.test(message)
      ) {
        if (error instanceof Error && !error.message) {
          throw new Error(message);
        }
        throw error;
      }
      emit(workspaceId, 'status', `A port conflict stopped the preview; retrying on another available port (${retryCount + 1}/2).`);
      const triedPorts = new Set([...conflictPorts, intendedPort, portOverride].filter(Number.isInteger));
      return start(workspaceId, root, approvedManifestHash, retryCount + 1, triedPorts);
    });
  }

  /**
   * Start a data-only runtime adapter plan (for example a Python, Go, or PHP
   * backend) through the same hardened spawn path as the frontend preview.
   * Readiness probes the plan's own port and health path first and still falls
   * back to the common dev ports a framework may choose instead.
   */
  async function startPlan(workspaceId, plan, options = {}) {
    if (typeof workspaceId !== 'string' || !workspaceId) {
      throw new Error('A workspace id is required to start a runtime plan.');
    }
    const root = typeof options.root === 'string' && path.isAbsolute(options.root) ? options.root : null;
    const normalized = normalizeRuntimePlan(plan, root);
    await stopBackend(workspaceId);

    const commonPorts = [...new Set([normalized.port, ...COMMON_DEV_PORTS])];
    const baselinePorts = new Set((await Promise.all(commonPorts.map(async (port) =>
      (await isPortBusy(port) || await probeHttp(`http://127.0.0.1:${port}/`, 250)) ? port : null
    ))).filter(Number.isInteger));
    if (baselinePorts.has(normalized.port)) {
      throw new Error(`Port ${normalized.port} is already serving another local process. Stop it or choose a different backend port.`);
    }

    const executable = resolveExecutable(normalized.command, { root, cwd: normalized.cwd });
    if (!executable) {
      throw new Error(
        `"${normalized.command}" was not found on PATH outside this workspace, so the backend preview cannot ` +
        'start it. Install the runtime or remove it from PATH entries inside the opened folder.'
      );
    }
    const windowsShim = process.platform === 'win32' && /\.(cmd|bat)$/i.test(executable);
    const child = spawnCommand(executable, normalized.args, normalized.cwd, undefined, {
      cmdShim: windowsShim
    });
    const record = {
      child,
      url: null,
      rejectReady: null,
      kind: 'backend',
      owned: true,
      reused: false,
      usesProcessGroup: process.platform !== 'win32' && spawnProcess === spawn
    };
    backendProcesses.set(workspaceId, record);
    emitBackend(workspaceId, 'status', `Running "${normalized.command} ${normalized.args.join(' ')}" in ${normalized.cwd}...`);

    const healthUrl = `http://127.0.0.1:${normalized.port}${normalized.healthPath}`;
    return new Promise((resolve, reject) => {
      let settled = false;
      let buffer = '';
      const hintedUrls = new Set();
      const probingUrls = new Set();
      let checking = false;

      const checkUrl = async (url) => {
        if (settled || probingUrls.has(url)) return;
        probingUrls.add(url);
        try {
          let probedPort;
          try {
            probedPort = Number(new URL(url).port);
          } catch {
            return;
          }
          const exitCode = record.child.exitCode;
          if (baselinePorts.has(probedPort) || (exitCode !== null && exitCode !== undefined)) return;
          if (await probeHttp(url)) {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            clearInterval(probeTimer);
            record.url = url;
            record.rejectReady = null;
            emitBackend(workspaceId, 'ready', `Backend preview is responding at ${url}`);
            resolve({ url, plan: { ...normalized, adapter: typeof plan.adapter === 'string' ? plan.adapter : 'runtime' } });
          }
        } finally {
          probingUrls.delete(url);
        }
      };

      const probeTimer = setInterval(async () => {
        if (settled || checking) return;
        checking = true;
        try {
          const urls = new Set(hintedUrls);
          urls.add(healthUrl);
          for (const port of COMMON_DEV_PORTS) {
            if (!baselinePorts.has(port)) urls.add(`http://127.0.0.1:${port}/`);
          }
          await Promise.all([...urls].map(checkUrl));
        } finally {
          checking = false;
        }
      }, 450);

      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        clearInterval(probeTimer);
        record.rejectReady = null;
        void stopBackend(workspaceId);
        const hints = [...hintedUrls];
        reject(new Error(
          `Backend server did not become HTTP-ready at ${healthUrl} or a detected local URL within ` +
          `${Math.round(readyTimeout / 1000)} seconds.${hints.length ? ` Detected URL: ${hints.join(', ')}.` : ''} ` +
          'Check the backend output for startup errors.'
        ));
      }, readyTimeout);

      const fail = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        clearInterval(probeTimer);
        if (!record.stopping) backendProcesses.delete(workspaceId);
        reject(error);
      };
      record.rejectReady = fail;

      const onData = (stream, chunk) => {
        const text = String(chunk);
        buffer = (buffer + text).slice(-16_384);
        emitBackend(workspaceId, stream, text);
        const url = parsePreviewUrl(buffer);
        if (url && !settled) {
          hintedUrls.add(url);
          void checkUrl(url);
        }
      };

      child.stdout?.on('data', (chunk) => onData('stdout', chunk));
      child.stderr?.on('data', (chunk) => onData('stderr', chunk));
      child.once('error', fail);
      child.once('close', (code) => {
        if (backendProcesses.get(workspaceId) !== record || record.stopping) return;
        const message = `Backend process exited with code ${code ?? 'unknown'}.`;
        emitBackend(workspaceId, 'error', message);
        if (!settled) fail(new Error(message));
        backendProcesses.delete(workspaceId);
      });
    });
  }

  function stopBackend(workspaceId) {
    const record = backendProcesses.get(workspaceId);
    if (!record) return Promise.resolve(false);
    if (record.stopPromise) return record.stopPromise;
    record.stopping = true;
    if (record.rejectReady) {
      const rejectReady = record.rejectReady;
      record.rejectReady = null;
      rejectReady(new Error('Backend preview stopped before the local server became ready.'));
    }
    record.stopPromise = (async () => {
      try {
        await terminateOwnedChild(record);
        if (backendProcesses.get(workspaceId) === record) backendProcesses.delete(workspaceId);
        emitBackend(workspaceId, 'stopped', 'Backend preview stopped; the owned process has closed.');
        return true;
      } catch (error) {
        record.stopping = false;
        record.stopPromise = null;
        const message = `Could not stop the owned backend preview: ${unwrapErrorMessage(error)}`;
        emitBackend(workspaceId, 'error', message);
        throw new Error(message);
      }
    })();
    return record.stopPromise;
  }

  /** Stop the whole preview for a workspace: frontend/static and backend. */
  async function stop(workspaceId) {
    const [frontend, backend] = await Promise.allSettled([stopFrontend(workspaceId), stopBackend(workspaceId)]);
    const failures = [frontend, backend].filter((entry) => entry.status === 'rejected').map((entry) => entry.reason);
    if (failures.length > 0) throw new Error(failures.map((error) => unwrapErrorMessage(error)).join(' '));
    return frontend.value === true || backend.value === true;
  }

  function stopAll() {
    const workspaceIds = new Set([...processes.keys(), ...backendProcesses.keys()]);
    return Promise.all([...workspaceIds].map((workspaceId) => stop(workspaceId)));
  }

  function getWorkspaceIdForUrl(value) {
    let target;
    try {
      target = new URL(value);
    } catch {
      return null;
    }
    for (const records of [processes, backendProcesses]) {
      for (const [workspaceId, record] of records) {
        if (!record.url) continue;
        try {
          if (new URL(record.url).origin === target.origin) return workspaceId;
        } catch {
          continue;
        }
      }
    }
    return null;
  }

  /**
   * The managed project preview origin (scheme://host:port) for a workspace, or
   * null when no project dev server is running. The frontend server wins over a
   * backend companion so preview_inspect binds to the primary app port.
   */
  function getProjectPreviewOrigin(workspaceId) {
    for (const records of [processes, backendProcesses]) {
      const record = records.get(workspaceId);
      if (!record?.url) continue;
      try {
        return new URL(record.url).origin;
      } catch {
        continue;
      }
    }
    return null;
  }

  const machineIds = new WeakMap();
  let machineSequence = 0;
  function ownedPreviews(workspaceId) {
    return [['frontend', processes.get(workspaceId)], ['backend', backendProcesses.get(workspaceId)]]
      .filter(([, record]) => record?.owned === true)
      .map(([kind, record]) => {
        if (!machineIds.has(record)) machineIds.set(record, `${kind}-${++machineSequence}`);
        return { id: machineIds.get(record), kind, port: record.url ? Number(new URL(record.url).port) : null };
      });
  }
  async function stopOwnedPreview(workspaceId, identity) {
    const owned = ownedPreviews(workspaceId).find((entry) => entry.id === identity);
    if (!owned) return false;
    return owned.kind === 'frontend' ? stopFrontend(workspaceId) : stopBackend(workspaceId);
  }

  // The preview inspector self-registers its IPC channel here (main.cjs is
  // assembled elsewhere). Under plain `node --test`, require('electron')
  // returns a string path with no ipcMain, so registration is skipped and the
  // runtime behaves exactly as before.
  try {
    const electron = require('electron');
    if (electron && electron.ipcMain) {
      const { registerPreviewInspect } = require('./preview-inspect.cjs');
      inspectHandle = registerPreviewInspect({
        ipcMain: electron.ipcMain,
        app: electron.app,
        BrowserWindow: electron.BrowserWindow,
        nativeImage: electron.nativeImage,
        getWorkspaceIdForUrl,
        getProjectPreviewOrigin
      });
    }
  } catch {
    // Headless/test environment: no inspector channel, previews still work.
  }

  function getStatus(workspaceId) {
    const frontend = processes.get(workspaceId);
    const backend = backendProcesses.get(workspaceId);
    const state = statusStates.get(workspaceId);
    const frontendUrl = frontend?.url ?? null;
    const backendUrl = backend?.url ?? null;
    const status = frontend
      ? (frontend.url ? 'ready' : 'starting')
      : backend
        ? (backend.url ? 'ready' : 'starting')
        : (state?.status === 'ready' || state?.status === 'starting' ? 'stopped' : (state?.status ?? 'idle'));
    let route = null;
    if (frontendUrl) {
      try { route = new URL(frontendUrl).pathname || '/'; } catch { route = null; }
    }
    return {
      running: Boolean(frontend?.url || backend?.url),
      status,
      url: frontendUrl,
      route,
      port: frontendUrl ? portOfUrl(frontendUrl) : null,
      script: frontend?.script ?? state?.script ?? null,
      hmr: Boolean(frontend?.hmr ?? state?.hmr),
      owned: frontend?.owned === true,
      reused: frontend?.reused === true,
      backendUrl,
      backendPort: backendUrl ? portOfUrl(backendUrl) : null,
      lastError: state?.lastError ?? null,
      recentOutput: typeof state?.recentOutput === 'string' ? state.recentOutput : '',
      previewRunId: state?.previewRunId ?? currentRunId(workspaceId)
    };
  }

  return { start, startStatic, startPlan, stop, stopBackend, stopAll, getWorkspaceIdForUrl, ownedPreviews, stopOwnedPreview, getStatus };
}

module.exports = {
  createPreviewRuntime,
  MIME_TYPES,
  findMissingDependencies,
  findPreviewProjects,
  findPreviewProject,
  findStaticPreviewProjects,
  getPackageManager,
  lockfileManager,
  nodeModulesManager,
  installArgsFor,
  getPreviewScript,
  getRunArgs,
  getScriptPort,
  getFrameworkDefaultPort,
  getPortOverrideStrategy,
  findAvailableDevPort,
  findNextFreeDevPort,
  findExistingNextDevServer,
  removeStaleNextDevLock,
  reapOrphanedPreviews,
  recordOrphanChild,
  findFreePort,
  isPortBusy,
  portOfUrl,
  hasHmrSupport,
  parsePreviewUrl,
  resolveExecutable
};
