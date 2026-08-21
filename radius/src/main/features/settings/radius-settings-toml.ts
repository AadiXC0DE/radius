import { existsSync, readFileSync, watch, type FSWatcher } from 'node:fs'
import path from 'node:path'

import { radiusBrowserHome } from '@main/lib/persistence/radius-browser-state'
import { writeUtf8Atomic } from '@main/lib/encoding/safe-utf8'
import {
  captureSettingsWatcherFailure,
  settingsWatcherFailureDiagnostics,
} from '@main/lib/observability/settings-watcher-failure'
import {
  isAgentPermissionSetting,
  type AgentPermissionSetting,
} from '@shared/chat/agent-permission-settings'

/**
 * Hand-declared chat defaults from `~/.radius/settings.toml`. This file is the
 * user-authored source of truth for new-chat identity — which harness model
 * (and intelligence/speed) a fresh conversation starts with, and the shared
 * default permission policy. Per-conversation picks never write
 * here; only the user (or the Settings UI) does.
 *
 * Expected shape:
 *
 *   [chat]
 *   default_model = "claude-code/opus-4-8"
 *   effort = "xhigh"
 *   speed = "fast"
 *   permissions = "auto"   # manual | auto | full | bypass
 *
 *   [agents.codex-bridge]
 *   network_access = true
 *
 * Parsing is deliberately forgiving: unknown sections/keys are ignored and a
 * malformed file yields `null` rather than an error, because a typo in a
 * hand-edited file must never break settings fan-out. Model/level validity is
 * enforced downstream by the runtime-selection resolver (catalog membership +
 * clamps), not here; permission values are the exception since the enum is
 * closed — unknown values are dropped at parse.
 */
export type RadiusDeclaredChatDefaults = {
  model?: string
  intelligenceLevel?: string
  speed?: string
  /** Shared permission policy for every runtime provider. */
  permissions?: AgentPermissionSetting
  /** Per-runtime-provider network access from `[agents.<provider>]`. */
  agentNetworkAccess?: Record<string, boolean>
}

const SETTINGS_TOML_FILE = 'settings.toml'

type RadiusSettingsWatcher = Pick<FSWatcher, 'close' | 'on'>
type RadiusSettingsWatchFactory = (
  directory: string,
  listener: (eventType: string, fileName: string | Buffer | null) => void,
) => RadiusSettingsWatcher

const createRadiusSettingsWatcher: RadiusSettingsWatchFactory = (directory, listener) =>
  watch(directory, listener)

export function radiusSettingsTomlPath(): string {
  return path.join(radiusBrowserHome(), SETTINGS_TOML_FILE)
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

type ChatDefaultField = 'model' | 'intelligenceLevel' | 'speed' | 'permissions'

const CHAT_DEFAULT_KEYS: Record<string, ChatDefaultField> = {
  default_model: 'model',
  model: 'model',
  effort: 'intelligenceLevel',
  default_effort: 'intelligenceLevel',
  intelligence: 'intelligenceLevel',
  intelligence_level: 'intelligenceLevel',
  speed: 'speed',
  permissions: 'permissions',
}

/** Canonical TOML key written for each declared-default field. */
const CHAT_FIELD_TOML_KEYS: Record<ChatDefaultField, string> = {
  model: 'default_model',
  intelligenceLevel: 'effort',
  speed: 'speed',
  permissions: 'permissions',
}

const CHAT_FIELD_ORDER: readonly ChatDefaultField[] = [
  'model',
  'intelligenceLevel',
  'speed',
  'permissions',
]

const AGENT_SECTION_PATTERN = /^\[agents\.([A-Za-z0-9_-]+)\]$/

function agentSectionHeader(provider: string): string {
  return `[agents.${provider}]`
}

export function parseRadiusDeclaredChatDefaults(toml: string): RadiusDeclaredChatDefaults | null {
  const defaults: RadiusDeclaredChatDefaults = {}
  const legacyAgentPermissions: Record<string, AgentPermissionSetting> = {}
  let section: { kind: 'chat' } | { kind: 'agent'; provider: string } | null = null
  for (const rawLine of toml.split(/\r?\n/)) {
    const line = stripComment(rawLine).trim()
    if (!line) continue
    if (line.startsWith('[')) {
      const agentMatch = AGENT_SECTION_PATTERN.exec(line)
      section = line === '[chat]'
        ? { kind: 'chat' }
        : agentMatch
          ? { kind: 'agent', provider: agentMatch[1] }
          : null
      continue
    }
    if (!section) continue
    const separatorIndex = line.indexOf('=')
    if (separatorIndex <= 0) continue
    const key = line.slice(0, separatorIndex).trim()
    const value = parseScalar(line.slice(separatorIndex + 1))
    if (!value) continue
    if (section.kind === 'chat') {
      const field = CHAT_DEFAULT_KEYS[key]
      if (field === 'permissions') {
        if (isAgentPermissionSetting(value)) defaults.permissions = value
      } else if (field) {
        defaults[field] = value
      }
    } else {
      if (key === 'permissions' && isAgentPermissionSetting(value)) {
        legacyAgentPermissions[section.provider] = value
      } else if (key === 'network_access' && (value === 'true' || value === 'false')) {
        defaults.agentNetworkAccess = {
          ...defaults.agentNetworkAccess,
          [section.provider]: value === 'true',
        }
      }
    }
  }

  // Backwards compatibility for settings written before permissions became a
  // single chat-wide default. Prefer the declared model's provider, then the
  // first valid legacy entry, so old files immediately present one consistent
  // value without being rewritten behind the user's back.
  if (!defaults.permissions) {
    const declaredProvider = defaults.model?.split('/', 1)[0]
    const legacyPermissions = (declaredProvider ? legacyAgentPermissions[declaredProvider] : undefined)
      ?? Object.values(legacyAgentPermissions)[0]
    if (legacyPermissions) defaults.permissions = legacyPermissions
  }
  return Object.keys(defaults).length > 0 ? defaults : null
}

function chatDefaultLine(field: ChatDefaultField, value: string): string {
  // JSON.stringify yields a valid TOML basic string for our simple values.
  return `${CHAT_FIELD_TOML_KEYS[field]} = ${JSON.stringify(value)}`
}

/**
 * Upsert a single key into one section of an existing TOML document,
 * preserving every other section, key, and comment. When the section is
 * absent it is appended; when it exists but lacks the key the new line is
 * inserted directly under the header. `matchesKey` decides which existing
 * declaration counts as the same key (so read-side aliases update in place).
 */
function upsertSectionKey(
  source: string,
  sectionHeader: string,
  nextLine: string,
  matchesKey: (key: string) => boolean,
): string {
  const lines = source.split(/\r?\n/)
  const headerIndex = lines.findIndex((line) => stripComment(line).trim() === sectionHeader)

  if (headerIndex === -1) {
    const base = source.replace(/\s*$/, '')
    return `${base ? `${base}\n\n` : ''}${sectionHeader}\n${nextLine}\n`
  }

  let sectionEnd = lines.length
  for (let index = headerIndex + 1; index < lines.length; index += 1) {
    if (stripComment(lines[index]).trim().startsWith('[')) {
      sectionEnd = index
      break
    }
  }

  for (let index = headerIndex + 1; index < sectionEnd; index += 1) {
    const content = stripComment(lines[index]).trim()
    const separatorIndex = content.indexOf('=')
    if (separatorIndex <= 0) continue
    if (matchesKey(content.slice(0, separatorIndex).trim())) {
      lines[index] = nextLine
      return lines.join('\n')
    }
  }

  lines.splice(headerIndex + 1, 0, nextLine)
  return lines.join('\n')
}

/**
 * Upsert a single `[chat]` key. Mirrors the forgiving read semantics: any key
 * alias mapping to the same field (e.g. `model` vs `default_model`) is treated
 * as the same declaration and updated in place.
 */
export function upsertChatSectionKey(
  source: string,
  field: ChatDefaultField,
  value: string,
): string {
  return upsertSectionKey(
    source,
    '[chat]',
    chatDefaultLine(field, value),
    (key) => CHAT_DEFAULT_KEYS[key] === field,
  )
}

/**
 * Persist hand-declared new-chat defaults into `~/.radius/settings.toml`, creating
 * the file (and `[chat]` section) if needed. This is the write side the Settings
 * UI drives; the file watcher then fans the change back out through the settings
 * payload. Only provided fields are touched — omitted fields keep whatever the
 * user (or a prior write) put there.
 */
export function writeRadiusDeclaredChatDefaults(update: RadiusDeclaredChatDefaults): void {
  const filePath = radiusSettingsTomlPath()
  let source = ''
  try {
    if (existsSync(filePath)) source = readFileSync(filePath, 'utf8')
  } catch {
    source = ''
  }

  let next = source
  for (const field of CHAT_FIELD_ORDER) {
    const value = update[field]?.trim()
    if (value) next = upsertChatSectionKey(next, field, value)
  }

  if (next === source) return
  writeUtf8Atomic(filePath, next.endsWith('\n') ? next : `${next}\n`)
}

/**
 * Persist the permission policy shared by every runtime provider. Kept as a
 * dedicated entry point for the Settings router even though it writes the
 * scalar `[chat] permissions` field alongside the other chat defaults.
 */
export function writeRadiusChatPermissions(setting: AgentPermissionSetting): void {
  writeRadiusDeclaredChatDefaults({ permissions: setting })
}

/**
 * Persist one provider's network-access preference into its `[agents.<provider>]`
 * section. An absent declaration is interpreted by supporting harnesses as their
 * product default; Codex defaults it to enabled.
 */
export function writeRadiusAgentNetworkAccess(provider: string, enabled: boolean): void {
  const filePath = radiusSettingsTomlPath()
  let source = ''
  try {
    if (existsSync(filePath)) source = readFileSync(filePath, 'utf8')
  } catch {
    source = ''
  }

  const next = upsertSectionKey(
    source,
    agentSectionHeader(provider),
    `network_access = ${enabled ? 'true' : 'false'}`,
    (key) => key === 'network_access',
  )

  if (next === source) return
  writeUtf8Atomic(filePath, next.endsWith('\n') ? next : `${next}\n`)
}

export function readRadiusDeclaredChatDefaults(): RadiusDeclaredChatDefaults | null {
  try {
    const filePath = radiusSettingsTomlPath()
    if (!existsSync(filePath)) return null
    return parseRadiusDeclaredChatDefaults(readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

/**
 * Watch the radius home for settings.toml edits so hand edits propagate to open
 * surfaces without a restart. Watches the directory (the file may not exist
 * yet) and debounces editor write bursts.
 */
export function watchRadiusSettingsToml(
  onChange: () => void,
  createWatcher: RadiusSettingsWatchFactory = createRadiusSettingsWatcher,
): () => void {
  let watcher: RadiusSettingsWatcher | null = null
  let debounceTimer: NodeJS.Timeout | null = null

  const closeWatcher = (candidate: RadiusSettingsWatcher): void => {
    if (watcher !== candidate) return
    watcher = null
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = null
    try {
      candidate.close()
    } catch {
      // The watcher has already failed; cleanup remains best effort.
    }
  }

  try {
    const activeWatcher = createWatcher(radiusBrowserHome(), (_eventType, fileName) => {
      if (fileName !== SETTINGS_TOML_FILE) return
      if (debounceTimer) clearTimeout(debounceTimer)
      debounceTimer = setTimeout(onChange, 150)
    })
    watcher = activeWatcher
    activeWatcher.on('error', (error) => {
      closeWatcher(activeWatcher)
      console.warn(
        '[settings] Radius settings watcher failed; live reload disabled',
        settingsWatcherFailureDiagnostics(error),
      )
      captureSettingsWatcherFailure('radius-settings', error)
    })
  } catch (error) {
    captureSettingsWatcherFailure('radius-settings', error)
    // Watching is best-effort; the file is still re-read on every payload build.
    return () => {}
  }
  return () => {
    if (watcher) closeWatcher(watcher)
  }
}
