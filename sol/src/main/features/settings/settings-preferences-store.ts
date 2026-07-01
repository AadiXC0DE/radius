import { existsSync, readFileSync } from 'fs'
import { join } from 'path'

import { app } from 'electron'

import type { DesktopUpdateChannel } from '@sandbox-technologies/release-kit/desktop'
import { normalizeReleaseKitSelectableUpdateChannel } from '@sandbox-technologies/release-kit/desktop'
import {
  PROJECT_GIT_OPEN_FILE_APP_OPTIONS,
  type ProjectGitOpenFileExternalApp,
} from '@shared/project-git/contracts'
import type {
  BookmarkBarVisibilityPreference,
  DefaultChatAgent,
  DefaultInferenceProvider,
  PreferredEditor,
  TabLayoutPreference,
  ThemePreference,
} from '@shared/settings/contracts'
import {
  normalizeAgentHarnessModelCatalogs,
  type AgentHarnessModelCatalogsByProvider,
} from '@shared/agent-runtime/harness-model-catalog'
import {
  parsePiInferenceProviderId,
  PI_DEFAULT_INFERENCE_PROVIDER_ID,
} from '@shared/pi/inference-providers'
import { writeJsonAtomic } from '@main/lib/encoding/safe-utf8'

export type NativeSettingsPreferences = {
  themePreference: ThemePreference
  tabLayout: TabLayoutPreference
  devToolsMode: 'inline' | 'popout'
  suppressNextjsOverlay: boolean
  enabledCursorModels: string[]
  defaultChatAgent: DefaultChatAgent
  defaultInferenceProvider: DefaultInferenceProvider
  preferredEditor: PreferredEditor
  addCoAuthorTrailer: boolean
  defaultCloneDirectory: string
  devServerPort: number | null
  agentCompletionSound: boolean
  shareChatTelemetry: boolean
  agentHarnessModelCatalogs: AgentHarnessModelCatalogsByProvider
  hideReasoningEvents: boolean
  disableExtensionNewtabOverrides: boolean
  bookmarkBarVisibility: BookmarkBarVisibilityPreference
  arrowKeysMoveElement: boolean
  updateChannel: DesktopUpdateChannel
  shareContentData: boolean
}

type NativeSettingsPreferencesInput = Partial<NativeSettingsPreferences> & {
  hideOpenAIReasoningEvents?: unknown
}

const SETTINGS_PREFERENCES_FILE = 'settings-preferences.json'

const DEFAULT_CHAT_AGENT: DefaultChatAgent = 'Pi'
const DEFAULT_INFERENCE_PROVIDER: DefaultInferenceProvider = PI_DEFAULT_INFERENCE_PROVIDER_ID
const DEFAULT_PREFERRED_EDITOR: ProjectGitOpenFileExternalApp = 'cursor'
const VALID_PREFERRED_EDITORS = new Set<ProjectGitOpenFileExternalApp>(
  PROJECT_GIT_OPEN_FILE_APP_OPTIONS.map((option) => option.id),
)

function parseThemePreference(value: string | null | undefined): ThemePreference {
  if (value === 'light' || value === 'dark' || value === 'system') return value
  return 'system'
}

function parseTabLayoutPreference(_value: unknown): TabLayoutPreference {
  return 'sidebar'
}

function parseBookmarkBarVisibilityPreference(value: unknown): BookmarkBarVisibilityPreference {
  if (value === 'always' || value === 'newtab' || value === 'never') return value
  return 'newtab'
}

function isDefaultChatAgent(value: unknown): value is DefaultChatAgent {
  return value === 'Pi'
}

function parseDefaultChatAgent(value: unknown): DefaultChatAgent {
  return isDefaultChatAgent(value) ? value : DEFAULT_CHAT_AGENT
}

function parsePreferredEditor(value: unknown): PreferredEditor {
  return typeof value === 'string' && VALID_PREFERRED_EDITORS.has(value as ProjectGitOpenFileExternalApp)
    ? value as ProjectGitOpenFileExternalApp
    : DEFAULT_PREFERRED_EDITOR
}

function parseUpdateChannel(value: unknown): DesktopUpdateChannel {
  return normalizeReleaseKitSelectableUpdateChannel(value)
}

const DEFAULT_SETTINGS_PREFERENCES: NativeSettingsPreferences = {
  themePreference: 'system',
  tabLayout: 'sidebar',
  devToolsMode: 'inline',
  suppressNextjsOverlay: false,
  enabledCursorModels: [],
  defaultChatAgent: DEFAULT_CHAT_AGENT,
  defaultInferenceProvider: DEFAULT_INFERENCE_PROVIDER,
  preferredEditor: DEFAULT_PREFERRED_EDITOR,
  addCoAuthorTrailer: true,
  defaultCloneDirectory: '',
  devServerPort: null,
  agentCompletionSound: false,
  shareChatTelemetry: true,
  agentHarnessModelCatalogs: {},
  hideReasoningEvents: true,
  disableExtensionNewtabOverrides: true,
  bookmarkBarVisibility: 'newtab',
  arrowKeysMoveElement: true,
  updateChannel: 'stable',
  shareContentData: true,
}

function getPreferencesPath(): string {
  return join(app.getPath('userData'), SETTINGS_PREFERENCES_FILE)
}

function sanitizePreferences(input: NativeSettingsPreferencesInput | null | undefined): NativeSettingsPreferences {
  const next = {
    ...DEFAULT_SETTINGS_PREFERENCES,
    ...(input ?? {}),
  }
  const legacyHideReasoningEvents = typeof input?.hideOpenAIReasoningEvents === 'boolean'
    ? input.hideOpenAIReasoningEvents
    : undefined

  return {
    themePreference: parseThemePreference(input?.themePreference ?? next.themePreference ?? 'system'),
    tabLayout: parseTabLayoutPreference(input?.tabLayout ?? next.tabLayout),
    devToolsMode: next.devToolsMode === 'popout' ? 'popout' : 'inline',
    suppressNextjsOverlay: Boolean(next.suppressNextjsOverlay),
    enabledCursorModels: Array.isArray(next.enabledCursorModels)
      ? next.enabledCursorModels.filter((value): value is string => typeof value === 'string')
      : [],
    defaultChatAgent: parseDefaultChatAgent(next.defaultChatAgent),
    defaultInferenceProvider: parsePiInferenceProviderId(next.defaultInferenceProvider),
    preferredEditor: parsePreferredEditor(next.preferredEditor),
    addCoAuthorTrailer: Boolean(next.addCoAuthorTrailer),
    defaultCloneDirectory: typeof next.defaultCloneDirectory === 'string' ? next.defaultCloneDirectory : '',
    devServerPort:
      typeof next.devServerPort === 'number' && Number.isFinite(next.devServerPort) ? next.devServerPort : null,
    agentCompletionSound: Boolean(next.agentCompletionSound),
    shareChatTelemetry: Boolean(next.shareChatTelemetry),
    agentHarnessModelCatalogs: normalizeAgentHarnessModelCatalogs(next.agentHarnessModelCatalogs),
    hideReasoningEvents: typeof input?.hideReasoningEvents === 'boolean'
      ? input.hideReasoningEvents
      : legacyHideReasoningEvents ?? Boolean(next.hideReasoningEvents),
    disableExtensionNewtabOverrides: typeof next.disableExtensionNewtabOverrides === 'boolean'
      ? next.disableExtensionNewtabOverrides
      : true,
    bookmarkBarVisibility: parseBookmarkBarVisibilityPreference(next.bookmarkBarVisibility),
    arrowKeysMoveElement: Boolean(next.arrowKeysMoveElement),
    updateChannel: parseUpdateChannel(next.updateChannel),
    shareContentData: Boolean(next.shareContentData),
  }
}

export function getNativeSettingsPreferences(): NativeSettingsPreferences {
  try {
    const path = getPreferencesPath()
    if (!existsSync(path)) {
      return DEFAULT_SETTINGS_PREFERENCES
    }

    const parsed = JSON.parse(readFileSync(path, 'utf-8')) as Partial<NativeSettingsPreferences>
    return sanitizePreferences(parsed)
  } catch {
    return DEFAULT_SETTINGS_PREFERENCES
  }
}

export function getNativeSettingsPreferenceOverrides(): Partial<NativeSettingsPreferences> {
  try {
    const path = getPreferencesPath()
    if (!existsSync(path)) return {}
    return JSON.parse(readFileSync(path, 'utf-8')) as Partial<NativeSettingsPreferences>
  } catch {
    return {}
  }
}

export function updateNativeSettingsPreferences(
  updates: Partial<NativeSettingsPreferences>
): NativeSettingsPreferences {
  const next = sanitizePreferences({
    ...getNativeSettingsPreferences(),
    ...updates,
  })

  writeJsonAtomic(getPreferencesPath(), next, { space: 2, trailingNewline: false })
  return next
}
