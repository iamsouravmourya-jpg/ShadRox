/**
 * Shared classification for generated / lock / binary files.
 *
 * Used by the editor (mute lockfiles, hide Format, Explorer noise filter) and
 * by Source Control (exclude lockfiles/binaries from AI commit diffs).
 */

export function baseName(path: string): string {
  const clean = path.replace(/\\/g, '/').replace(/\/+$/, '');
  return clean.split('/').pop() ?? clean;
}

const LOCKFILES = new Set([
  'pnpm-lock.yaml',
  'bun.lock',
  'bun.lockb',
  'package-lock.json',
  'yarn.lock',
  'npm-shrinkwrap.json',
  'composer.lock',
  'gemfile.lock',
  'poetry.lock',
  'cargo.lock'
]);

/** Lockfiles are machine-generated dependency pins — never useful in a diff. */
export function isLockfile(path: string): boolean {
  return LOCKFILES.has(baseName(path).toLowerCase());
}

/** `*.tsbuildinfo` and Next's `next-env.d.ts` are generated build noise. */
export function isGeneratedNoise(path: string): boolean {
  const name = baseName(path).toLowerCase();
  return name.endsWith('.tsbuildinfo') || name === 'next-env.d.ts';
}

/** Lockfiles + generated build noise: the Explorer "hide noise" filter target. */
export function isExplorerNoise(path: string): boolean {
  return isLockfile(path) || isGeneratedNoise(path);
}

const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'icns',
  'svg', 'pdf', 'eps', 'psd', 'ai', 'sketch',
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  'mp3', 'mp4', 'wav', 'mov', 'avi', 'webm', 'ogg',
  'zip', 'gz', 'tar', 'rar', '7z', 'bz2',
  'exe', 'dll', 'so', 'dylib', 'bin', 'wasm',
  'pyc', 'class', 'jar', 'o', 'obj', 'lib',
  'db', 'sqlite', 'sqlite3', 'pack', 'idx'
]);

/** Binary assets have no meaningful text diff. */
export function isBinaryPath(path: string): boolean {
  const name = baseName(path).toLowerCase();
  const dot = name.lastIndexOf('.');
  if (dot < 0) return false;
  return BINARY_EXTENSIONS.has(name.slice(dot + 1));
}

/** Files that should never be sent to the AI as a raw diff. */
export function isDiffExcluded(path: string): boolean {
  return isLockfile(path) || isBinaryPath(path);
}