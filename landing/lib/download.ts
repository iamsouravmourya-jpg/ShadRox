export const APP_VERSION = '0.1.4'

export const RELEASES_URL = 'https://github.com/iamsouravmourya-jpg/ShadRox/releases'

export const LATEST_RELEASE_URL = `https://github.com/iamsouravmourya-jpg/ShadRox/releases/tag/v${APP_VERSION}`

const BASE_RELEASE_URL =
  process.env.NEXT_PUBLIC_RELEASES_BASE_URL?.trim().replace(/\/+$/, '') ||
  `https://github.com/iamsouravmourya-jpg/ShadRox/releases/download/v${APP_VERSION}`

export const WINDOWS_DOWNLOAD_URL =
  process.env.NEXT_PUBLIC_INSTALLER_URL?.trim() || `${BASE_RELEASE_URL}/ShadRox-v${APP_VERSION}-Setup.exe`

export const MACOS_DOWNLOAD_URL = `${BASE_RELEASE_URL}/ShadRox-v${APP_VERSION}-universal.dmg`

export const LINUX_APPIMAGE_URL = `${BASE_RELEASE_URL}/ShadRox-v${APP_VERSION}.AppImage`

export const LINUX_DEB_URL = `${BASE_RELEASE_URL}/shadrox_${APP_VERSION}_amd64.deb`

export const INSTALLER_DOWNLOAD_URL =
  process.env.NEXT_PUBLIC_INSTALLER_URL?.trim() || WINDOWS_DOWNLOAD_URL

export const DOWNLOAD_ARTIFACTS = [
  {
    id: 'windows',
    platform: 'Windows 10 & 11 (64-bit)',
    format: '.exe',
    filename: `ShadRox-v${APP_VERSION}-Setup.exe`,
    url: WINDOWS_DOWNLOAD_URL,
    verify: `Get-FileHash .\\ShadRox-v${APP_VERSION}-Setup.exe -Algorithm SHA512`,
  },
  {
    id: 'macos',
    platform: 'macOS Apple Silicon & Intel',
    format: '.dmg',
    filename: `ShadRox-v${APP_VERSION}-universal.dmg`,
    url: MACOS_DOWNLOAD_URL,
    verify: `shasum -a 512 ShadRox-v${APP_VERSION}-universal.dmg`,
  },
  {
    id: 'linux-appimage',
    platform: 'Linux (Portable AppImage)',
    format: '.AppImage',
    filename: `ShadRox-v${APP_VERSION}.AppImage`,
    url: LINUX_APPIMAGE_URL,
    verify: `sha512sum ShadRox-v${APP_VERSION}.AppImage`,
  },
  {
    id: 'linux-deb',
    platform: 'Debian / Ubuntu',
    format: '.deb',
    filename: `shadrox_${APP_VERSION}_amd64.deb`,
    url: LINUX_DEB_URL,
    verify: `sha512sum shadrox_${APP_VERSION}_amd64.deb`,
  },
] as const
