import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { RadiusBrowserBuildMetadata } from '@shared/updates/contracts'
import { readRadiusBrowserBuildMetadata } from '../../../build/radius-build-metadata.ts'

let cached: RadiusBrowserBuildMetadata | null = null

function readPackageMetadata(): Record<string, unknown> {
  try {
    const packagePath = join(app.getAppPath(), 'package.json')
    return JSON.parse(readFileSync(packagePath, 'utf8')) as Record<string, unknown>
  } catch (error) {
    console.warn('[build] Failed to read Radius Browser package metadata:', error)
    return {}
  }
}

export function getRadiusBrowserBuildMetadata(): RadiusBrowserBuildMetadata {
  if (cached) return cached
  cached = readRadiusBrowserBuildMetadata(readPackageMetadata(), { isPackaged: app.isPackaged })
  return cached
}
