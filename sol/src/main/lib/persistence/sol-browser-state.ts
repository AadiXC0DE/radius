import {
  chmodSync,
  existsSync,
  mkdirSync,
} from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

import { migrateDefaultSolHome } from './sol-home-migration.ts'

const SOL_BROWSER_HOME_MODE = 0o700
const SOL_HOME_ENV = 'SOL_HOME'
const LEGACY_SOL_BROWSER_HOME_ENV = 'SOL_BROWSER_HOME'

export function expandSolBrowserHomePath(value: string): string {
  if (value === '~') return homedir()
  if (value.startsWith('~/')) return path.join(homedir(), value.slice(2))
  return value
}

export function ensureSolBrowserDir(dir: string): string {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: SOL_BROWSER_HOME_MODE })
  try {
    chmodSync(dir, SOL_BROWSER_HOME_MODE)
  } catch {
    // Directory mode updates can fail on some filesystems; creation above still succeeds.
  }
  return dir
}

function configuredSolBrowserHome(): string | null {
  const solHome = process.env[SOL_HOME_ENV]?.trim()
  if (solHome) return expandSolBrowserHomePath(solHome)

  const legacyHome = process.env[LEGACY_SOL_BROWSER_HOME_ENV]?.trim()
  if (legacyHome) return expandSolBrowserHomePath(legacyHome)

  return null
}

export function solBrowserHome(): string {
  const configuredHome = configuredSolBrowserHome()
  return ensureSolBrowserDir(configuredHome ?? migrateDefaultSolHome())
}

export function solBrowserStateDir(): string {
  return ensureSolBrowserDir(path.join(solBrowserHome(), 'state'))
}

export function solBrowserStatePath(fileName: string): string {
  return path.join(solBrowserStateDir(), fileName)
}

export function solPiSessionsRoot(): string {
  return ensureSolBrowserDir(path.join(solBrowserHome(), 'pi-sessions'))
}
