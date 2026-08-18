import React from 'react'

import {
  formatShortcutById,
  normalizeAcceleratorForCompare,
  type BrowserKeybindingsSnapshot,
  type BrowserShortcutId,
  type BrowserShortcutSnapshotEntry,
} from '@shared/shortcuts/contracts'

export const WEBSITE_KEYBINDING_EVENT = 'browser-shell:website-keybinding'

export type WebsiteKeybindingEventDetail = {
  accelerator: string
  defaultPrevented: boolean
}

let snapshot: BrowserKeybindingsSnapshot | null = null
let subscriptionStarted = false
let unsubscribeMain: (() => void) | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function setSnapshot(next: BrowserKeybindingsSnapshot): void {
  snapshot = next
  emit()
}

export function ensureKeybindingsSubscription(): void {
  if (subscriptionStarted || typeof window === 'undefined') return
  const api = window.browserShell
  if (
    !api
    || typeof api.getKeybindingsSnapshot !== 'function'
    || typeof api.onKeybindingsUpdated !== 'function'
  ) {
    return
  }
  subscriptionStarted = true
  void api.getKeybindingsSnapshot()
    .then(setSnapshot)
    .catch(() => {})
  unsubscribeMain = api.onKeybindingsUpdated(setSnapshot)
}

export function subscribeKeybindings(listener: () => void): () => void {
  ensureKeybindingsSubscription()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && unsubscribeMain) {
      unsubscribeMain()
      unsubscribeMain = null
      subscriptionStarted = false
    }
  }
}

export function getKeybindingsSnapshot(): BrowserKeybindingsSnapshot | null {
  ensureKeybindingsSubscription()
  return snapshot
}

export function getShortcutDisplay(id: BrowserShortcutId): string | null {
  const entry = snapshot?.commands.find((command) => command.id === id)
  if (entry) return entry.display
  return formatShortcutById(id)
}

export function getShortcutEntry(id: BrowserShortcutId): BrowserShortcutSnapshotEntry | null {
  return snapshot?.commands.find((command) => command.id === id) ?? null
}

export function findWebsiteShortcutEntry(
  accelerator: string,
): BrowserShortcutSnapshotEntry | null {
  ensureKeybindingsSubscription()
  const normalized = normalizeAcceleratorForCompare(accelerator)
  if (!normalized) return null
  return snapshot?.commands.find((command) =>
    command.normalizedAccelerator === normalized ||
    command.normalizedAlternateAccelerators.includes(normalized)
  ) ?? null
}

export function useShortcutDisplay(id?: BrowserShortcutId): string | null {
  return React.useSyncExternalStore(
    subscribeKeybindings,
    () => (id ? getShortcutDisplay(id) : null),
    () => (id ? formatShortcutById(id) : null),
  )
}
