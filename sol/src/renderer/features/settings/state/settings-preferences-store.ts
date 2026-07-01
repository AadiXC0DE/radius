import * as React from 'react'

import {
  PI_DEFAULT_INFERENCE_PROVIDER_ID,
  parsePiInferenceProviderId,
  type PiInferenceProviderId,
} from '@shared/pi/inference-providers'
import type { DefaultChatAgent, DefaultInferenceProvider } from '@shared/settings/contracts'
import { applyRuntimeProviderModelsFromSettingsPreferences } from '@renderer/features/chat/runtime/browser-shell-runtime-provider-data'
import {
  agentHarnessModelCatalogsFromRuntimeCatalogs,
  agentHarnessRuntimeCatalogsFromSettingsPreferences,
  type AgentHarnessModelCatalogsByProvider,
  type AgentHarnessRuntimeCatalogsByProvider,
} from '@shared/agent-runtime/harness-model-catalog'
import { createExternalStore } from '@renderer/shared/state/create-external-store'

const DEFAULT_CHAT_AGENT: DefaultChatAgent = 'Pi'
const EMPTY_PREFERENCES: Record<string, unknown> = Object.freeze({})
const EMPTY_RUNTIME_MODEL_OVERRIDES: Record<string, unknown> = Object.freeze({})

export type SettingsPreferencesSnapshot = {
  preferences: Record<string, unknown>
  defaultChatAgent: DefaultChatAgent
  defaultInferenceProvider: DefaultInferenceProvider
  piRuntimeModelOverrides: Record<string, unknown>
  agentHarnessRuntimeCatalogs: AgentHarnessRuntimeCatalogsByProvider
  agentHarnessModelCatalogs: AgentHarnessModelCatalogsByProvider
  revision: number
  hydrated: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function isDefaultChatAgent(value: unknown): value is DefaultChatAgent {
  return value === 'Pi'
}

function parseDefaultChatAgent(value: unknown): DefaultChatAgent {
  return isDefaultChatAgent(value) ? value : DEFAULT_CHAT_AGENT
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

export function settingsPreferencesSnapshotFromPreferences(
  preferences: Record<string, unknown> | null | undefined,
  previous?: SettingsPreferencesSnapshot,
): SettingsPreferencesSnapshot {
  const normalized = normalizePreferences(preferences)
  const agentHarnessRuntimeCatalogs = agentHarnessRuntimeCatalogsFromPreferences(normalized)
  return {
    preferences: normalized,
    defaultChatAgent: parseDefaultChatAgent(normalized.defaultChatAgent),
    defaultInferenceProvider: parsePiInferenceProviderId(normalized.defaultInferenceProvider),
    piRuntimeModelOverrides: runtimeModelOverridesFromPreferences(normalized),
    agentHarnessRuntimeCatalogs,
    agentHarnessModelCatalogs: agentHarnessModelCatalogsFromRuntimeCatalogs(agentHarnessRuntimeCatalogs),
    revision: (previous?.revision ?? 0) + 1,
    hydrated: true,
  }
}

export function settingsPreferencesRuntimeSignature(
  snapshot: Pick<
    SettingsPreferencesSnapshot,
    'defaultInferenceProvider' | 'piRuntimeModelOverrides' | 'agentHarnessRuntimeCatalogs'
  >,
): string {
  return JSON.stringify([
    snapshot.defaultInferenceProvider,
    snapshot.piRuntimeModelOverrides,
    snapshot.agentHarnessRuntimeCatalogs,
  ])
}

const INITIAL_SETTINGS_PREFERENCES_SNAPSHOT: SettingsPreferencesSnapshot = {
  preferences: EMPTY_PREFERENCES,
  defaultChatAgent: DEFAULT_CHAT_AGENT,
  defaultInferenceProvider: PI_DEFAULT_INFERENCE_PROVIDER_ID as PiInferenceProviderId,
  piRuntimeModelOverrides: EMPTY_RUNTIME_MODEL_OVERRIDES,
  agentHarnessRuntimeCatalogs: {},
  agentHarnessModelCatalogs: {},
  revision: 0,
  hydrated: false,
}

const settingsPreferencesExternalStore = createExternalStore<SettingsPreferencesSnapshot>({
  initial: INITIAL_SETTINGS_PREFERENCES_SNAPSHOT,
})

type BrowserShellSettingsApi = Pick<
  Window['browserShell'],
  'getSettingsPreferences' | 'onSettingsPreferencesUpdated'
>

function getBrowserShellSettingsApi(): BrowserShellSettingsApi | null {
  if (typeof window === 'undefined') return null
  const api = window.browserShell
  if (
    typeof api?.getSettingsPreferences !== 'function' ||
    typeof api.onSettingsPreferencesUpdated !== 'function'
  ) {
    return null
  }
  return api
}

function publishSettingsPreferences(
  preferences: Record<string, unknown> | null | undefined,
): void {
  applyRuntimeProviderModelsFromSettingsPreferences(preferences)
  settingsPreferencesExternalStore.setState((previous) =>
    settingsPreferencesSnapshotFromPreferences(preferences, previous),
  )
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
