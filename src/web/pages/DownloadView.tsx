import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Fingerprint,
  HardDrive,
  KeyRound,
  ShieldAlert,
  SquareTerminal
} from 'lucide-react';
import { webApi } from '../apiClient';
import type { ReleaseArtifact, ReleasesCatalog } from '../types';

const FALLBACK_CATALOG: ReleasesCatalog = {
  version: '0.1.5',
  releaseDate: '2026-04-15',
  notesUrl: 'https://github.com/iamsouravmourya-jpg/ShadRox/releases/tag/v0.1.5',
  checksumFeedUrl: 'https://github.com/iamsouravmourya-jpg/ShadRox/releases/download/v0.1.5/latest.yml',
  loginRequired: false,
  artifacts: [
    {
      id: 'win-x64-nsis',
      platform: 'windows',
      label: 'Windows 10 & 11 (Installer)',
      arch: 'x64',
      format: '.exe',
      filename: 'ShadRox-v0.1.5-Setup.exe',
      url: 'https://github.com/iamsouravmourya-jpg/ShadRox/releases/download/v0.1.5/ShadRox-v0.1.5-Setup.exe',
      verifyCommand: 'Get-FileHash .\\ShadRox-v0.1.5-Setup.exe -Algorithm SHA512',
      notes: 'Unsigned beta installer — choose More info -> Run anyway on SmartScreen.'
    },
    {
      id: 'mac-universal-dmg',
      platform: 'macos',
      label: 'macOS Apple Silicon & Intel',
      arch: 'universal',
      format: '.dmg',
      filename: 'ShadRox-v0.1.5-universal.dmg',
      url: 'https://github.com/iamsouravmourya-jpg/ShadRox/releases/download/v0.1.5/ShadRox-v0.1.5-universal.dmg',
      verifyCommand: 'shasum -a 512 ShadRox-v0.1.5-universal.dmg',
      notes: 'macOS 13+ Ventura and newer.'
    },
    {
      id: 'linux-x64-appimage',
      platform: 'linux',
      label: 'Linux AppImage (Portable)',
      arch: 'x86_64',
      format: '.AppImage',
      filename: 'ShadRox-v0.1.5.AppImage',
      url: 'https://github.com/iamsouravmourya-jpg/ShadRox/releases/download/v0.1.5/ShadRox-v0.1.5.AppImage',
      verifyCommand: 'sha512sum ShadRox-v0.1.5.AppImage',
      notes: 'chmod +x ShadRox-v0.1.5.AppImage && ./ShadRox-v0.1.5.AppImage'
    },
    {
      id: 'linux-x64-deb',
      platform: 'linux',
      label: 'Debian / Ubuntu Package',
      arch: 'amd64',
      format: '.deb',
      filename: 'shadrox_0.1.5_amd64.deb',
      url: 'https://github.com/iamsouravmourya-jpg/ShadRox/releases/download/v0.1.5/shadrox_0.1.5_amd64.deb',
      verifyCommand: 'sha512sum shadrox_0.1.5_amd64.deb',
      notes: 'sudo apt install ./shadrox_0.1.5_amd64.deb'
    }
  ]
};

function detectPreferredPlatform(): 'windows' | 'macos' | 'linux' {
  if (typeof navigator === 'undefined') return 'windows';
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('mac')) return 'macos';
  if (ua.includes('linux')) return 'linux';
  return 'windows';
}

export function DownloadView({ onNavigate }: { onNavigate: (path: string) => void }) {
  const [catalog, setCatalog] = useState<ReleasesCatalog>(FALLBACK_CATALOG);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const preferredPlatform = detectPreferredPlatform();

  useEffect(() => {
    let active = true;
    webApi
      .getReleases()
      .then((data) => {
        if (active && data?.artifacts?.length) setCatalog(data);
      })
      .catch(() => {
        /* keep fallback catalog so download always renders */
      });
    return () => {
      active = false;
    };
  }, []);

  const primaryArtifact: ReleaseArtifact =
    catalog.artifacts.find((a) => a.platform === preferredPlatform) ?? catalog.artifacts[0];

  const copyCommand = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      /* ignore clipboard refusal */
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="mx-auto max-w-3xl text-center">
        <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">
          Public Release · No Account Required · v{catalog.version}
        </p>
        <h1 className="font-display mt-3 text-4xl font-bold tracking-[-0.03em] text-ink sm:text-5xl">
          Download ShadRox Desktop IDE
        </h1>
        <p className="mt-4 text-[16px] text-ink-3">
          Direct installers for Windows, macOS, and Linux. Zero sign-in required to download and
          start coding locally with BYOK.
        </p>

        <div className="mt-7 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <a
            href={primaryArtifact.url}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-accent-strong px-6 py-3.5 text-sm font-semibold text-white shadow-md transition-opacity hover:opacity-90 sm:w-auto whitespace-nowrap shrink-0"
          >
            <Download className="h-4 w-4" />
            Download {primaryArtifact.label} ({primaryArtifact.format})
          </a>
          <a
            href={catalog.notesUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-line bg-surface px-5 py-3.5 text-sm font-semibold text-ink transition-colors hover:border-line-2 sm:w-auto whitespace-nowrap shrink-0"
          >
            Release Notes
            <ExternalLink className="h-4 w-4 text-ink-3" />
          </a>
        </div>
        <p className="mt-3 font-mono text-xs text-ink-4">{primaryArtifact.filename}</p>
      </div>

      {/* All Platforms Grid */}
      <div className="mt-12 grid gap-4 md:grid-cols-2">
        {catalog.artifacts.map((artifact) => (
          <article
            key={artifact.id}
            className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-6"
          >
            <div>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-accent">
                    {artifact.platform} · {artifact.arch}
                  </span>
                  <h2 className="mt-1 font-display text-lg font-bold text-ink">{artifact.label}</h2>
                </div>
                <span className="rounded-lg border border-line bg-base-2 px-2.5 py-1 font-mono text-xs text-ink-2">
                  {artifact.format}
                </span>
              </div>
              <p className="mt-2 font-mono text-xs break-all text-ink-3">{artifact.filename}</p>
              <p className="mt-2 text-xs leading-relaxed text-ink-4">{artifact.notes}</p>
            </div>

            <div className="mt-5 space-y-3 border-t border-line pt-4">
              <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-base-2 px-3 py-2">
                <code className="min-w-0 truncate font-mono text-[11px] text-ink-2">
                  {artifact.verifyCommand}
                </code>
                <button
                  type="button"
                  onClick={() => void copyCommand(artifact.id, artifact.verifyCommand)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink-2 hover:text-ink cursor-pointer"
                >
                  {copiedId === artifact.id ? (
                    <>
                      <Check className="h-3 w-3 text-ok" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Copy SHA-512
                    </>
                  )}
                </button>
              </div>
              <a
                href={artifact.url}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-accent-line bg-accent-soft px-4 py-2.5 text-xs font-semibold text-accent transition-colors hover:bg-accent/20"
              >
                <Download className="h-3.5 w-3.5" />
                Direct Download ({artifact.filename})
              </a>
            </div>
          </article>
        ))}
      </div>

      {/* Integrity & SmartScreen Guide */}
      <section
        id="verify"
        className="mt-12 grid gap-6 rounded-2xl border border-line bg-surface p-6 sm:p-8 lg:grid-cols-2"
      >
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-warn">
            <ShieldAlert className="h-4 w-4" />
            Windows SmartScreen Note
          </div>
          <h2 className="mt-2 font-display text-xl font-bold text-ink">
            Unsigned indie installer click-through
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-3">
            Until an EV code-signing certificate is attached, Windows SmartScreen displays a prompt
            for <code className="font-mono text-ink-2">{FALLBACK_CATALOG.artifacts[0].filename}</code>.
            Click <strong className="text-ink">More info</strong> →{' '}
            <strong className="text-ink">Run anyway</strong> only after checking the SHA-512 hash.
          </p>
        </div>

        <div className="rounded-xl border border-line bg-base-2 p-5">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wider text-ink-3">
            <span className="inline-flex items-center gap-1.5">
              <Fingerprint className="h-4 w-4 text-accent" />
              SHA-512 Feed
            </span>
            <a
              href={catalog.checksumFeedUrl}
              target="_blank"
              rel="noreferrer"
              className="text-accent hover:underline"
            >
              latest.yml ↗
            </a>
          </div>
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2.5 font-mono text-xs text-ink-2">
            <SquareTerminal className="h-4 w-4 shrink-0 text-accent" />
            <span className="truncate">{primaryArtifact.verifyCommand}</span>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 text-xs text-ink-3">
            <div className="flex items-start gap-2">
              <HardDrive className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
              <span>Local project files stay on your machine.</span>
            </div>
            <div className="flex items-start gap-2">
              <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ok" />
              <span>
                Upgrade to Starter (₹649) anytime in{' '}
                <a
                  href="/billing"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate('/billing');
                  }}
                  className="text-accent underline"
                >
                  Billing
                </a>
                .
              </span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
