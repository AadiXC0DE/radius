import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { app } from 'electron'

import {
  BROWSER_SHORTCUTS,
  buildConflictList,
  formatShortcutForDisplay,
  getDefaultConflictPolicy,
  getDefaultShortcutAccelerator,
  getShortcut,
  isShortcutEnabledOnPlatform,
  isShortcutRemappable,
  normalizeAcceleratorForCompare,
  normalizeAcceleratorForElectron,
  parseAccelerator,
  type BrowserKeybindingsSnapshot,
  type BrowserShortcutConflictPolicy,
  type BrowserShortcutId,
  type BrowserShortcutSnapshotEntry,
} from '@shared/shortcuts/contracts'
import { writeJsonAtomic } from '../encoding/safe-utf8.ts'

const KEYBINDINGS_FILE = 'keybindings.json'
const STORE_VERSION = 1

type PlatformKeybindings = {
  overrides?: Partial<Record<BrowserShortcutId, string | null>>
  conflictPolicies?: Partial<Record<BrowserShortcutId, BrowserShortcutConflictPolicy>>
}

type KeybindingsFile = {
  version: 1
  platforms?: Partial<Record<NodeJS.Platform, PlatformKeybindings>>
}

export type ShortcutRegistrationStatus = {
  registered: boolean
  unavailable?: boolean
  error?: string
}

const registrationStatuses = new Map<BrowserShortcutId, ShortcutRegistrationStatus>()
const listeners = new Set<() => void>()

function keybindingsPath(): string {
  return join(app.getPath('userData'), KEYBINDINGS_FILE)
}

function emptyStore(): KeybindingsFile {
  return { version: STORE_VERSION, platforms: {} }
}

function isBrowserShortcutId(value: string): value is BrowserShortcutId {
  return Boolean(getShortcut(value as BrowserShortcutId))
}

function isConflictPolicy(value: unknown): value is BrowserShortcutConflictPolicy {
  return value === 'radius-first' || value === 'website-first' || value === 'prompt-after-website'
}

function sanitizePlatformKeybindings(input: unknown, platform: NodeJS.Platform): PlatformKeybindings {
  const source = input && typeof input === 'object' ? input as PlatformKeybindings : {}
  const overrides: Partial<Record<BrowserShortcutId, string | null>> = {}
  const conflictPolicies: Partial<Record<BrowserShortcutId, BrowserShortcutConflictPolicy>> = {}

  if (source.overrides && typeof source.overrides === 'object') {
    for (const [id, value] of Object.entries(source.overrides)) {
      if (!isBrowserShortcutId(id)) continue
      const shortcut = getShortcut(id)
      if (!shortcut || !isShortcutRemappable(shortcut)) continue
      if (value === null) {
        overrides[id] = null
        continue
      }
      if (typeof value !== 'string') continue
      const normalized = normalizeAcceleratorForElectron(value, platform)
      if (normalized) overrides[id] = normalized
    }
  }

  if (source.conflictPolicies && typeof source.conflictPolicies === 'object') {
    for (const [id, value] of Object.entries(source.conflictPolicies)) {
      if (!isBrowserShortcutId(id) || !isConflictPolicy(value)) continue
      const shortcut = getShortcut(id)
      if (!shortcut || !isShortcutRemappable(shortcut)) continue
      conflictPolicies[id] = value
    }
  }

  return { overrides, conflictPolicies }
}

function sanitizeStore(input: unknown): KeybindingsFile {
  const source = input && typeof input === 'object' ? input as KeybindingsFile : emptyStore()
  const platforms: Partial<Record<NodeJS.Platform, PlatformKeybindings>> = {}
  if (source.platforms && typeof source.platforms === 'object') {
    for (const [platform, value] of Object.entries(source.platforms)) {
      platforms[platform as NodeJS.Platform] = sanitizePlatformKeybindings(value, platform as NodeJS.Platform)
    }
  }
  return { version: STORE_VERSION, platforms }
}

function readStore(): KeybindingsFile {
  try {
    const path = keybindingsPath()
    if (!existsSync(path)) return emptyStore()
    return sanitizeStore(JSON.parse(readFileSync(path, 'utf-8')))
  } catch (error) {
    console.warn('[keybindings] failed to read keybindings store', error)
    return emptyStore()
  }
}

function writeStore(next: KeybindingsFile): void {
  writeJsonAtomic(keybindingsPath(), sanitizeStore(next), { space: 2, trailingNewline: false })
}

function getPlatformStore(
  store: KeybindingsFile,
  platform: NodeJS.Platform = process.platform,
): PlatformKeybindings {
  return store.platforms?.[platform] ?? { overrides: {}, conflictPolicies: {} }
}

function getEffectiveAccelerators(
  store: KeybindingsFile,
  platform: NodeJS.Platform = process.platform,
): Partial<Record<BrowserShortcutId, string | null>> {
  const platformStore = getPlatformStore(store, platform)
  const result: Partial<Record<BrowserShortcutId, string | null>> = {}
  for (const shortcut of BROWSER_SHORTCUTS) {
    if (!isShortcutEnabledOnPlatform(shortcut, platform)) continue
    const override = platformStore.overrides?.[shortcut.id]
    result[shortcut.id] = override === undefined
      ? getDefaultShortcutAccelerator(shortcut.id, platform)
      : override
  }
  return result
}

function getEffectiveConflictPolicy(
  id: BrowserShortcutId,
  store: KeybindingsFile,
  platform: NodeJS.Platform = process.platform,
): BrowserShortcutConflictPolicy {
  const shortcut = getShortcut(id)
  const defaultPolicy = shortcut ? getDefaultConflictPolicy(shortcut) : 'radius-first'
  return getPlatformStore(store, platform).conflictPolicies?.[id] ?? defaultPolicy
}

function getNormalizedAlternateAccelerators(
  id: BrowserShortcutId,
  accelerator: string | null,
  defaultAccelerator: string | null,
  platform: NodeJS.Platform,
): string[] {
  if (!accelerator || accelerator !== defaultAccelerator) return []
  const normalizedPrimary = normalizeAcceleratorForCompare(accelerator, platform)
  const shortcut = getShortcut(id)
  const seen = new Set<string>()
  return (shortcut?.alternateAccelerators ?? [])
    .map((alternate) => normalizeAcceleratorForCompare(alternate, platform))
    .filter((normalized): normalized is string => {
      if (!normalized || normalized === normalizedPrimary || seen.has(normalized)) {
        return false
      }
      seen.add(normalized)
      return true
    })
}

function isUnsafeBareKey(accelerator: string, platform: NodeJS.Platform): boolean {
  const parsed = parseAccelerator(accelerator, platform)
  if (!parsed) return true
  if (parsed.modifiers.length > 0) return false
  if (/^F\d{1,2}$/.test(parsed.key)) return false
  return !['Up', 'Down', 'Left', 'Right', 'Home', 'End', 'PageUp', 'PageDown'].includes(parsed.key)
}

function ensureShortcutCanUseAccelerator(
  id: BrowserShortcutId,
  accelerator: string,
  effectiveAccelerators: Partial<Record<BrowserShortcutId, string | null>>,
  platform: NodeJS.Platform,
): void {
  if (isUnsafeBareKey(accelerator, platform)) {
    throw new Error('Choose a shortcut that includes a modifier key.')
  }
  const conflicts = buildConflictList(id, accelerator, effectiveAccelerators, platform)
  const blocked = conflicts.find((conflict) => conflict.severity === 'blocked' && conflict.kind !== 'command')
  if (blocked) {
    throw new Error(`${formatShortcutForDisplay(accelerator)} is reserved for ${blocked.label}.`)
  }
}

function notifyChanged(): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch (error) {
      console.error('[keybindings] change listener threw', error)
    }
  }
}

export function onKeybindingsChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getEffectiveShortcutEntries(
  platform: NodeJS.Platform = process.platform,
): BrowserShortcutSnapshotEntry[] {
  const store = readStore()
  const effectiveAccelerators = getEffectiveAccelerators(store, platform)
  const entries: BrowserShortcutSnapshotEntry[] = []

  for (const shortcut of BROWSER_SHORTCUTS) {
    if (!isShortcutEnabledOnPlatform(shortcut, platform)) continue
    const accelerator = effectiveAccelerators[shortcut.id] ?? null
    const defaultAccelerator = getDefaultShortcutAccelerator(shortcut.id, platform)
    const status = registrationStatuses.get(shortcut.id)
    entries.push({
      id: shortcut.id,
      label: shortcut.label,
      description: shortcut.description,
      category: shortcut.category,
      accelerator,
      defaultAccelerator,
      display: accelerator ? formatShortcutForDisplay(accelerator) : null,
      defaultDisplay: defaultAccelerator ? formatShortcutForDisplay(defaultAccelerator) : null,
      normalizedAccelerator: normalizeAcceleratorForCompare(accelerator, platform),
      normalizedAlternateAccelerators: getNormalizedAlternateAccelerators(
        shortcut.id,
        accelerator,
        defaultAccelerator,
        platform,
      ),
      remappable: isShortcutRemappable(shortcut),
      conflictPolicy: getEffectiveConflictPolicy(shortcut.id, store, platform),
      defaultConflictPolicy: getDefaultConflictPolicy(shortcut),
      register: shortcut.register,
      target: shortcut.target,
      menu: shortcut.menu,
      conflicts: buildConflictList(shortcut.id, accelerator, effectiveAccelerators, platform),
      registration: status,
    })
  }

  return entries
}

export function getBrowserKeybindingsSnapshot(
  platform: NodeJS.Platform = process.platform,
): BrowserKeybindingsSnapshot {
  return {
    version: 1,
    platform,
    commands: getEffectiveShortcutEntries(platform),
  }
}

export function getEffectiveShortcutById(
  id: BrowserShortcutId,
  platform: NodeJS.Platform = process.platform,
): BrowserShortcutSnapshotEntry | null {
  return getEffectiveShortcutEntries(platform).find((entry) => entry.id === id) ?? null
}

export function setShortcutRegistrationStatus(
  id: BrowserShortcutId,
  status: ShortcutRegistrationStatus,
): void {
  registrationStatuses.set(id, status)
}

export function clearShortcutRegistrationStatuses(): void {
  registrationStatuses.clear()
}

export function setKeybindingOverride(
  id: BrowserShortcutId,
  accelerator: string | null,
  platform: NodeJS.Platform = process.platform,
): BrowserKeybindingsSnapshot {
  const shortcut = getShortcut(id)
  if (!shortcut) throw new Error(`Unknown shortcut: ${id}`)
  if (!isShortcutRemappable(shortcut)) throw new Error(`${shortcut.label} cannot be remapped.`)

  const store = readStore()
  const platforms = { ...(store.platforms ?? {}) }
  const current = sanitizePlatformKeybindings(platforms[platform], platform)
  const overrides = { ...(current.overrides ?? {}) }
  const conflictPolicies = { ...(current.conflictPolicies ?? {}) }
  const effectiveAccelerators = getEffectiveAccelerators(store, platform)

  if (accelerator === null) {
    overrides[id] = null
  } else {
    const normalized = normalizeAcceleratorForElectron(accelerator, platform)
    if (!normalized) throw new Error('That shortcut is not supported.')
    ensureShortcutCanUseAccelerator(id, normalized, effectiveAccelerators, platform)

    for (const conflict of buildConflictList(id, normalized, effectiveAccelerators, platform)) {
      if (conflict.kind !== 'command' || !conflict.remappable || !isBrowserShortcutId(conflict.id)) continue
      overrides[conflict.id] = null
    }
    const defaultAccelerator = getDefaultShortcutAccelerator(id, platform)
    const normalizedDefault = normalizeAcceleratorForElectron(defaultAccelerator, platform)
    if (normalizedDefault === normalized) {
      delete overrides[id]
    } else {
      overrides[id] = normalized
    }
  }

  platforms[platform] = { overrides, conflictPolicies }
  writeStore({ version: STORE_VERSION, platforms })
  notifyChanged()
  return getBrowserKeybindingsSnapshot(platform)
}

export function setKeybindingConflictPolicy(
  id: BrowserShortcutId,
  policy: BrowserShortcutConflictPolicy,
  platform: NodeJS.Platform = process.platform,
): BrowserKeybindingsSnapshot {
  const shortcut = getShortcut(id)
  if (!shortcut) throw new Error(`Unknown shortcut: ${id}`)
  if (!isShortcutRemappable(shortcut)) throw new Error(`${shortcut.label} cannot be changed.`)
  if (!isConflictPolicy(policy)) throw new Error(`Unknown conflict policy: ${policy}`)

  const store = readStore()
  const platforms = { ...(store.platforms ?? {}) }
  const current = sanitizePlatformKeybindings(platforms[platform], platform)
  const conflictPolicies = { ...(current.conflictPolicies ?? {}) }
  const defaultPolicy = getDefaultConflictPolicy(shortcut)
  if (policy === defaultPolicy) {
    delete conflictPolicies[id]
  } else {
    conflictPolicies[id] = policy
  }
  platforms[platform] = {
    overrides: { ...(current.overrides ?? {}) },
    conflictPolicies,
  }
  writeStore({ version: STORE_VERSION, platforms })
  notifyChanged()
  return getBrowserKeybindingsSnapshot(platform)
}

export function resetKeybinding(
  id: BrowserShortcutId,
  platform: NodeJS.Platform = process.platform,
): BrowserKeybindingsSnapshot {
  const store = readStore()
  const platforms = { ...(store.platforms ?? {}) }
  const current = sanitizePlatformKeybindings(platforms[platform], platform)
  const overrides = { ...(current.overrides ?? {}) }
  const conflictPolicies = { ...(current.conflictPolicies ?? {}) }
  delete overrides[id]
  delete conflictPolicies[id]
  platforms[platform] = { overrides, conflictPolicies }
  writeStore({ version: STORE_VERSION, platforms })
  notifyChanged()
  return getBrowserKeybindingsSnapshot(platform)
}

export function resetAllKeybindings(
  platform: NodeJS.Platform = process.platform,
): BrowserKeybindingsSnapshot {
  const store = readStore()
  const platforms = { ...(store.platforms ?? {}) }
  delete platforms[platform]
  writeStore({ version: STORE_VERSION, platforms })
  notifyChanged()
  return getBrowserKeybindingsSnapshot(platform)
}
