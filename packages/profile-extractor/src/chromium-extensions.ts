import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const CHROMIUM_EXTENSION_ID_PATTERN = /^[a-p]{32}$/

export type ChromiumExtensionInstallation = {
  id: string
  name?: string
  version?: string
  versionDirectory: string
  path: string
}

type ChromiumExtensionPreferences = {
  extensions?: {
    settings?: Record<string, {
      state?: unknown
    }>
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
  return readJsonObject(join(profilePath, 'Preferences')) as ChromiumExtensionPreferences | null ?? {}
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
  return typeof state === 'number' ? state !== 0 : true
}

function extensionManifest(path: string): Record<string, unknown> | null {
  const manifest = readJsonObject(join(path, 'manifest.json'))
  if (!manifest) return null
  return typeof manifest.manifest_version === 'number' ? manifest : null
}

function latestVersionDirectory(extensionRoot: string): ChromiumExtensionInstallation | null {
  const versions = readdirSync(extensionRoot)
    .map((versionDirectory) => {
      const path = join(extensionRoot, versionDirectory)
      const manifest = isDirectory(path) ? extensionManifest(path) : null
      if (!manifest) return null
      return {
        versionDirectory,
        path,
        manifest,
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

  const latest = versions.at(-1)
  if (!latest) return null
  return {
    id: '',
    name: typeof latest.manifest.name === 'string' ? latest.manifest.name : undefined,
    version: typeof latest.manifest.version === 'string' ? latest.manifest.version : undefined,
    versionDirectory: latest.versionDirectory,
    path: resolve(latest.path),
  }
}

export function discoverChromiumExtensions(profilePath: string): ChromiumExtensionInstallation[] {
  const extensionRoot = join(profilePath, 'Extensions')
  if (!existsSync(extensionRoot) || !isDirectory(extensionRoot)) return []

  const preferences = readPreferences(profilePath)
  return readdirSync(extensionRoot)
    .filter((extensionId) => CHROMIUM_EXTENSION_ID_PATTERN.test(extensionId))
    .filter((extensionId) => enabledByPreferences(preferences, extensionId))
    .map((extensionId) => {
      const installation = latestVersionDirectory(join(extensionRoot, extensionId))
      return installation ? { ...installation, id: extensionId } : null
    })
    .filter((entry): entry is ChromiumExtensionInstallation => entry !== null)
}

export function chromiumExtensionCount(profilePath: string): number {
  return discoverChromiumExtensions(profilePath).length
}
