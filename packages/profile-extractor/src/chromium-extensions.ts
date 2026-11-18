import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const CHROMIUM_EXTENSION_ID_PATTERN = /^[a-p]{32}$/

export type ChromiumExtensionInstallation = {
  id: string
  name?: string
  version?: string
  manifestVersion: 2 | 3
  versionDirectory: string
  path: string
  /** Pinned to the source browser's toolbar; null when the profile records no pinning state. */
  pinnedInSource: boolean | null
  fromStore?: boolean
  /** Explicit source grant only; discovery must not grant file access. */
  allowFileAccessInSource?: boolean
}

export type ChromiumExtensionImportCompatibility =
  | { supported: true }
  | { supported: false; reason: string }

type ChromiumExtensionPreferences = {
  extensions?: {
    settings?: Record<string, {
      state?: unknown
      from_webstore?: unknown
      file_access?: unknown
      disable_reasons?: unknown
      newAllowFileAccess?: unknown
    }>
    pinned_extensions?: unknown
  }
}

function readJsonObject(path: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null
  } catch {
    return null
  }
}

function readPreferences(profilePath: string): ChromiumExtensionPreferences {
  // Chrome splits extension prefs across two files: tracked prefs such as
  // extensions.settings live in "Secure Preferences" (macOS/Windows), while
  // extensions.pinned_extensions stays in "Preferences". Merge both, with the
  // secure file winning per extension id.
  const plain = readJsonObject(join(profilePath, 'Preferences')) as ChromiumExtensionPreferences | null
  const secure = readJsonObject(join(profilePath, 'Secure Preferences')) as ChromiumExtensionPreferences | null
  return {
    extensions: {
      settings: {
        ...plain?.extensions?.settings,
        ...secure?.extensions?.settings,
      },
      pinned_extensions: Array.isArray(plain?.extensions?.pinned_extensions)
        ? plain.extensions.pinned_extensions
        : secure?.extensions?.pinned_extensions,
    },
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function compareVersionLike(left: string, right: string): number {
  const leftParts = left.split(/[^0-9]+/).filter(Boolean).map(Number)
  const rightParts = right.split(/[^0-9]+/).filter(Boolean).map(Number)
  const length = Math.max(leftParts.length, rightParts.length)
  for (let index = 0; index < length; index += 1) {
    const diff = (leftParts[index] ?? 0) - (rightParts[index] ?? 0)
    if (diff !== 0) return diff
  }
  return left.localeCompare(right)
}

function enabledByPreferences(
  preferences: ChromiumExtensionPreferences,
  extensionId: string,
): boolean {
  const setting = preferences.extensions?.settings?.[extensionId]
  const state = setting?.state
  if (typeof state === 'number' && state === 0) return false
  // Modern Chrome drops the numeric state and records disablement as a
  // non-empty disable_reasons list instead.
  const disableReasons = setting?.disable_reasons
  if (Array.isArray(disableReasons) && disableReasons.length > 0) return false
  return true
}

function pinnedExtensionIds(preferences: ChromiumExtensionPreferences): Set<string> | null {
  const pinned = preferences.extensions?.pinned_extensions
  if (!Array.isArray(pinned)) return null
  return new Set(pinned.filter((entry): entry is string => typeof entry === 'string'))
}

function extensionManifest(path: string): Record<string, unknown> | null {
  const manifest = readJsonObject(join(path, 'manifest.json'))
  if (!manifest) return null
  return typeof manifest.manifest_version === 'number' ? manifest : null
}

function manifestHasOwnKey(manifest: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(manifest, key)
}

export function chromiumExtensionImportCompatibility(
  manifest: Record<string, unknown>,
): ChromiumExtensionImportCompatibility {
  const manifestVersion = manifest.manifest_version
  if (manifestVersion !== 2 && manifestVersion !== 3) {
    return {
      supported: false,
      reason: typeof manifestVersion === 'number'
        ? `Manifest version ${manifestVersion} is not supported.`
        : 'Manifest version is missing or invalid.',
    }
  }

  if (manifestHasOwnKey(manifest, 'app')) {
    return {
      supported: false,
      reason: 'Chrome Apps are not supported by Radius extension import.',
    }
  }

  if (manifestHasOwnKey(manifest, 'theme')) {
    return {
      supported: false,
      reason: 'Chrome themes are not supported by Radius extension import.',
    }
  }

  if (manifestHasOwnKey(manifest, 'export')) {
    return {
      supported: false,
      reason: 'Chrome shared modules are not supported by Radius extension import.',
    }
  }

  return { supported: true }
}

function latestVersionDirectory(extensionRoot: string): ChromiumExtensionInstallation | null {
  let versions: Array<{
    versionDirectory: string
    path: string
    manifest: Record<string, unknown>
    compatibility: ChromiumExtensionImportCompatibility
    mtimeMs: number
  }>
  try {
    versions = readdirSync(extensionRoot)
      .map((versionDirectory) => {
        const path = join(extensionRoot, versionDirectory)
        const manifest = isDirectory(path) ? extensionManifest(path) : null
        if (!manifest) return null
        const compatibility = chromiumExtensionImportCompatibility(manifest)
        return {
          versionDirectory,
          path,
          manifest,
          compatibility,
          mtimeMs: statSync(path).mtimeMs,
        }
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
      .sort((left, right) => {
        const leftVersion = typeof left.manifest.version === 'string' ? left.manifest.version : left.versionDirectory
        const rightVersion = typeof right.manifest.version === 'string' ? right.manifest.version : right.versionDirectory
        const versionDiff = compareVersionLike(leftVersion, rightVersion)
        return versionDiff === 0 ? left.mtimeMs - right.mtimeMs : versionDiff
      })
  } catch {
    return null
  }

  const latest = versions.at(-1)
  if (!latest) return null
  if (!latest.compatibility.supported) return null
  return {
    id: '',
    name: typeof latest.manifest.name === 'string' ? latest.manifest.name : undefined,
    version: typeof latest.manifest.version === 'string' ? latest.manifest.version : undefined,
    manifestVersion: latest.manifest.manifest_version as 2 | 3,
    versionDirectory: latest.versionDirectory,
    path: resolve(latest.path),
    pinnedInSource: null,
  }
}

export function discoverChromiumExtensions(profilePath: string): ChromiumExtensionInstallation[] {
  const extensionRoot = join(profilePath, 'Extensions')
  if (!existsSync(extensionRoot) || !isDirectory(extensionRoot)) return []

  const preferences = readPreferences(profilePath)
  const pinnedIds = pinnedExtensionIds(preferences)
  let extensionIds: string[]
  try {
    extensionIds = readdirSync(extensionRoot)
  } catch {
    return []
  }
  return extensionIds
    .filter((extensionId) => CHROMIUM_EXTENSION_ID_PATTERN.test(extensionId))
    .filter((extensionId) => enabledByPreferences(preferences, extensionId))
    .map((extensionId): ChromiumExtensionInstallation | null => {
      const installation = latestVersionDirectory(join(extensionRoot, extensionId))
      return installation
        ? {
            ...installation,
            id: extensionId,
            ...(typeof preferences.extensions?.settings?.[extensionId]?.from_webstore === 'boolean'
              ? { fromStore: preferences.extensions.settings[extensionId].from_webstore as boolean } : {}),
            pinnedInSource: pinnedIds === null ? null : pinnedIds.has(extensionId),
            allowFileAccessInSource: preferences.extensions?.settings?.[extensionId]?.newAllowFileAccess === true
              || preferences.extensions?.settings?.[extensionId]?.file_access === true,
          }
        : null
    })
    .filter((entry): entry is ChromiumExtensionInstallation => entry !== null)
}

export function chromiumExtensionCount(profilePath: string): number {
  return discoverChromiumExtensions(profilePath).length
}
