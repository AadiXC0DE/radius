import * as React from 'react'

import { createExternalStore } from '@renderer/shared/state/create-external-store'

import {
  DEFAULT_TERMINAL_DOCK_HEIGHT_PX,
  DEFAULT_TERMINAL_INSTANCE_ID,
} from './terminal-constants'
import {
  createDefaultTerminalTabs,
  createTerminalInstanceId,
} from './terminal-tabs-state'
import type { TerminalTab } from './terminal-types'

/**
 * Per-conversation terminal dock UI state that survives the dock's
 * unmount. Only the active tab's React tree is rendered, so dock
 * open/height and the terminal tab list must live outside the
 * component or every tab switch closes the dock while its ptys keep
 * running invisibly.
 *
 * Two key granularities, matching the previous in-component semantics:
 * - UI (open/height) keyed by scope:conversation — survives the
 *   attached project changing.
 * - Tabs (list/active/ordinal) keyed by scope:conversation:project —
 *   resets when the attached project changes, like the old
 *   `resetTerminalTabs` effect.
 *
 * Entries are evicted when the owning browser tab is destroyed (see
 *  `registerTabDestroyedCleanup` call sites).
 */
export interface TerminalDockUiEntry {
  isOpen: boolean
  heightPx: number
}

export interface TerminalDockTabsEntry {
  tabs: TerminalTab[]
  activeInstanceId: string
  nextOrdinal: number
}

const uiStore = createExternalStore<ReadonlyMap<string, TerminalDockUiEntry>>({
  initial: new Map(),
})
const tabsStore = createExternalStore<ReadonlyMap<string, TerminalDockTabsEntry>>({
  initial: new Map(),
})

const defaultUiEntries = new Map<number, TerminalDockUiEntry>()

function defaultUiEntry(defaultHeightPx: number): TerminalDockUiEntry {
  let entry = defaultUiEntries.get(defaultHeightPx)
  if (!entry) {
    entry = { isOpen: false, heightPx: defaultHeightPx }
    defaultUiEntries.set(defaultHeightPx, entry)
  }
  return entry
}

const DEFAULT_TABS_ENTRY: TerminalDockTabsEntry = {
  tabs: createDefaultTerminalTabs(),
  activeInstanceId: DEFAULT_TERMINAL_INSTANCE_ID,
  nextOrdinal: 2,
}
const defaultTabsEntries = new Map<string, TerminalDockTabsEntry>([
  [DEFAULT_TERMINAL_INSTANCE_ID, DEFAULT_TABS_ENTRY],
])

function defaultTabsEntry(initialInstanceId: string = DEFAULT_TERMINAL_INSTANCE_ID): TerminalDockTabsEntry {
  const normalized = initialInstanceId.trim() || DEFAULT_TERMINAL_INSTANCE_ID
  const cached = defaultTabsEntries.get(normalized)
  if (cached) return cached
  const entry = {
    tabs: [{ instanceId: normalized, ordinal: 1 }],
    activeInstanceId: normalized,
    nextOrdinal: 2,
  }
  defaultTabsEntries.set(normalized, entry)
  return entry
}

function cloneTabsEntry(entry: TerminalDockTabsEntry): TerminalDockTabsEntry {
  return {
    tabs: entry.tabs.map((tab) => ({ ...tab })),
    activeInstanceId: entry.activeInstanceId,
    nextOrdinal: entry.nextOrdinal,
  }
}

function initialTabsEntry(
  initialInstanceId?: string,
  initialEntry?: TerminalDockTabsEntry | null,
): TerminalDockTabsEntry {
  return initialEntry ? cloneTabsEntry(initialEntry) : defaultTabsEntry(initialInstanceId)
}

export function useTerminalDockUi(
  uiKey: string,
  defaultHeightPx: number = DEFAULT_TERMINAL_DOCK_HEIGHT_PX,
): TerminalDockUiEntry {
  const entries = React.useSyncExternalStore(uiStore.subscribe, uiStore.getSnapshot)
  return entries.get(uiKey) ?? defaultUiEntry(defaultHeightPx)
}

export function updateTerminalDockUi(
  uiKey: string,
  updater: (entry: TerminalDockUiEntry) => TerminalDockUiEntry,
  defaultHeightPx: number = DEFAULT_TERMINAL_DOCK_HEIGHT_PX,
): void {
  uiStore.setState((previous) => {
    const current = previous.get(uiKey) ?? defaultUiEntry(defaultHeightPx)
    const next = updater(current)
    if (next === current) return previous
    const map = new Map(previous)
    map.set(uiKey, next)
    return map
  })
}

export function getTerminalDockUi(
  uiKey: string,
  defaultHeightPx: number = DEFAULT_TERMINAL_DOCK_HEIGHT_PX,
): TerminalDockUiEntry {
  return uiStore.getSnapshot().get(uiKey) ?? defaultUiEntry(defaultHeightPx)
}

export function useTerminalDockTabs(
  tabsKey: string,
  initialInstanceId?: string,
  initialEntry?: TerminalDockTabsEntry | null,
): TerminalDockTabsEntry {
  const entries = React.useSyncExternalStore(tabsStore.subscribe, tabsStore.getSnapshot)
  return entries.get(tabsKey) ?? initialTabsEntry(initialInstanceId, initialEntry)
}

export function updateTerminalDockTabs(
  tabsKey: string,
  updater: (entry: TerminalDockTabsEntry) => TerminalDockTabsEntry,
  initialInstanceId?: string,
  initialEntry?: TerminalDockTabsEntry | null,
): void {
  tabsStore.setState((previous) => {
    const current = previous.get(tabsKey) ?? initialTabsEntry(initialInstanceId, initialEntry)
    const next = updater(current)
    if (next === current) return previous
    const map = new Map(previous)
    map.set(tabsKey, next)
    return map
  })
}

export function resetTerminalDockTabs(
  tabsKey: string,
  replacementInstanceId: string = createTerminalInstanceId(),
): void {
  updateTerminalDockTabs(
    tabsKey,
    () => cloneTabsEntry(defaultTabsEntry(replacementInstanceId)),
    replacementInstanceId,
  )
}

/** Drop all dock state for a conversation (ui + per-project tabs entries). */
export function evictTerminalDockState(uiKey: string): void {
  uiStore.setState((previous) => {
    if (!previous.has(uiKey)) return previous
    const map = new Map(previous)
    map.delete(uiKey)
    return map
  })
  tabsStore.setState((previous) => {
    const prefix = `${uiKey}:`
    let map: Map<string, TerminalDockTabsEntry> | null = null
    for (const key of previous.keys()) {
      if (!key.startsWith(prefix)) continue
      map ??= new Map(previous)
      map.delete(key)
    }
    return map ?? previous
  })
}
