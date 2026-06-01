import {
  chmodSync,
  existsSync,
  mkdirSync,
} from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

const SOL_BROWSER_HOME_MODE = 0o700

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

export function solBrowserHome(): string {
  const envRoot = process.env.SOL_BROWSER_HOME?.trim()
  return ensureSolBrowserDir(envRoot ? expandSolBrowserHomePath(envRoot) : path.join(homedir(), '.sol-browser'))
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
