/**
 * Project-kind detection and verify-output parsing for the `verify` tool.
 *
 * Detection reads the project's own manifests — package.json scripts plus the
 * lockfile that names the package manager, pytest/cargo/go markers — and picks
 * the commands the project itself defines (typecheck before build before test).
 * Nothing is guessed: a folder with no manifest verifies through compiler
 * diagnostics alone.
 *
 * Parsing turns raw tool output into structured errors ({file, line, msg}) and
 * failed test names for the common runners: tsc (both formats), eslint-style
 * stylish output, pytest, jest/vitest, python tracebacks, cargo and go.
 *
 * Pure functions: the tool layer does the disk reads and command runs.
 */

export interface VerifyError {
  file: string;
  line: number;
  msg: string;
}

export interface VerifyReport {
  ok: boolean;
  errors: VerifyError[];
  failedTests: string[];
  commandsRun: string[];
}

export interface VerifyPlan {
  kind: 'node' | 'python' | 'rust' | 'go' | 'java' | 'dotnet' | 'unknown';
  packageManager: string | null;
  commands: string[];
}

const LOCKFILE_MANAGERS: Array<[string, string]> = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['bun.lockb', 'bun'],
  ['bun.lock', 'bun'],
  ['yarn.lock', 'yarn']
];

/** Scripts preferred in this order; aliases of the same check run at most once. */
const TYPECHECK_ALIASES = ['typecheck', 'type-check', 'tsc'];
const OPTIONAL_SCRIPT_PREFERENCE = ['lint'];

export interface ProjectManifests {
  /** Raw package.json text, or null when absent/unreadable. */
  packageJson: string | null;
  /** Root-level file names (lockfiles, pytest.ini, Cargo.toml, go.mod, ...). */
  rootEntries: string[];
}

function formatNodeScriptCommand(
  manager: string,
  scriptName: string,
  rawScript: string,
  nonInteractive: boolean
): string {
  const base = `${manager} run ${scriptName}`;
  if (!nonInteractive) return base;
  if (
    /\bvitest\b/i.test(rawScript) &&
    !/\b(?:run|bench)\b|--run\b|--watch(?:=|\s+)?false\b|--no-watch\b/i.test(rawScript)
  ) {
    return manager === 'npm' || manager === 'bun' ? `${base} -- --run` : `${base} --run`;
  }
  if (
    /\bjest\b/i.test(rawScript) &&
    /--watch(?:All)?\b/i.test(rawScript) &&
    !/--watchAll=false\b/i.test(rawScript)
  ) {
    return manager === 'npm' || manager === 'bun' ? `${base} -- --watchAll=false` : `${base} --watchAll=false`;
  }
  return base;
}

export function planVerification(
  manifests: ProjectManifests,
  options?: { nonInteractive?: boolean; innerLoop?: boolean }
): VerifyPlan {
  const entries = new Set(manifests.rootEntries);
  if (manifests.packageJson !== null) {
    let scripts: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(manifests.packageJson) as { scripts?: Record<string, unknown> };
      if (parsed && typeof parsed.scripts === 'object' && parsed.scripts) scripts = parsed.scripts;
    } catch {
      /* a malformed package.json still means "node project, no scripts" */
    }
    const manager = LOCKFILE_MANAGERS.find(([lockfile]) => entries.has(lockfile))?.[1] ?? 'npm';
    const nonInteractive = options?.nonInteractive === true;
    const innerLoop = options?.innerLoop === true;
    const chosen: string[] = [];
    // Inner-loop verification prioritizes fast compiler + lint + unit test feedback and skips slow
    // production bundles (`build`) unless a build-affecting config changed or no faster checks exist.
    const candidateOrder = innerLoop
      ? [...TYPECHECK_ALIASES, ...OPTIONAL_SCRIPT_PREFERENCE, 'test']
      : [...TYPECHECK_ALIASES, 'build', 'test', ...OPTIONAL_SCRIPT_PREFERENCE];
    for (const name of candidateOrder) {
      if (chosen.length >= 3) break;
      if (typeof scripts[name] === 'string' && (scripts[name] as string).trim()) chosen.push(name);
    }
    if (innerLoop && chosen.length === 0 && typeof scripts.build === 'string' && scripts.build.trim()) {
      chosen.push('build');
    }
    const commands = chosen
      .map((script) => formatNodeScriptCommand(manager, script, String(scripts[script] ?? ''), nonInteractive));
    return { kind: 'node', packageManager: manager, commands };
  }
  if (entries.has('Cargo.toml')) {
    return { kind: 'rust', packageManager: null, commands: ['cargo check --quiet', 'cargo test --quiet'] };
  }
  if (entries.has('go.mod')) {
    return { kind: 'go', packageManager: null, commands: ['go build ./...', 'go vet ./...'] };
  }
  if (entries.has('pytest.ini') || entries.has('pyproject.toml') || entries.has('setup.cfg') || entries.has('requirements.txt') || entries.has('setup.py')) {
    return { kind: 'python', packageManager: null, commands: ['python -m pytest -x -q'] };
  }
  if (entries.has('pom.xml')) {
    return { kind: 'java', packageManager: 'maven', commands: ['mvn test -B -q'] };
  }
  if (entries.has('build.gradle') || entries.has('build.gradle.kts')) {
    return { kind: 'java', packageManager: 'gradle', commands: ['gradle test --console=plain'] };
  }
  if ([...entries].some((entry) => /\.(?:sln|csproj)$/i.test(entry))) {
    return { kind: 'dotnet', packageManager: 'dotnet', commands: ['dotnet test --nologo'] };
  }
  return { kind: 'unknown', packageManager: null, commands: [] };
}

const BUILD_AFFECTING_FILE_RE =
  /(?:^|\/)(?:package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|tsconfig(?:\.[^/]+)?\.json|vite\.config\.[^/]+|next\.config\.[^/]+|webpack\.config\.[^/]+|rollup\.config\.[^/]+|postcss\.config\.[^/]+|tailwind\.config\.[^/]+|index\.html)$|^(?:electron|scripts)\//i;

const EXPLICIT_BUILD_ASK_RE =
  /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?build\b|\b(?:production|full)\s+build\b|\b(?:dist|installer|nsis|msix|appx)\b/i;

export function needsFullProductionBuild(
  modifiedPaths: Iterable<string> | null | undefined,
  options?: { userAsk?: string; unknownWrites?: number }
): boolean {
  if (options?.userAsk && EXPLICIT_BUILD_ASK_RE.test(options.userAsk)) return true;
  if ((options?.unknownWrites ?? 0) > 0) return true;
  if (!modifiedPaths) return true;
  let count = 0;
  for (const raw of modifiedPaths) {
    count += 1;
    const clean = raw.replace(/\\/g, '/').replace(/^\.\//, '');
    if (BUILD_AFFECTING_FILE_RE.test(clean)) return true;
  }
  return count === 0;
}

/** A run_command line that counts as verification when it exits for real. */
export const VERIFY_COMMAND_PATTERN =
  /\b(typecheck|type-check|tsc|vitest|jest|pytest|cargo\s+(check|test|build|clippy)|go\s+(vet|test|build)|npm\s+(run\s+)?(build|test|lint)|pnpm\s+(run\s+)?(build|test|lint|typecheck)|yarn\s+(build|test|lint|typecheck)|bun\s+(run\s+)?(build|test)|mvn\s+test|gradle\s+test|dotnet\s+test|eslint|flake8|mypy|ruff)\b/i;

export function isVerifyCommand(command: string): boolean {
  return VERIFY_COMMAND_PATTERN.test(command);
}

const MAX_PARSED_ERRORS = 60;
const MAX_COLLECTED_ERRORS = 2_000;
const MAX_FAILED_TESTS = 30;

function matchesModifiedPath(errorFile: string, modifiedFiles: ReadonlySet<string> | readonly string[]): boolean {
  const clean = errorFile.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  for (const raw of modifiedFiles) {
    const mod = raw.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
    if (!mod) continue;
    if (clean === mod || clean.endsWith(`/${mod}`)) return true;
  }
  return false;
}

/**
 * Structured errors out of raw compiler/runner output. Line numbers are
 * normalized to 1-based, matching what the model sees in read_file.
 */
export function parseVerifyOutput(
  text: string,
  options?: { modifiedFiles?: ReadonlySet<string> | readonly string[] }
): { errors: VerifyError[]; failedTests: string[] } {
  const rawErrors: VerifyError[] = [];
  const failedTests: string[] = [];
  const pushError = (file: string, line: number, msg: string): void => {
    if (rawErrors.length >= MAX_COLLECTED_ERRORS) return;
    const clean = file.replace(/\\/g, '/').trim();
    if (!clean) return;
    rawErrors.push({ file: clean, line: Math.max(1, line), msg: msg.trim().slice(0, 300) });
  };
  const pushTest = (name: string): void => {
    const clean = name.trim();
    if (clean && failedTests.length < MAX_FAILED_TESTS && !failedTests.includes(clean)) failedTests.push(clean);
  };

  // tsc classic: src/a.ts(12,5): error TS2322: Type 'string' is not assignable...
  for (const match of text.matchAll(/^(.+?)\((\d+),(\d+)\):\s*error\s+(TS\d+:.*)$/gm)) {
    pushError(match[1], Number(match[2]), match[4]);
  }
  // tsc pretty / esbuild / vite: src/a.ts:12:5 - error TS2322: ...
  for (const match of text.matchAll(/^(.+?):(\d+):(\d+)\s*-\s*error\s+(.*)$/gm)) {
    pushError(match[1], Number(match[2]), match[4]);
  }
  // Next.js build output: "./src/app/page.tsx:12:5\nType error: ..."
  const rawLines = text.split(/\r?\n/);
  for (let i = 0; i < rawLines.length; i += 1) {
    const nextLoc = rawLines[i].match(/^\s*(\.?\/?[^\s:]+\.[cm]?[jt]sx?):(\d+):(\d+)\s*$/);
    if (nextLoc && rawLines[i + 1]) {
      const nextMsg = rawLines[i + 1].trim();
      if (/^(?:Type error|Syntax error|Error):/i.test(nextMsg)) {
        pushError(nextLoc[1], Number(nextLoc[2]), nextMsg);
      }
    }
  }
  // Vite / Rollup / esbuild location lines: "file: /path/src/App.tsx:12:5" or "[vite] ... error ..."
  for (const match of text.matchAll(/^(?:file:\s*)([^\s:]+\.(?:[cm]?[jt]sx?|css|scss|vue|svelte)):(\d+):(\d+)/gmi)) {
    pushError(match[1], Number(match[2]), 'build/syntax error');
  }
  // Webpack / Next / Vite module resolution failures
  for (const match of text.matchAll(/Module not found:\s*(?:Error:\s*)?Can't resolve '([^']+)' in '([^']+)'/g)) {
    pushError(match[2], 1, `Cannot resolve module '${match[1]}'`);
  }
  for (const match of text.matchAll(/Error:\s*Cannot find module '([^']+)'/g)) {
    pushError('(runtime)', 1, `Cannot find module '${match[1]}'`);
  }
  // eslint stylish: a file header line, then "  12:5  error  message  rule".
  let currentFile = '';
  for (const line of rawLines) {
    const header = line.match(/^([A-Za-z]:[\\/][^\s].*|\/[^\s].*|[^\s][^\s]*\.[cm]?[jt]sx?)\s*$/);
    if (header) {
      currentFile = header[1];
      continue;
    }
    const stylish = line.match(/^\s+(\d+):(\d+)\s+(error|warning)\s+(.*)$/);
    if (stylish && currentFile && stylish[3] === 'error') {
      pushError(currentFile, Number(stylish[1]), stylish[4]);
    }
  }
  // eslint compact format: path: line 12, col 5, Error - message
  for (const match of text.matchAll(/^(.+?):\s*line\s+(\d+),\s*col\s+(\d+),\s*Error\s*-\s*(.*)$/gm)) {
    pushError(match[1], Number(match[2]), match[4]);
  }
  // mypy: src/app.py:12: error: Incompatible types ...
  for (const match of text.matchAll(/^([^\s:]+\.pyi?):(\d+):(?:\d+:)?\s*error:\s*(.*)$/gm)) {
    pushError(match[1], Number(match[2]), match[3]);
  }
  // ruff: src/app.py:12:5: F401 ...
  for (const match of text.matchAll(/^([^\s:]+\.pyi?):(\d+):(\d+):\s*([A-Z]+\d+.*)$/gm)) {
    pushError(match[1], Number(match[2]), match[4]);
  }
  // javac / maven: [ERROR] /path/File.java:[12,5] error message OR File.java:12: error: message
  for (const match of text.matchAll(/^(?:\[ERROR\]\s+)?([^\s:]+\.java):\[(\d+),(\d+)\]\s*(.*)$/gm)) {
    pushError(match[1], Number(match[2]), match[4]);
  }
  for (const match of text.matchAll(/^([^\s:]+\.java):(\d+):\s*error:\s*(.*)$/gm)) {
    pushError(match[1], Number(match[2]), match[3]);
  }
  // dotnet / csc / msbuild: File.cs(12,5): error CS1002: ...
  for (const match of text.matchAll(/^(.+?\.cs)\((\d+),(\d+)\):\s*error\s+(CS\d+:.*)$/gm)) {
    pushError(match[1], Number(match[2]), match[4]);
  }
  // gcc / clang / g++: file.cpp:12:5: error: ...
  for (const match of text.matchAll(/^([^\s:]+\.(?:c|cc|cpp|cxx|h|hpp)):(\d+):(\d+):\s*(?:fatal )?error:\s*(.*)$/gm)) {
    pushError(match[1], Number(match[2]), match[4]);
  }
  // go: ./main.go:12:5: message
  for (const match of text.matchAll(/^(\.?\/?[^\s:]+\.go):(\d+):(\d+):\s*(.*)$/gm)) {
    pushError(match[1], Number(match[2]), match[4]);
  }
  // cargo: "  --> src/main.rs:12:5"
  for (const match of text.matchAll(/^\s*-->\s*([^:\s]+):(\d+):(\d+)/gm)) {
    pushError(match[1], Number(match[2]), 'cargo error');
  }
  // python traceback: File "app.py", line 12
  for (const match of text.matchAll(/File "([^"]+)", line (\d+)/g)) {
    pushError(match[1], Number(match[2]), 'traceback frame');
  }
  // pytest: FAILED tests/test_x.py::test_case - assert ...
  for (const match of text.matchAll(/^FAILED\s+(\S+)/gm)) pushTest(match[1]);
  for (const match of text.matchAll(/^(\S+\.py):(\d+):\s*(.*)$/gm)) pushError(match[1], Number(match[2]), match[3]);
  // jest / vitest: "FAIL src/a.test.ts" and "✕ does the thing (3 ms)"
  for (const match of text.matchAll(/^\s*(?:FAIL|✕|×)\s+(\S.*)$/gm)) {
    const name = match[1].trim();
    if (/FAIL/.test(match[0])) pushTest(name);
    else pushTest(name.replace(/\s*\(\d+\s*ms\)\s*$/, ''));
  }

  const modifiedFiles = options?.modifiedFiles;
  if (!modifiedFiles) {
    return { errors: rawErrors.slice(0, MAX_PARSED_ERRORS), failedTests };
  }
  const modifiedErrors: VerifyError[] = [];
  const untouchedErrors: VerifyError[] = [];
  for (const entry of rawErrors) {
    if (matchesModifiedPath(entry.file, modifiedFiles)) {
      if (modifiedErrors.length < MAX_PARSED_ERRORS) modifiedErrors.push(entry);
    } else if (untouchedErrors.length < MAX_PARSED_ERRORS) {
      untouchedErrors.push(entry);
    }
  }
  return { errors: [...modifiedErrors, ...untouchedErrors], failedTests };
}

/**
 * The exact phrase verify/finish surface when staged (unaccepted) edits were
 * checked in-memory — the in-file TypeScript virtual host evaluates the staged
 * buffers, so a clean result never required Accept or Auto-Save ON.
 */
export const STAGED_VERIFICATION_MESSAGE = 'Verified against staged changes (awaiting user Accept)';

/**
 * The note appended to verify/finish output when Auto-Save is OFF and pending
 * edits exist. `commandsRan` keeps it honest: build/test commands run through
 * the shell see the on-disk version, while TS diagnostics see the staged
 * buffers, so a full on-disk check still needs the user to Accept first.
 */
export function formatStagedVerifyNote(stagedFileCount: number, commandsRan = 0): string {
  if (stagedFileCount <= 0) return '';
  const noun = stagedFileCount === 1 ? 'file' : 'files';
  const base = `${STAGED_VERIFICATION_MESSAGE} — ${stagedFileCount} staged ${noun} not yet written to disk; TypeScript diagnostics evaluated the staged buffers in-memory.`;
  return commandsRan > 0
    ? `Note: ${base} Build/test commands ran against the on-disk version — Accept the changes, then re-verify for a full on-disk check.`
    : `Note: ${base} Nothing was written to disk.`;
}

/** The structured text a verify outcome carries; the model and the UI both read it. */
export function formatVerifyReport(
  report: VerifyReport,
  kind: VerifyPlan['kind'],
  options?: { includeAgentDirective?: boolean; preExistingErrors?: VerifyError[] }
): string {
  const lines = [
    `verify: ${report.ok ? 'OK' : 'FAILED'} (project kind: ${kind})`,
    `commands run: ${report.commandsRun.length > 0 ? report.commandsRun.join(' && ') : '(none — no project manifest; compiler diagnostics only)'}`
  ];
  if (report.errors.length > 0) {
    lines.push(`errors in modified files (${report.errors.length}):`);
    for (const error of report.errors.slice(0, 40)) lines.push(`  ${error.file}:${error.line} ${error.msg}`);
  }
  const preExisting = options?.preExistingErrors;
  if (preExisting && preExisting.length > 0) {
    lines.push(`pre-existing errors in untouched files (${preExisting.length}) — not caused by your changes:`);
    for (const error of preExisting.slice(0, 20)) lines.push(`  ${error.file}:${error.line} ${error.msg}`);
  }
  if (report.failedTests.length > 0) {
    lines.push(`failed tests (${report.failedTests.length}):`);
    for (const test of report.failedTests.slice(0, 20)) lines.push(`  ${test}`);
  }
  if (options?.includeAgentDirective === false) {
    lines.push(report.ok ? 'All checks passed.' : 'Verification failed with the errors listed above.');
  } else {
    if (report.ok) lines.push('All checks passed. You may call finish with "verified": true.');
    else lines.push('Fix the errors above, then run verify again before finishing.');
  }
  return lines.join('\n');
}