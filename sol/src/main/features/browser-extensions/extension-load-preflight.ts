import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { chromiumExtensionImportCompatibility } from '@inspector/profile-extractor'

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function readManifest(extensionPath: string): Record<string, unknown> {
  const manifestPath = join(extensionPath, 'manifest.json')
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch (error) {
    throw new Error(`manifest.json could not be read: ${errorMessage(error)}`)
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('manifest.json must contain a JSON object.')
  }
  return parsed as Record<string, unknown>
}

export function extensionPathLoadError(extensionPath: string): string | null {
  try {
    if (!existsSync(extensionPath)) return 'path does not exist'
    if (!statSync(extensionPath).isDirectory()) return 'path is not a directory'

    const manifest = readManifest(extensionPath)
    const compatibility = chromiumExtensionImportCompatibility(manifest)
    if (!compatibility.supported) return compatibility.reason
    return null
  } catch (error) {
    return errorMessage(error)
  }
}

export function assertExtensionPathCanLoad(extensionPath: string): void {
  const loadError = extensionPathLoadError(extensionPath)
  if (loadError) throw new Error(loadError)
}
