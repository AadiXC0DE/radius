import {
  parseAppearanceSnapshot,
  type AppearanceSnapshot,
  type ResolvedTheme,
} from '@shared/appearance/contracts'
import type { ThemePreference } from '@shared/settings/contracts'

const PREFERS_DARK_QUERY = '(prefers-color-scheme: dark)'
const DEFAULT_THEME_PREFERENCE: ThemePreference = 'system'

export type EffectiveTheme = ResolvedTheme
export type AppearanceMode = 'standard' | 'private'

export interface RendererAppearanceHost {
  getSettingsPreferences: () => Promise<Record<string, unknown>>
  getSettingsPreferencesSync: () => Record<string, unknown> | null
  onSettingsPreferencesUpdated: (
    listener: (preferences: Record<string, unknown>) => void,
  ) => () => void
  prefersDark: () => boolean
  reportUpdateFailure: (error: unknown) => void
  updateSettingsPreferences: (
    updates: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>
}

export function normalizeThemePreference(value: unknown): ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system'
    ? value
    : DEFAULT_THEME_PREFERENCE
}

export function resolveEffectiveTheme(
  preference: ThemePreference,
  prefersDark: boolean,
): EffectiveTheme {
  if (preference === 'dark') return 'dark'
  if (preference === 'light') return 'light'
  return prefersDark ? 'dark' : 'light'
}

export function resolveAppearanceSnapshotForMode(
  snapshot: AppearanceSnapshot,
  mode: AppearanceMode,
): AppearanceSnapshot {
  if (mode !== 'private' || snapshot.resolvedTheme === 'dark') return snapshot
  return {
    ...snapshot,
    resolvedTheme: 'dark',
  }
}

export function nextThemePreferenceForToggle(effectiveTheme: EffectiveTheme): ThemePreference {
  return effectiveTheme === 'dark' ? 'light' : 'dark'
}

function snapshotFromPreferences(
  preferences: Record<string, unknown> | null,
  prefersDark: boolean,
): AppearanceSnapshot {
  const parsed = parseAppearanceSnapshot(preferences?.appearanceSnapshot)
  if (parsed) return parsed
  const preference = normalizeThemePreference(preferences?.themePreference)
  return {
    preference,
    resolvedTheme: resolveEffectiveTheme(preference, prefersDark),
    revision: 0,
  }
}

function snapshotsEqual(left: AppearanceSnapshot, right: AppearanceSnapshot): boolean {
  return left.preference === right.preference
    && left.resolvedTheme === right.resolvedTheme
    && left.revision === right.revision
}

export function createWindowRendererAppearanceHost(): RendererAppearanceHost {
  return {
    getSettingsPreferences: () => window.browserShell.getSettingsPreferences(),
    getSettingsPreferencesSync: () => window.browserShell.getSettingsPreferencesSync(),
    onSettingsPreferencesUpdated: (listener) => (
      window.browserShell.onSettingsPreferencesUpdated(listener)
    ),
    prefersDark: () => (
      typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia(PREFERS_DARK_QUERY).matches
    ),
    reportUpdateFailure: (error) => {
      console.warn('[browser-shell] failed to update theme preference', error)
    },
    updateSettingsPreferences: (updates) => window.browserShell.updateSettingsPreferences(updates),
  }
}

/**
 * Per-renderer-window projection of the main-process appearance controller.
 * Revision fencing lives here; DOM and AppKit presentation remain consumers.
 */
export class RendererAppearanceStore {
  private snapshot: AppearanceSnapshot
  private readonly listeners = new Set<() => void>()
  private unsubscribeHost: (() => void) | null = null

  constructor(private readonly host: RendererAppearanceHost) {
    let preferences: Record<string, unknown> | null = null
    try {
      preferences = host.getSettingsPreferencesSync()
    } catch {
      // A missing boot snapshot falls back to the resolved system preference.
    }
    this.snapshot = snapshotFromPreferences(preferences, host.prefersDark())
  }

  readonly getSnapshot = (): AppearanceSnapshot => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    const shouldActivate = this.listeners.size === 0
    this.listeners.add(listener)
    if (shouldActivate) {
      void this.refresh()
      this.unsubscribeHost = this.host.onSettingsPreferencesUpdated((preferences) => {
        this.applyPreferences(preferences)
      })
    }
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size !== 0) return
      this.unsubscribeHost?.()
      this.unsubscribeHost = null
    }
  }

  readonly refresh = async (): Promise<void> => {
    const preferences = await this.host.getSettingsPreferences().catch(() => null)
    this.applyPreferences(preferences)
  }

  readonly setThemePreference = async (preference: ThemePreference): Promise<void> => {
    try {
      this.applyPreferences(await this.host.updateSettingsPreferences({ themePreference: preference }))
    } catch (error) {
      this.host.reportUpdateFailure(error)
      await this.refresh()
    }
  }

  private applyPreferences(preferences: Record<string, unknown> | null): void {
    const next = snapshotFromPreferences(preferences, this.host.prefersDark())
    if (next.revision < this.snapshot.revision || snapshotsEqual(this.snapshot, next)) return
    this.snapshot = next
    for (const listener of this.listeners) listener()
  }
}

export const rendererAppearanceStore = new RendererAppearanceStore(
  createWindowRendererAppearanceHost(),
)
