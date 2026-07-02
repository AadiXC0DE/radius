import { existsSync, readFileSync, watch, type FSWatcher } from 'node:fs'
import path from 'node:path'

import { solBrowserHome } from '@main/lib/persistence/sol-browser-state'

/**
 * Hand-declared chat defaults from `~/.sol/settings.toml`. This file is the
 * user-authored source of truth for new-chat identity — which harness model
 * (and intelligence/speed) a fresh conversation starts with. Per-conversation
 * picks never write here; only the user (or a future Settings UI) does.
 *
 * Expected shape:
 *
 *   [chat]
 *   default_model = "claude-code/opus-4-8"
 *   intelligence = "xhigh"
 *   speed = "fast"
 *
 * Parsing is deliberately forgiving: unknown sections/keys are ignored and a
 * malformed file yields `null` rather than an error, because a typo in a
 * hand-edited file must never break settings fan-out. Model/level validity is
 * enforced downstream by the runtime-selection resolver (catalog membership +
 * clamps), not here.
 */
export type SolDeclaredChatDefaults = {
  model?: string
  intelligenceLevel?: string
  speed?: string
}

const SETTINGS_TOML_FILE = 'settings.toml'

export function solSettingsTomlPath(): string {
  return path.join(solBrowserHome(), SETTINGS_TOML_FILE)
}

function stripComment(line: string): string {
  let quoted = false
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (char === '"') quoted = !quoted
    if (char === '#' && !quoted) return line.slice(0, index)
  }
  return line
}

function parseScalar(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (trimmed.startsWith('"')) {
    if (!trimmed.endsWith('"') || trimmed.length < 2) return undefined
    try {
      const parsed = JSON.parse(trimmed) as unknown
      return typeof parsed === 'string' && parsed.trim() ? parsed.trim() : undefined
    } catch {
      return undefined
    }
  }
  return trimmed
}

const CHAT_DEFAULT_KEYS: Record<string, keyof SolDeclaredChatDefaults> = {
  default_model: 'model',
  model: 'model',
  intelligence: 'intelligenceLevel',
  intelligence_level: 'intelligenceLevel',
  speed: 'speed',
}

export function parseSolDeclaredChatDefaults(toml: string): SolDeclaredChatDefaults | null {
  const defaults: SolDeclaredChatDefaults = {}
  let inChatSection = false
  for (const rawLine of toml.split(/\r?\n/)) {
    const line = stripComment(rawLine).trim()
    if (!line) continue
    if (line.startsWith('[')) {
      inChatSection = line === '[chat]'
      continue
    }
    if (!inChatSection) continue
    const separatorIndex = line.indexOf('=')
    if (separatorIndex <= 0) continue
    const key = line.slice(0, separatorIndex).trim()
    const field = CHAT_DEFAULT_KEYS[key]
    if (!field) continue
    const value = parseScalar(line.slice(separatorIndex + 1))
    if (value) defaults[field] = value
  }
  return Object.keys(defaults).length > 0 ? defaults : null
}

export function readSolDeclaredChatDefaults(): SolDeclaredChatDefaults | null {
  try {
    const filePath = solSettingsTomlPath()
    if (!existsSync(filePath)) return null
    return parseSolDeclaredChatDefaults(readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

/**
 * Watch the sol home for settings.toml edits so hand edits propagate to open
 * surfaces without a restart. Watches the directory (the file may not exist
 * yet) and debounces editor write bursts.
 */
export function watchSolSettingsToml(onChange: () => void): () => void {
  let watcher: FSWatcher | null = null
  let debounceTimer: NodeJS.Timeout | null = null
  try {
    watcher = watch(solBrowserHome(), (_eventType, fileName) => {
      if (fileName !== SETTINGS_TOML_FILE) return
      if (debounceTimer) clearTimeout(debounceTimer)
      debounceTimer = setTimeout(onChange, 150)
    })
  } catch {
    // Watching is best-effort; the file is still re-read on every payload build.
    return () => {}
  }
  return () => {
    if (debounceTimer) clearTimeout(debounceTimer)
    watcher?.close()
  }
}
