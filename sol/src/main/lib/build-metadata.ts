import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { SolBrowserBuildMetadata } from '@shared/updates/contracts'
import { readSolBrowserBuildMetadata } from '../../../build/sol-build-metadata.ts'

let cached: SolBrowserBuildMetadata | null = null

function readPackageMetadata(): Record<string, unknown> {
  try {
    const packagePath = join(app.getAppPath(), 'package.json')
    return JSON.parse(readFileSync(packagePath, 'utf8')) as Record<string, unknown>
  } catch (error) {
    console.warn('[build] Failed to read Radius Browser package metadata:', error)
    return {}
  }
}

export function getSolBrowserBuildMetadata(): SolBrowserBuildMetadata {
  if (cached) return cached
  cached = readSolBrowserBuildMetadata(readPackageMetadata(), { isPackaged: app.isPackaged })
  return cached
}
