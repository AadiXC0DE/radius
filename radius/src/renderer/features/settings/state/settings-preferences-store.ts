import * as React from 'react'

import { applyRuntimeProviderModelsFromSettingsPreferences } from '@renderer/features/chat/runtime/browser-shell-runtime-provider-data'
import {
  agentHarnessModelCatalogsFromRuntimeCatalogs,
  agentHarnessRuntimeCatalogsFromSettingsPreferences,
  type AgentHarnessModelCatalogsByProvider,
  type AgentHarnessRuntimeCatalogsByProvider,
} from '@shared/agent-runtime/harness-model-catalog'
import { createExternalStore } from '@renderer/shared/state/create-external-store'
import {
  isAgentPermissionSetting,
  type AgentPermissionSetting,
} from '@shared/chat/agent-permission-settings'

const EMPTY_PREFERENCES: Record<string, unknown> = Object.freeze({})
const EMPTY_RUNTIME_MODEL_OVERRIDES: Record<string, unknown> = Object.freeze({})

type PendingDefaultPermissionsMutation = {
  id: number
  permissions: AgentPermissionSetting
}

/** Hand-declared new-chat identity from ~/.radius/settings.toml (see main's radius-settings-toml). */
export type DeclaredChatDefaults = {
  model?: string
  intelligenceLevel?: string
  speed?: string
  permissions?: AgentPermissionSetting
}

export type SettingsPreferencesSnapshot = {
  preferences: Record<string, unknown>
  piRuntimeModelOverrides: Record<string, unknown>
  agentHarnessRuntimeCatalogs: AgentHarnessRuntimeCatalogsByProvider
  agentHarnessModelCatalogs: AgentHarnessModelCatalogsByProvider
  declaredChatDefaults: DeclaredChatDefaults | null
  revision: number
  hydrated: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function declaredChatDefaultsFromPreferences(
  preferences: Record<string, unknown>,
): DeclaredChatDefaults | null {
  const raw = preferences.radiusChatDefaults
  if (!isRecord(raw)) return null
  const defaults: DeclaredChatDefaults = {}
  if (typeof raw.model === 'string' && raw.model) defaults.model = raw.model
  if (typeof raw.intelligenceLevel === 'string' && raw.intelligenceLevel) {
    defaults.intelligenceLevel = raw.intelligenceLevel
  }
  if (typeof raw.speed === 'string' && raw.speed) defaults.speed = raw.speed
  if (isAgentPermissionSetting(raw.permissions)) defaults.permissions = raw.permissions
  return Object.keys(defaults).length > 0 ? defaults : null
}

function runtimeModelOverridesFromPreferences(
  preferences: Record<string, unknown>,
): Record<string, unknown> {
  const overrides = preferences.piRuntimeModelOverrides
  return isRecord(overrides) ? overrides : EMPTY_RUNTIME_MODEL_OVERRIDES
}

function agentHarnessRuntimeCatalogsFromPreferences(
  preferences: Record<string, unknown>,
): AgentHarnessRuntimeCatalogsByProvider {
  return agentHarnessRuntimeCatalogsFromSettingsPreferences(preferences)
}

function normalizePreferences(
  preferences: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  return isRecord(preferences) ? preferences : EMPTY_PREFERENCES
}

function preferencesWithDefaultPermissions(
  preferences: Record<string, unknown>,
  permissions: AgentPermissionSetting,
): Record<string, unknown> {
  const currentDefaults = isRecord(preferences.radiusChatDefaults)
    ? preferences.radiusChatDefaults
    : EMPTY_PREFERENCES
  return {
    ...preferences,
    radiusChatDefaults: {
      ...currentDefaults,
      permissions,
    },
  }
}

export function settingsPreferencesSnapshotFromPreferences(
  preferences: Record<string, unknown> | null | undefined,
  previous?: SettingsPreferencesSnapshot,
): SettingsPreferencesSnapshot {
  const normalized = normalizePreferences(preferences)
  const agentHarnessRuntimeCatalogs = agentHarnessRuntimeCatalogsFromPreferences(normalized)
  return {
    preferences: normalized,
    piRuntimeModelOverrides: runtimeModelOverridesFromPreferences(normalized),
    agentHarnessRuntimeCatalogs,
    agentHarnessModelCatalogs: agentHarnessModelCatalogsFromRuntimeCatalogs(agentHarnessRuntimeCatalogs),
    declaredChatDefaults: declaredChatDefaultsFromPreferences(normalized),
    revision: (previous?.revision ?? 0) + 1,
    hydrated: true,
  }
}

export function settingsPreferencesRuntimeSignature(
  snapshot: Pick<
    SettingsPreferencesSnapshot,
    'piRuntimeModelOverrides' | 'agentHarnessRuntimeCatalogs' | 'declaredChatDefaults'
  >,
): string {
  return JSON.stringify([
    snapshot.piRuntimeModelOverrides,
    snapshot.agentHarnessRuntimeCatalogs,
    snapshot.declaredChatDefaults,
  ])
}

const INITIAL_SETTINGS_PREFERENCES_SNAPSHOT: SettingsPreferencesSnapshot = {
  preferences: EMPTY_PREFERENCES,
  piRuntimeModelOverrides: EMPTY_RUNTIME_MODEL_OVERRIDES,
  agentHarnessRuntimeCatalogs: {},
  agentHarnessModelCatalogs: {},
  declaredChatDefaults: null,
  revision: 0,
  hydrated: false,
}

type BrowserShellSettingsApi = Pick<
  Window['browserShell'],
  'getSettingsPreferences' | 'getSettingsPreferencesSync' | 'onSettingsPreferencesUpdated'
>

function getBrowserShellSettingsApi(): BrowserShellSettingsApi | null {
  if (typeof window === 'undefined') return null
  const api = window.browserShell
  if (
    typeof api?.getSettingsPreferencesSync !== 'function' ||
    typeof api?.getSettingsPreferences !== 'function' ||
    typeof api.onSettingsPreferencesUpdated !== 'function'
  ) {
    return null
  }
  return api
}

/**
 * Synchronous boot seed. `useSyncExternalStore` reads the snapshot during
 * the first render — before any subscription or async IPC can land — so a
 * fresh webContents would otherwise paint composer identity (default
 * model/effort/permissions) from hardcoded fallbacks and visibly repaint
 * once the real payload arrives (the new-tab effort flash). Reading the
 * payload synchronously here makes the very first snapshot hydrated.
 * Only surfaces with the full contentview preload have the sync API; the
 * extension-hosted internal pages have no synchronous IPC at all and stay
 * unhydrated here — they gate composer identity on hydration instead
 * (`runtimeDefaultsReady` in use-newtab-snapshot). The async fetch +
 * subscription in startSettingsPreferencesStore still run and converge.
 */
function readInitialSettingsPreferencesSnapshot(): SettingsPreferencesSnapshot {
  if (typeof window === 'undefined') return INITIAL_SETTINGS_PREFERENCES_SNAPSHOT
  const read = window.browserShell?.getSettingsPreferencesSync
  if (typeof read !== 'function') return INITIAL_SETTINGS_PREFERENCES_SNAPSHOT
  try {
    const preferences = read()
    if (!isRecord(preferences)) return INITIAL_SETTINGS_PREFERENCES_SNAPSHOT
    applyRuntimeProviderModelsFromSettingsPreferences(preferences)
    return settingsPreferencesSnapshotFromPreferences(preferences)
  } catch {
    return INITIAL_SETTINGS_PREFERENCES_SNAPSHOT
  }
}

const initialSettingsPreferencesSnapshot = readInitialSettingsPreferencesSnapshot()
const settingsPreferencesExternalStore = createExternalStore<SettingsPreferencesSnapshot>({
  initial: initialSettingsPreferencesSnapshot,
})

let authoritativePreferences = initialSettingsPreferencesSnapshot.preferences
let pendingDefaultPermissionsMutation: PendingDefaultPermissionsMutation | null = null
let nextDefaultPermissionsMutationId = 0
let latestDefaultPermissionsMutationId = 0

function publishSettingsPreferences(
  preferences: Record<string, unknown> | null | undefined,
): void {
  authoritativePreferences = normalizePreferences(preferences)
  const authoritativePermissions = declaredChatDefaultsFromPreferences(authoritativePreferences)?.permissions
  if (
    pendingDefaultPermissionsMutation &&
    authoritativePermissions === pendingDefaultPermissionsMutation.permissions
  ) {
    pendingDefaultPermissionsMutation = null
  }
  const effectivePreferences = pendingDefaultPermissionsMutation
    ? preferencesWithDefaultPermissions(
        authoritativePreferences,
        pendingDefaultPermissionsMutation.permissions,
      )
    : authoritativePreferences

  applyRuntimeProviderModelsFromSettingsPreferences(effectivePreferences)
  settingsPreferencesExternalStore.setState((previous) =>
    settingsPreferencesSnapshotFromPreferences(effectivePreferences, previous),
  )
}

function optimisticallySetDefaultChatPermissions(
  permissions: AgentPermissionSetting,
): number {
  const id = ++nextDefaultPermissionsMutationId
  latestDefaultPermissionsMutationId = id
  pendingDefaultPermissionsMutation = { id, permissions }
  publishSettingsPreferences(authoritativePreferences)
  return id
}

function reconcileDefaultChatPermissions(
  mutationId: number,
  preferences: Record<string, unknown> | null | undefined,
): void {
  // An older IPC response must never overwrite a newer optimistic choice.
  if (mutationId < latestDefaultPermissionsMutationId) return
  publishSettingsPreferences(preferences)
}

function rollbackDefaultChatPermissions(mutationId: number): void {
  if (
    mutationId !== latestDefaultPermissionsMutationId ||
    pendingDefaultPermissionsMutation?.id !== mutationId
  ) {
    return
  }
  pendingDefaultPermissionsMutation = null
  publishSettingsPreferences(authoritativePreferences)
}

function startSettingsPreferencesStore(): () => void {
  const api = getBrowserShellSettingsApi()
  if (!api) return () => {}

  let cancelled = false
  void api
    .getSettingsPreferences()
    .then((preferences) => {
      if (!cancelled) publishSettingsPreferences(preferences)
    })
    .catch(() => {
      if (!cancelled) publishSettingsPreferences(null)
    })

  const unsubscribe = api.onSettingsPreferencesUpdated((preferences) => {
    publishSettingsPreferences(preferences)
  })

  return () => {
    cancelled = true
    unsubscribe()
  }
}

let subscriberCount = 0
let stopSettingsPreferencesStore: (() => void) | null = null

export const settingsPreferencesStore = {
  getSnapshot: settingsPreferencesExternalStore.getSnapshot,
  optimisticallySetDefaultChatPermissions,
  reconcileDefaultChatPermissions,
  rollbackDefaultChatPermissions,
  subscribe(listener: () => void): () => void {
    const unsubscribe = settingsPreferencesExternalStore.subscribe(listener)
    subscriberCount += 1
    if (subscriberCount === 1) {
      stopSettingsPreferencesStore = startSettingsPreferencesStore()
    }
    return () => {
      unsubscribe()
      subscriberCount = Math.max(0, subscriberCount - 1)
      if (subscriberCount === 0) {
        stopSettingsPreferencesStore?.()
        stopSettingsPreferencesStore = null
      }
    }
  },
}

export function useSettingsPreferencesSnapshot(): SettingsPreferencesSnapshot {
  return React.useSyncExternalStore(
    settingsPreferencesStore.subscribe,
    settingsPreferencesStore.getSnapshot,
    settingsPreferencesStore.getSnapshot,
  )
}
