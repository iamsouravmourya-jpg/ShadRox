import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function parseVersionParts(versionStr) {
  return versionStr.split('.').map((part) => Number.parseInt(part, 10) || 0);
}

function compareVersionsDesc(a, b) {
  const pa = parseVersionParts(a);
  const pb = parseVersionParts(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function findMakeAppx() {
  const envOverride = process.env.MAKEAPPX_PATH || process.env.MAKEAPPPX_PATH;
  if (envOverride && fs.existsSync(envOverride)) {
    return envOverride;
  }

  const kitsBinDir = 'C:\\Program Files (x86)\\Windows Kits\\10\\bin';
  if (fs.existsSync(kitsBinDir)) {
    try {
      const versions = fs.readdirSync(kitsBinDir)
        .filter((entry) => /^\d+(?:\.\d+)+$/.test(entry))
        .sort(compareVersionsDesc);
      for (const ver of versions) {
        for (const arch of ['x64', 'arm64', 'x86']) {
          const candidate = path.join(kitsBinDir, ver, arch, 'makeappx.exe');
          if (fs.existsSync(candidate)) return candidate;
        }
      }
    } catch {
      /* ignore unreadable Kits folder */
    }
  }

  try {
    const found = execFileSync('where', ['makeappx'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    if (found && fs.existsSync(found)) return found;
  } catch {
    /* not on PATH */
  }

  throw new Error(
    'Could not find makeappx.exe. Install the Windows 10/11 SDK (Windows Kits\\10\\bin\\*\\x64\\makeappx.exe), '
    + 'add makeappx.exe to PATH, or set MAKEAPPX_PATH before running build:msix.'
  );
}

const projectDir = path.resolve(process.cwd());
const pkg = JSON.parse(fs.readFileSync(path.join(projectDir, 'package.json'), 'utf8'));
const unpackedDir = path.join(projectDir, 'dist_desktop', 'win-unpacked');
const msixStaging = path.join(projectDir, 'dist_desktop', 'msix-staging');
const manifestSource = path.join(projectDir, 'scripts', 'msix', 'AppxManifest.xml');
const outputMsix = path.join(projectDir, 'dist_desktop', `ShadRox-v${pkg.version}.msix`);
const makeappx = findMakeAppx();

// Clean staging
fs.rmSync(msixStaging, { recursive: true, force: true });
fs.mkdirSync(msixStaging, { recursive: true });

// Copy unpacked app files
for (const entry of fs.readdirSync(unpackedDir)) {
  const src = path.join(unpackedDir, entry);
  const dest = path.join(msixStaging, entry);
  if (fs.statSync(src).isDirectory()) {
    fs.cpSync(src, dest, { recursive: true });
  } else {
    fs.cpSync(src, dest);
  }
}

// Copy manifest
fs.cpSync(manifestSource, path.join(msixStaging, 'AppxManifest.xml'));

// Copy icon to staging root (referenced by manifest)
const iconSource = path.join(projectDir, 'assets', 'icon.png');
if (fs.existsSync(iconSource)) {
  fs.cpSync(iconSource, path.join(msixStaging, 'icon.png'));
}

// Remove existing output if present
fs.rmSync(outputMsix, { force: true });

// Pack MSIX
console.log(`Packing MSIX with ${makeappx}...`);
execFileSync(makeappx, ['pack', '/o', '/d', msixStaging, '/p', outputMsix], { stdio: 'inherit' });

console.log(`MSIX created: ${outputMsix}`);
