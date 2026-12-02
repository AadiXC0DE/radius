import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter, join } from 'node:path'
import { homedir } from 'node:os'

const require = createRequire(import.meta.url)

export function resolveGeminiCliEntry(): string {
  const entry = (require('electron') as typeof import('electron')).app?.isPackaged
    ? join(process.resourcesPath, 'gemini-cli', 'bundle', 'gemini.js')
    : join(require.resolve('@google/gemini-cli/package.json'), '..', 'bundle', 'gemini.js')
  if (!existsSync(entry)) throw new Error('Radius could not locate the bundled Gemini CLI.')
  return entry
}

export function geminiSettingsPath(): string {
  return join(process.env.GEMINI_CLI_HOME || homedir(), '.gemini', 'settings.json')
}

function shellQuote(value: string): string {
  return "'" + value.replaceAll("'", "'\"'\"'") + "'"
}

let launcherDirectory: string | undefined

export function terminalPathWithGemini(userData: string, path: string | undefined): string {
  if (!launcherDirectory) {
    const directory = join(userData, 'agent-runtime-bin')
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const windows = process.platform === 'win32'
    const launcher = join(directory, windows ? 'gemini.cmd' : 'gemini')
    const entry = resolveGeminiCliEntry()
    const script = windows
      ? '@echo off\r\nset "ELECTRON_RUN_AS_NODE=1"\r\n"'
        + process.execPath.replaceAll('%', '%%') + '" "' + entry.replaceAll('%', '%%') + '" %*\r\n'
      : '#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec '
        + shellQuote(process.execPath) + ' ' + shellQuote(entry) + ' "$@"\n'
    // Publish atomically if another Radius process shares this app data root.
    const temporary = join(directory, `.gemini-${process.pid}`)
    writeFileSync(temporary, script, { mode: 0o700 })
    renameSync(temporary, launcher)
    launcherDirectory = directory
  }
  return path ? [launcherDirectory, path].join(delimiter) : launcherDirectory
}
