import type { ApiRequest, ApiResponse } from './_http.js';
import { sendJson } from './_http.js';

export const RELEASES_VERSION = '0.1.5';

export interface ReleaseArtifact {
  id: string;
  platform: 'windows' | 'macos' | 'linux';
  label: string;
  arch: string;
  format: string;
  filename: string;
  url: string;
  verifyCommand: string;
  notes: string;
}

export function getPublicReleasesCatalog() {
  const baseUrl =
    process.env.RELEASES_BASE_URL?.trim().replace(/\/+$/, '') ||
    `https://github.com/iamsouravmourya-jpg/ShadRox/releases/download/v${RELEASES_VERSION}`;
  const notesUrl = `https://github.com/iamsouravmourya-jpg/ShadRox/releases/tag/v${RELEASES_VERSION}`;

  const winName = `ShadRox-v${RELEASES_VERSION}-Setup.exe`;
  const macName = `ShadRox-v${RELEASES_VERSION}-arm64-x64.dmg`;
  const linuxAppImage = `ShadRox-v${RELEASES_VERSION}-x86_64.AppImage`;
  const linuxDeb = `ShadRox-v${RELEASES_VERSION}_amd64.deb`;

  const artifacts: ReleaseArtifact[] = [
    {
      id: 'windows-nsis',
      platform: 'windows',
      label: 'Windows 10 / 11',
      arch: '64-bit (x64)',
      format: '.exe Installer',
      filename: winName,
      url: process.env.WINDOWS_INSTALLER_URL?.trim() || `${baseUrl}/${winName}`,
      verifyCommand: `Get-FileHash .\\${winName} -Algorithm SHA512`,
      notes: 'Unsigned beta build — click More info → Run anyway if Windows SmartScreen prompts.'
    },
    {
      id: 'macos-dmg',
      platform: 'macos',
      label: 'macOS',
      arch: 'Apple Silicon & Intel',
      format: '.dmg Universal',
      filename: macName,
      url: process.env.MACOS_INSTALLER_URL?.trim() || `${baseUrl}/${macName}`,
      verifyCommand: `shasum -a 512 ~/Downloads/${macName}`,
      notes: 'macOS 13 Ventura or newer. Drag ShadRox.app into Applications.'
    },
    {
      id: 'linux-appimage',
      platform: 'linux',
      label: 'Linux (AppImage)',
      arch: 'x86_64',
      format: '.AppImage',
      filename: linuxAppImage,
      url: process.env.LINUX_APPIMAGE_URL?.trim() || `${baseUrl}/${linuxAppImage}`,
      verifyCommand: `sha256sum ${linuxAppImage} && chmod +x ${linuxAppImage}`,
      notes: 'Portable binary for Ubuntu, Fedora, Arch, and NixOS.'
    },
    {
      id: 'linux-deb',
      platform: 'linux',
      label: 'Linux (Debian / Ubuntu)',
      arch: 'amd64',
      format: '.deb Package',
      filename: linuxDeb,
      url: process.env.LINUX_DEB_URL?.trim() || `${baseUrl}/${linuxDeb}`,
      verifyCommand: `sudo apt install ./${linuxDeb}`,
      notes: 'Installs desktop entry and system launcher integration.'
    }
  ];

  return {
    version: RELEASES_VERSION,
    releaseDate: '2026-11-25',
    notesUrl,
    checksumFeedUrl: `${baseUrl}/latest.yml`,
    loginRequired: false,
    artifacts
  };
}

export async function publicReleasesHandler(_req: ApiRequest, res: ApiResponse): Promise<void> {
  sendJson(res, 200, getPublicReleasesCatalog());
}
