export const APP_VERSION = '0.1.5'

export const RELEASES_URL = 'https://github.com/iamsouravmourya-jpg/ShadRox/releases'

export const LATEST_RELEASE_URL = `https://github.com/iamsouravmourya-jpg/ShadRox/releases/tag/v${APP_VERSION}`

const BASE_RELEASE_URL =
  process.env.NEXT_PUBLIC_RELEASES_BASE_URL?.trim().replace(/\/+$/, '') ||
  `https://github.com/iamsouravmourya-jpg/ShadRox/releases/download/v${APP_VERSION}`

export const WINDOWS_DOWNLOAD_URL =
  process.env.NEXT_PUBLIC_INSTALLER_URL?.trim() || `${BASE_RELEASE_URL}/ShadRox-v${APP_VERSION}-Setup.exe`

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
] as const