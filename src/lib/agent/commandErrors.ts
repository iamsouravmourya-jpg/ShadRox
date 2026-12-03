/**
 * Structured error extraction for terminal command output (`tsc`, `eslint`,
 * `vitest`/`jest`, `pytest`, `cargo`/`go`, and Node/Python tracebacks).
 *
 * Keeps the model focused on exact `file:line:col — message` diagnostics at
 * the top of a failed `run_command` result instead of burrowing through raw logs.
 */

export interface StructuredCommandError {
  tool: string;
  file?: string;
  line?: number;
  column?: number;
  code?: string;
  message: string;
}

const MAX_EXTRACTED_ERRORS = 15;

function stripAnsi(text: string): string {
  return text.replace(/\u001B(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007]*(?:\u0007|\u001B\\)|[@-Z\\-_])/g, '');
}

function normalizeFilePath(raw: string): string {
  return raw.trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Extracts deduplicated structured diagnostics from `stdout` + `stderr`.
 */
export function extractStructuredErrors(stdout: string, stderr: string): StructuredCommandError[] {
  const combined = stripAnsi([stderr, stdout].filter(Boolean).join('\n'));
  if (!combined.trim()) return [];

  const lines = combined.split(/\r?\n/);
  const results: StructuredCommandError[] = [];
  const seen = new Set<string>();

  const push = (entry: StructuredCommandError) => {
    const file = entry.file ? normalizeFilePath(entry.file) : undefined;
    const message = entry.message.trim();
    if (!message) return;
    const key = `${file ?? ''}:${entry.line ?? ''}:${entry.column ?? ''}:${entry.code ?? ''}:${message}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ ...entry, ...(file ? { file } : {}), message });
  };

  let currentEslintFile: string | undefined;

  for (let i = 0; i < lines.length; i += 1) {
    if (results.length >= MAX_EXTRACTED_ERRORS) break;
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) continue;

    // 1. TypeScript: path(line,col): error TSxxxx: message
    const tscParen = /^(.+?)\((\d+),(\d+)\):\s*(error|warning)\s+(TS\d+):\s*(.+)$/i.exec(trimmed);
    if (tscParen) {
      push({
        tool: 'tsc',
        file: tscParen[1],
        line: Number(tscParen[2]),
        column: Number(tscParen[3]),
        code: tscParen[5],
        message: tscParen[6]
      });
      continue;
    }

    // 2. TypeScript pretty: path:line:col - error TSxxxx: message
    const tscColon = /^(.+?):(\d+):(\d+)\s*-\s*(error|warning)\s+(TS\d+):\s*(.+)$/i.exec(trimmed);
    if (tscColon) {
      push({
        tool: 'tsc',
        file: tscColon[1],
        line: Number(tscColon[2]),
        column: Number(tscColon[3]),
        code: tscColon[5],
        message: tscColon[6]
      });
      continue;
    }

    // 3. ESLint file header + indented `line:col  error  message  rule`
    if (/^(?:[A-Za-z]:[\\/]|\/|\.{0,2}[\\/]?[\w.-]+[\\/]).+\.(?:[cm]?[jt]sx?|vue|svelte)$/i.test(trimmed) && !trimmed.includes(' ')) {
      currentEslintFile = trimmed;
      continue;
    }
    const eslintLine = /^(\d+):(\d+)\s+error\s+(.+?)(?:\s{2,}([\w@/-]+))?$/.exec(trimmed);
    if (eslintLine && currentEslintFile) {
      push({
        tool: 'eslint',
        file: currentEslintFile,
        line: Number(eslintLine[1]),
        column: Number(eslintLine[2]),
        code: eslintLine[4],
        message: eslintLine[3]
      });
      continue;
    }

    // 4. Vitest / Jest failure lines
    const vitestArrow = /^[❯>]\s+(.+?):(\d+):(\d+)\b(.*)$/.exec(trimmed);
    if (vitestArrow) {
      push({
        tool: 'test',
        file: vitestArrow[1],
        line: Number(vitestArrow[2]),
        column: Number(vitestArrow[3]),
        message: vitestArrow[4].trim() || 'Test assertion failed'
      });
      continue;
    }

    const failBanner = /^(?:FAIL|FAILED)\s+(.+?)(?:\s+-\s+(.+))?$/.exec(trimmed);
    if (failBanner) {
      push({
        tool: 'test',
        file: failBanner[1].split('::')[0],
        message: failBanner[2] ? `${failBanner[1]}: ${failBanner[2]}` : `Test failed: ${failBanner[1]}`
      });
      continue;
    }

    // 5. Python traceback: File "path", line N, in fn
    const pyTrace = /^File\s+"([^"]+)",\s+line\s+(\d+)(?:,\s+in\s+(.+))?$/.exec(trimmed);
    if (pyTrace) {
      const nextLine = lines[i + 1]?.trim();
      push({
        tool: 'python',
        file: pyTrace[1],
        line: Number(pyTrace[2]),
        message: nextLine ? `${pyTrace[3] ? `in ${pyTrace[3]}: ` : ''}${nextLine}` : `in ${pyTrace[3] || '<module>'}`
      });
      continue;
    }

    // 6. Generic compiler/bundler `path:line:col: error: message` (Go, Rust, esbuild, etc.)
    const genericColon = /^([^\s:][^:]*\.[a-zA-Z0-9]{1,8}):(\d+):(\d+):\s*(?:error:\s*)?(.+)$/.exec(trimmed);
    if (genericColon && !/^https?$/i.test(genericColon[1])) {
      push({
        tool: 'compiler',
        file: genericColon[1],
        line: Number(genericColon[2]),
        column: Number(genericColon[3]),
        message: genericColon[4]
      });
      continue;
    }

    // 7. Node / runtime top-level Error lines
    const runtimeError = /^((?:TypeError|ReferenceError|SyntaxError|RangeError|AssertionError|Error|ERR_[A-Z0-9_]+)(?:\s*\[[^\]]+\])?):\s*(.+)$/.exec(trimmed);
    if (runtimeError) {
      push({
        tool: 'runtime',
        code: runtimeError[1],
        message: runtimeError[2]
      });
    }
  }

  return results;
}

/**
 * Formats extracted errors as a concise block for the top of a failed `run_command`
 * observation, or returns `null` when no structured diagnostics were found.
 */
export function formatStructuredErrorsBlock(stdout: string, stderr: string): string | null {
  const errors = extractStructuredErrors(stdout, stderr);
  if (errors.length === 0) return null;
  const formatted = errors.map((err) => {
    const loc = err.file
      ? `${err.file}${err.line !== undefined ? `:${err.line}${err.column !== undefined ? `:${err.column}` : ''}` : ''}`
      : err.tool;
    const code = err.code ? ` [${err.code}]` : '';
    return `- ${loc}${code}: ${err.message}`;
  });
  return `[structured errors (${errors.length})]\n${formatted.join('\n')}`;
}
