import { join } from 'node:path'

import { app, session, type Session } from 'electron'

import {
  SETTINGS_SECTION_DEFINITIONS,
  SETTINGS_SECTION_LABELS,
  normalizeSettingsSection,
  type NativeSettingsAction,
  type NativeSettingsChatAdvancedSetupSnapshot,
  type NativeSettingsChatAgentSnapshot,
  type NativeSettingsChatPaneSnapshot,
  type NativeSettingsChatSetupLaneSnapshot,
  type NativeSettingsChatSetupStatus,
  type NativeSettingsInfoRowSnapshot,
  type NativeSettingsPaneSnapshot,
  type NativeSettingsSnapshot,
  type NativeSettingsToolbarItemSnapshot,
  type BookmarkBarVisibilityPreference,
  type SettingsIconId,
  type SettingsSectionId,
  type SettingsWindowShowOptions,
  type ThemePreference,
} from '@shared/settings/contracts'
import {
  PROJECT_GIT_OPEN_FILE_APP_OPTIONS,
  type ProjectGitOpenFileExternalApp,
} from '@shared/project-git/contracts'

import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import { PROFILE_COLOR_PALETTE, resolveProfileColor } from '@shared/profiles/palette'
import { listBuiltinRuntimeManagedAgentRuntimeCatalogs } from '@main/lib/agent-runtime/extensions/builtins'
import { getPiRuntimeModelOverrides } from '@main/lib/pi/pi-auth'
import { PI_RUNTIME_PROVIDER_ID } from '@shared/chat/contracts'
import { CLAUDE_CODE_PROVIDER_ID } from '@shared/claude-code/claude-code-runtime'
import type {
  AgentHarnessRuntimeCatalogsByProvider,
} from '@shared/agent-runtime/harness-model-catalog'
import { getNativeSettingsPreferences } from './settings-preferences-store'
import { readSolDeclaredChatDefaults } from './sol-settings-toml'
import { getNativeSettingsUpdatePhase } from './settings-ui-state'
import { getNativeChatAgentConnectState } from './native-chat-agent-ui-state'
import { getAgentAuthStatuses } from '@main/lib/agent-auth/agent-auth-service'
import { getWorkOSAuthSession } from '@main/lib/workos-auth'
import { getWorkOSAuthUserDisplayName } from '@shared/workos-auth/user'
import { BROWSER_SHORTCUT_CATEGORIES } from '@shared/shortcuts/contracts'
import { getBrowserKeybindingsSnapshot } from '@main/lib/keybindings/keybindings-store'
import {
  getBrowserShellUpdateChannelLabel,
  getBrowserShellUpdateChannelOptions,
  getBrowserShellUpdateState,
} from '@main/lib/updates/update-controller'
import {
  getPiInferenceProviderDefinition,
  PI_AZURE_OPENAI_PROVIDER_ID,
  PI_INFERENCE_PROVIDERS,
  type PiInferenceProviderDefinition,
  type PiInferenceProviderId,
} from '@shared/pi/inference-providers'
import {
  getPiProviderCredentialAuthStatus,
  type PiProviderAuthStatus,
} from '@main/lib/pi/pi-auth'
import { getUserCodexConfigStatus } from '@main/lib/codex/user-config'
import { getUserClaudeCodeConfigStatus } from '@main/lib/claude-code/user-config'
import { getUserCursorConfigStatus } from '@main/lib/cursor/user-config.ts'
import type {
  BrowserShellAgentCredentialSource,
  BrowserShellAgentCredentialType,
} from '@shared/agent-auth/contracts'
import {
  parseAgentHarnessSettingsConfigSources,
  type AgentHarnessSettingsAdvancedSetup,
  type AgentHarnessSettingsSetupLane,
  type AgentHarnessSettingsConfig,
} from '@shared/agent-runtime/harness-settings-catalog.ts'
import { BUNDLED_AGENT_HARNESS_SETTINGS_CONFIGS } from '@main/extensions/agent-harnesses/bundled.ts'

type ElectronContentBlockingPrefs = {
  enabled: boolean
  blockAds: boolean
  blockTrackers: boolean
  blockCookieBanners: boolean
}

type ElectronContentBlockingSession = Session & {
  getContentBlockingPrefs?: () => Partial<ElectronContentBlockingPrefs>
}

const NATIVE_ICON_TO_SF_SYMBOL: Record<SettingsIconId, string> = {
  account: 'person.crop.rectangle',
  tabs: 'square.on.square',
  privacy: 'hand.raised',
  keyboard: 'keyboard',
  'message-square': 'message',
  providers: 'character.cursor.ibeam',
  memory: 'signature',
  cpu: 'cpu',
  users: 'person.2',
  sliders: 'slider.horizontal.3',
  info: 'info.circle',
}

type NativePaneDefinition = {
  sectionId: SettingsSectionId
  toolbarLabel: string
  toolbarIcon: string
  kind: NativeSettingsPaneSnapshot['kind']
}

type ElectronProcess = NodeJS.Process & {
  resourcesPath: string
}

function nativePaneKindForSection(sectionId: SettingsSectionId): NativeSettingsPaneSnapshot['kind'] {
  switch (sectionId) {
    case 'account':
      return 'account'
    case 'tabs':
      return 'tabs'
    case 'shortcuts':
      return 'shortcuts'
    case 'chat':
      return 'chat'
    case 'profiles':
      return 'profiles'
    case 'about':
      return 'about'
    default:
      return 'rows'
  }
}

const NATIVE_PANE_DEFINITIONS: NativePaneDefinition[] = SETTINGS_SECTION_DEFINITIONS
  .filter((section) => section.showInSidebar)
  .map((section) => ({
    sectionId: section.id,
    toolbarLabel: section.label,
    toolbarIcon: NATIVE_ICON_TO_SF_SYMBOL[section.icon] ?? 'gearshape',
    kind: nativePaneKindForSection(section.id),
  }))

const NATIVE_TOOLBAR_SECTION_ORDER: readonly SettingsSectionId[] = [
  'account',
  'tabs',
  'privacy',
  'profiles',
  'chat',
  'shortcuts',
  'advanced',
  'about',
]

function resolveBrowserShellAssetPath(relativePath: string): string {
  const assetsRoot = app.isPackaged
    ? join((process as ElectronProcess).resourcesPath, 'assets')
    : join(app.getAppPath(), 'assets')

  return join(assetsRoot, relativePath)
}

function sectionHeader(id: string, label: string): NativeSettingsInfoRowSnapshot {
  return { id, label, kind: 'section-header' }
}

function getWorkOSAuthUserFirstName(
  user: Awaited<ReturnType<typeof getWorkOSAuthSession>>['user'],
): string {
  const firstName = user?.firstName?.trim()
  if (firstName) return firstName

  return getWorkOSAuthUserDisplayName(user).split(/\s+/)[0]?.trim() || 'Account'
}

function infoRow(
  id: string,
  label: string,
  options: {
    value?: string
    buttonLabel?: string
    buttonEnabled?: boolean
    buttonStyle?: NativeSettingsInfoRowSnapshot['buttonStyle']
    statusAccessory?: NativeSettingsInfoRowSnapshot['statusAccessory']
    reserveStatusAccessory?: boolean
    description?: string
    checkboxValue?: boolean
    toggleValue?: boolean
    menuOptions?: NativeSettingsInfoRowSnapshot['menuOptions']
    actionPayload?: NativeSettingsAction
    action?: NativeSettingsInfoRowSnapshot['action']
  } = {}
): NativeSettingsInfoRowSnapshot {
  return {
    id,
    label,
    kind: options.checkboxValue !== undefined ? 'checkbox' : 'info',
    value: options.value,
    buttonLabel: options.buttonLabel,
    buttonEnabled: options.buttonEnabled,
    buttonStyle: options.buttonStyle,
    statusAccessory: options.statusAccessory,
    reserveStatusAccessory: options.reserveStatusAccessory,
    description: options.description,
    checkboxValue: options.checkboxValue,
    toggleValue: options.toggleValue,
    menuOptions: options.menuOptions,
    actionPayload: options.actionPayload,
    action: options.action,
  }
}

function getPreferredEditorLabel(preferredEditor: ProjectGitOpenFileExternalApp): string {
  return PROJECT_GIT_OPEN_FILE_APP_OPTIONS.find((option) => option.id === preferredEditor)?.label ?? 'Cursor'
}

function resolvePreferredEditorIconPath(editor: ProjectGitOpenFileExternalApp): string | undefined {
  return editor === 'system'
    ? undefined
    : resolveBrowserShellAssetPath(`settings/editor-icons/${editor}.png`)
}

function resolvePreferredEditorSvgPath(editor: ProjectGitOpenFileExternalApp): string {
  return resolveBrowserShellAssetPath(`settings/editor-icons/${editor}.svg`)
}

const PREFERRED_EDITOR_PNG_ICONS = new Set<ProjectGitOpenFileExternalApp>([
  'finder',
  'zed',
  'warp',
  'terminal',
  'iterm',
])

function buildPreferredEditorMenuOptions(preferredEditor: ProjectGitOpenFileExternalApp) {
  return PROJECT_GIT_OPEN_FILE_APP_OPTIONS.map((option) => ({
    id: option.id,
    label: option.label,
    iconPath: PREFERRED_EDITOR_PNG_ICONS.has(option.id)
      ? resolvePreferredEditorIconPath(option.id)
      : option.id === 'system'
        ? undefined
        : resolvePreferredEditorSvgPath(option.id),
    iconPlateColor: option.id === 'windsurf' ? '#111827' : undefined,
    systemSymbol: option.id === 'system' ? 'macwindow' : undefined,
    selected: option.id === preferredEditor,
    actionPayload: {
      type: 'update-preference' as const,
      key: 'preferredEditor' as const,
      value: option.id,
    },
  }))
}

function getUpdateChannelLabel(channel: string): string {
  return getBrowserShellUpdateChannelLabel(channel)
}

function buildUpdateChannelMenuOptions(selectedChannel: string) {
  return updateChannelOptions().map((option) => ({
    id: option.id,
    label: option.label,
    selected: option.id === selectedChannel,
    actionPayload: {
      type: 'set-update-channel' as const,
      channel: option.id,
    },
  }))
}

function updateChannelOptions() {
  return getBrowserShellUpdateChannelOptions()
}

function getThemePreferenceLabel(preference: ThemePreference): string {
  switch (preference) {
    case 'light':
      return 'Light'
    case 'dark':
      return 'Dark'
    case 'system':
    default:
      return 'System'
  }
}

function buildThemePreferenceMenuOptions(selectedPreference: ThemePreference) {
  const options: Array<{ id: ThemePreference; label: string; systemSymbol: string }> = [
    { id: 'system', label: 'System', systemSymbol: 'circle.lefthalf.filled' },
    { id: 'light', label: 'Light', systemSymbol: 'sun.max' },
    { id: 'dark', label: 'Dark', systemSymbol: 'moon' },
  ]
  return options.map((option) => ({
    id: option.id,
    label: option.label,
    systemSymbol: option.systemSymbol,
    selected: option.id === selectedPreference,
    actionPayload: {
      type: 'update-preference' as const,
      key: 'themePreference' as const,
      value: option.id,
    },
  }))
}

function getBookmarkBarVisibilityLabel(preference: BookmarkBarVisibilityPreference): string {
  switch (preference) {
    case 'always':
      return 'Always'
    case 'never':
      return 'Never'
    case 'newtab':
    default:
      return 'On New Tab Only'
  }
}

function buildBookmarkBarVisibilityMenuOptions(selectedPreference: BookmarkBarVisibilityPreference) {
  const options: Array<{ id: BookmarkBarVisibilityPreference; label: string; systemSymbol: string }> = [
    { id: 'always', label: 'Always', systemSymbol: 'bookmark' },
    { id: 'newtab', label: 'On New Tab Only', systemSymbol: 'plus.square' },
    { id: 'never', label: 'Never', systemSymbol: 'bookmark.slash' },
  ]
  return options.map((option) => ({
    id: option.id,
    label: option.label,
    systemSymbol: option.systemSymbol,
    selected: option.id === selectedPreference,
    actionPayload: {
      type: 'update-preference' as const,
      key: 'bookmarkBarVisibility' as const,
      value: option.id,
    },
  }))
}

type DefaultChatModelMenu = {
  value: string
  menuOptions: NonNullable<NativeSettingsInfoRowSnapshot['menuOptions']>
}

/**
 * Build the Advanced → Chat "Default model" dropdown from the same runtime
 * catalogs the new-chat resolver validates against. Pi internal-runtime models
 * and disabled entries are omitted (they aren't user-pickable for a new chat).
 * Selecting an option writes `[chat] default_model` to ~/.sol/settings.toml via
 * the `set-default-chat-model` action.
 *
 * The row reflects the *effective* new-chat model: the hand-declared default
 * when it still exists in a catalog, otherwise the bundled default provider's
 * catalog default — matching `resolveInitialRuntimeSelection` on the renderer.
 */
function buildDefaultChatModelMenu(
  runtimeCatalogs: AgentHarnessRuntimeCatalogsByProvider,
  declaredModelId: string | undefined,
): DefaultChatModelMenu {
  const catalogs = Object.values(runtimeCatalogs).filter(
    (catalog): catalog is NonNullable<typeof catalog> =>
      catalog != null && catalog.provider !== PI_RUNTIME_PROVIDER_ID && catalog.models.length > 0,
  )

  const declaredIsValid = Boolean(
    declaredModelId
    && catalogs.some((catalog) => catalog.models.some((model) => model.id === declaredModelId && !model.disabled)),
  )
  const effectiveModelId = declaredIsValid
    ? declaredModelId
    : runtimeCatalogs[CLAUDE_CODE_PROVIDER_ID]?.defaultModel

  let value = 'System default'
  const menuOptions = catalogs.flatMap((catalog) =>
    catalog.models
      .filter((model) => !model.disabled)
      .map((model) => {
        const selected = model.id === effectiveModelId
        const label = `${catalog.shortLabel} · ${model.label}`
        if (selected) value = label
        return {
          id: model.id,
          label,
          selected,
          actionPayload: { type: 'set-default-chat-model' as const, model: model.id },
        }
      }),
  )

  return { value, menuOptions }
}

type ProviderAuthSnapshot = {
  connected: boolean
  credentialSource: BrowserShellAgentCredentialSource
  credentialType: BrowserShellAgentCredentialType
  description?: string
  providerLabel?: string
  authLabel?: string
}
type ProviderConfigTarget = Exclude<
  NonNullable<AgentHarnessSettingsSetupLane['configTarget']>,
  'codex-config-file' | 'codex-auth-file' | 'codex-home'
  | 'claude-code-settings-file' | 'claude-code-auth-file' | 'claude-code-home'
  | 'cursor-api-key'
>

interface NativeHarnessConfigAuth {
  codex: ProviderAuthSnapshot
  claudeCode: ProviderAuthSnapshot
  cursor: ProviderAuthSnapshot
}

type NativeSettingsBuiltinChatAgentSnapshot = NativeSettingsChatAgentSnapshot & {
  id: NativeSettingsChatAgentSnapshot['id']
  preferenceValue: NativeSettingsChatAgentSnapshot['id']
}

const DISCONNECTED_PROVIDER_AUTH: ProviderAuthSnapshot = {
  connected: false,
  credentialSource: 'none',
  credentialType: 'none',
}
const AGENT_HARNESS_SETTINGS_CONFIGS = parseAgentHarnessSettingsConfigSources(
  BUNDLED_AGENT_HARNESS_SETTINGS_CONFIGS,
)

const SETTINGS_PROVIDER_BUTTON_DEBUG_ENV = 'SOL_DEBUG_SETTINGS_PROVIDER_BUTTONS'

function settingsProviderButtonDebugEnabled(): boolean {
  const value = process.env[SETTINGS_PROVIDER_BUTTON_DEBUG_ENV]
  return /^(1|true|yes)$/i.test(value ?? '')
}

function debugLogNativeProviderButtons(rows: NativeSettingsBuiltinChatAgentSnapshot[]): void {
  if (!settingsProviderButtonDebugEnabled()) return

  console.info('[settings:provider-buttons] snapshot', rows.map((row) => {
    const actionPayload = row.actionPayload as Record<string, unknown> | undefined
    return {
      id: row.id,
      label: row.label,
      status: row.setupStatus ?? row.connectionStatus,
      credentialSource: row.credentialSource,
      credentialType: row.credentialType,
      buttonLabel: row.buttonLabel,
      buttonStyle: row.buttonStyle,
      buttonEnabled: row.buttonEnabled,
      menuActionLabel: row.menuActionLabel,
      actionType: typeof actionPayload?.type === 'string' ? actionPayload.type : undefined,
      actionTarget: typeof actionPayload?.target === 'string' ? actionPayload.target : undefined,
      actionAgent: typeof actionPayload?.agent === 'string' ? actionPayload.agent : undefined,
    }
  }))
}

function authForCredentialType(
  auth: ProviderAuthSnapshot,
  credentialType: BrowserShellAgentCredentialType,
): ProviderAuthSnapshot {
  if (!auth.connected || auth.credentialType !== credentialType) {
    return DISCONNECTED_PROVIDER_AUTH
  }

  return {
    ...auth,
  }
}

function providerAuthSnapshotFromPiStatus(status: PiProviderAuthStatus): ProviderAuthSnapshot {
  return {
    connected: status.connected,
    credentialSource: status.source,
    credentialType: status.credentialType,
  }
}

async function getProviderCredentialAuthSnapshot(
  providerId: PiInferenceProviderId,
  credentialType: Extract<BrowserShellAgentCredentialType, 'api-key' | 'oauth'>,
): Promise<ProviderAuthSnapshot> {
  try {
    return providerAuthSnapshotFromPiStatus(await getPiProviderCredentialAuthStatus(providerId, credentialType))
  } catch {
    return DISCONNECTED_PROVIDER_AUTH
  }
}

type HarnessLaneCredentialSetupSnapshots = Record<string, ProviderAuthSnapshot>

function credentialTypeForSetupLane(
  lane: AgentHarnessSettingsSetupLane,
  provider?: PiInferenceProviderDefinition,
): BrowserShellAgentCredentialType {
  if (lane.credentialType) return lane.credentialType
  if (provider?.authKind === 'oauth') return 'oauth'
  if (provider?.authKind === 'api-key') return 'api-key'
  if (provider?.authKind === 'ambient') return 'ambient'
  return 'none'
}

function credentialAuthKey(
  providerId: PiInferenceProviderId,
  credentialType: BrowserShellAgentCredentialType,
): string {
  return `${providerId}:${credentialType}`
}

async function getHarnessSetupLaneCredentialSnapshots(
  configs: readonly AgentHarnessSettingsConfig[],
): Promise<HarnessLaneCredentialSetupSnapshots> {
  const entries = new Map<string, {
    providerId: PiInferenceProviderId
    credentialType: Extract<BrowserShellAgentCredentialType, 'api-key' | 'oauth'>
  }>()
  for (const config of configs) {
    for (const lane of config.setupLanes) {
      if (!lane.piProvider) continue
      const provider = getPiInferenceProviderDefinition(lane.piProvider)
      const credentialType = credentialTypeForSetupLane(lane, provider)
      if (credentialType !== 'api-key' && credentialType !== 'oauth') continue
      entries.set(credentialAuthKey(lane.piProvider, credentialType), {
        providerId: lane.piProvider,
        credentialType,
      })
    }
  }

  const snapshots: HarnessLaneCredentialSetupSnapshots = {}
  await Promise.all([...entries.entries()].map(async ([key, entry]) => {
    snapshots[key] = await getProviderCredentialAuthSnapshot(entry.providerId, entry.credentialType)
  }))
  return snapshots
}

function authForHarnessSetupLane(
  lane: AgentHarnessSettingsSetupLane,
  providerAuth: Record<PiInferenceProviderId, ProviderAuthSnapshot>,
  credentialAuth: HarnessLaneCredentialSetupSnapshots,
  nativeConfigAuth: NativeHarnessConfigAuth,
): ProviderAuthSnapshot {
  if (isCodexConfigTarget(lane.configTarget) || isClaudeCodeConfigTarget(lane.configTarget)) {
    const nativeAuth = isClaudeCodeConfigTarget(lane.configTarget)
      ? nativeConfigAuth.claudeCode
      : nativeConfigAuth.codex
    if (lane.credentialType === 'api-key' && nativeAuth.credentialType !== 'api-key') {
      return {
        ...DISCONNECTED_PROVIDER_AUTH,
        credentialType: 'api-key',
        description: lane.description ?? nativeAuth.description,
        providerLabel: nativeAuth.providerLabel,
        authLabel: nativeAuth.authLabel,
      }
    }
    return nativeAuth
  }
  if (isCursorConfigTarget(lane.configTarget)) {
    return nativeConfigAuth.cursor
  }
  if (!lane.piProvider) return DISCONNECTED_PROVIDER_AUTH
  const provider = getPiInferenceProviderDefinition(lane.piProvider)
  const credentialType = credentialTypeForSetupLane(lane, provider)
  if (credentialType === 'api-key' || credentialType === 'oauth') {
    return credentialAuth[credentialAuthKey(lane.piProvider, credentialType)]
      ?? authForCredentialType(providerAuth[lane.piProvider] ?? DISCONNECTED_PROVIDER_AUTH, credentialType)
  }
  return providerAuth[lane.piProvider] ?? DISCONNECTED_PROVIDER_AUTH
}

function configLabelForTarget(target: AgentHarnessSettingsSetupLane['configTarget']): string {
  if (target === 'codex-config-file') return 'Open config.toml'
  if (target === 'codex-auth-file') return 'Open auth.json'
  if (target === 'codex-home') return 'Open ~/.codex'
  if (target === 'claude-code-settings-file') return 'Open settings.json'
  if (target === 'claude-code-auth-file') return 'Open credentials'
  if (target === 'claude-code-home') return 'Open ~/.claude'
  if (target === 'cursor-api-key') return 'Cursor API key'
  if (target === 'models-file') return 'Open models.json'
  if (target === 'agent-directory') return 'Open Harnesses'
  return 'Open Auth File'
}

function isCodexConfigTarget(
  target: AgentHarnessSettingsSetupLane['configTarget'] | undefined,
): target is 'codex-config-file' | 'codex-auth-file' | 'codex-home' {
  return target === 'codex-config-file' || target === 'codex-auth-file' || target === 'codex-home'
}

function isClaudeCodeConfigTarget(
  target: AgentHarnessSettingsSetupLane['configTarget'] | undefined,
): target is 'claude-code-settings-file' | 'claude-code-auth-file' | 'claude-code-home' {
  return target === 'claude-code-settings-file'
    || target === 'claude-code-auth-file'
    || target === 'claude-code-home'
}

function isCursorConfigTarget(
  target: AgentHarnessSettingsSetupLane['configTarget'] | undefined,
): target is 'cursor-api-key' {
  return target === 'cursor-api-key'
}

function isNativeHarnessConfigTarget(
  target: AgentHarnessSettingsSetupLane['configTarget'] | undefined,
): boolean {
  return isCodexConfigTarget(target) || isClaudeCodeConfigTarget(target) || isCursorConfigTarget(target)
}

function codexConfigActionForTarget(
  target: 'codex-config-file' | 'codex-auth-file' | 'codex-home',
): NativeSettingsAction {
  if (target === 'codex-auth-file') return { type: 'open-codex-config', target: 'auth-file' }
  if (target === 'codex-home') return { type: 'open-codex-config', target: 'home' }
  return { type: 'open-codex-config', target: 'config-file' }
}

function claudeCodeConfigActionForTarget(
  target: 'claude-code-settings-file' | 'claude-code-auth-file' | 'claude-code-home',
): NativeSettingsAction {
  if (target === 'claude-code-auth-file') return { type: 'open-claude-code-config', target: 'auth-file' }
  if (target === 'claude-code-home') return { type: 'open-claude-code-config', target: 'home' }
  return { type: 'open-claude-code-config', target: 'settings-file' }
}

function configActionForTarget(
  target: NonNullable<AgentHarnessSettingsSetupLane['configTarget']>,
  agent?: PiInferenceProviderId,
): NativeSettingsAction {
  if (isCodexConfigTarget(target)) return codexConfigActionForTarget(target)
  if (isClaudeCodeConfigTarget(target)) return claudeCodeConfigActionForTarget(target)
  if (isCursorConfigTarget(target)) return { type: 'noop', reason: 'Cursor API key is edited inline.' }
  return {
    type: 'open-provider-config',
    target,
    ...(agent ? { agent } : {}),
  }
}

function configTargetForSetupLane(
  lane: AgentHarnessSettingsSetupLane,
  provider: PiInferenceProviderDefinition & { id: PiInferenceProviderId },
  auth: ProviderAuthSnapshot,
): ProviderConfigTarget {
  if (lane.configTarget && !isNativeHarnessConfigTarget(lane.configTarget)) {
    return lane.configTarget as ProviderConfigTarget
  }
  if (auth.credentialSource === 'models-json') return 'models-file'
  return provider.id === PI_AZURE_OPENAI_PROVIDER_ID ? 'models-file' : 'auth-file'
}

function setupLanePrimaryAction(
  lane: AgentHarnessSettingsSetupLane,
  auth: ProviderAuthSnapshot,
): NativeSettingsAction {
  if (isCursorConfigTarget(lane.configTarget)) {
    return { type: 'noop', reason: 'Cursor API key is edited inline.' }
  }
  if (lane.configTarget === 'codex-config-file') {
    return { type: 'run-codex-login' }
  }
  if (isCodexConfigTarget(lane.configTarget)) {
    return codexConfigActionForTarget(lane.configTarget)
  }
  if (lane.configTarget === 'claude-code-home') {
    return { type: 'run-claude-code-login' }
  }
  if (isClaudeCodeConfigTarget(lane.configTarget)) {
    return claudeCodeConfigActionForTarget(lane.configTarget)
  }
  if (!lane.piProvider) {
    return { type: 'open-provider-config', target: 'agent-directory' }
  }
  const provider = getPiInferenceProviderDefinition(lane.piProvider) as PiInferenceProviderDefinition & {
    id: PiInferenceProviderId
  }
  const credentialType = credentialTypeForSetupLane(lane, provider)

  if (credentialType === 'oauth') {
    if (!auth.connected) return { type: 'connect-agent', agent: provider.id }
    if (auth.credentialSource === 'auth-file') return { type: 'disconnect-agent', agent: provider.id }
  }

  if (provider.authKind === 'ambient' && !lane.configTarget) {
    if (provider.id === 'google-vertex') {
      return { type: 'open-provider-config', target: 'auth-file', agent: provider.id }
    }
    return { type: 'open-provider-setup', agent: provider.id }
  }

  return {
    type: 'open-provider-config',
    target: configTargetForSetupLane(lane, provider, auth),
    agent: provider.id,
  }
}

function setupLanePrimaryButton(
  lane: AgentHarnessSettingsSetupLane,
  auth: ProviderAuthSnapshot,
  connectState: ReturnType<typeof getNativeChatAgentConnectState>,
): Pick<
  NativeSettingsChatSetupLaneSnapshot,
  'buttonLabel' | 'buttonAccessoryLabel' | 'buttonStyle' | 'buttonEnabled' | 'menuActionLabel' | 'buttonAccessoryActionPayload'
> {
  if (isCursorConfigTarget(lane.configTarget)) {
    return {
      buttonLabel: auth.connected ? 'Configured' : 'Configure',
      buttonStyle: 'secondary',
      buttonEnabled: false,
      menuActionLabel: auth.connected ? 'Configured' : 'Configure',
    }
  }
  if (isCodexConfigTarget(lane.configTarget)) {
    if (lane.configTarget === 'codex-config-file') {
      return {
        buttonLabel: 'Run codex login',
        buttonStyle: 'secondary',
        buttonEnabled: true,
        menuActionLabel: 'Run codex login',
      }
    }
    const configLabel = configLabelForTarget(lane.configTarget)
    return {
      buttonLabel: configLabel,
      buttonStyle: 'secondary',
      buttonEnabled: true,
      menuActionLabel: configLabel,
    }
  }

  if (isClaudeCodeConfigTarget(lane.configTarget)) {
    if (lane.configTarget === 'claude-code-home') {
      return {
        buttonLabel: 'Run claude login',
        buttonStyle: 'secondary',
        buttonEnabled: true,
        menuActionLabel: 'Run claude login',
      }
    }
    const configLabel = configLabelForTarget(lane.configTarget)
    return {
      buttonLabel: configLabel,
      buttonStyle: 'secondary',
      buttonEnabled: true,
      menuActionLabel: configLabel,
    }
  }

  const provider = lane.piProvider
    ? getPiInferenceProviderDefinition(lane.piProvider) as PiInferenceProviderDefinition & { id: PiInferenceProviderId }
    : null
  const credentialType = credentialTypeForSetupLane(lane, provider ?? undefined)

  if (provider && credentialType === 'oauth' && connectState === 'running') {
    return {
      buttonLabel: 'Opening...',
      buttonAccessoryLabel: 'Cancel',
      buttonStyle: 'primary',
      buttonEnabled: false,
      menuActionLabel: 'Opening...',
      buttonAccessoryActionPayload: { type: 'cancel-agent', agent: provider.id },
    }
  }
  if (provider && credentialType === 'oauth' && connectState === 'success' && !auth.connected) {
    return {
      buttonLabel: 'Connected',
      buttonStyle: 'secondary',
      buttonEnabled: false,
      menuActionLabel: 'Connected',
    }
  }

  if (provider && credentialType === 'oauth') {
    if (auth.connected || connectState === 'success') {
      if (auth.credentialSource !== 'auth-file') {
        const configLabel = configLabelForTarget(configTargetForSetupLane(lane, provider, auth))
        return {
          buttonLabel: configLabel,
          buttonStyle: 'secondary',
          buttonEnabled: true,
          menuActionLabel: configLabel,
        }
      }
      return {
        buttonLabel: 'Disconnect',
        buttonStyle: 'secondary',
        buttonEnabled: true,
        menuActionLabel: 'Disconnect',
      }
    }
    return {
      buttonLabel: 'Connect',
      buttonStyle: 'primary',
      buttonEnabled: true,
      menuActionLabel: 'Connect',
    }
  }

  if (provider?.authKind === 'ambient' && !lane.configTarget) {
    if (provider.id === 'google-vertex') {
      const configLabel = auth.connected && auth.credentialSource === 'auth-file'
        ? 'Open Auth File'
        : 'Configure API key'
      return {
        buttonLabel: configLabel,
        buttonStyle: 'secondary',
        buttonEnabled: true,
        menuActionLabel: configLabel,
      }
    }
    const setupLabel = provider.id === 'amazon-bedrock'
      ? 'Setup AWS'
      : 'Open Setup'
    return {
      buttonLabel: setupLabel,
      buttonStyle: 'secondary',
      buttonEnabled: true,
      menuActionLabel: setupLabel,
    }
  }

  const configTarget = provider
    ? configTargetForSetupLane(lane, provider, auth)
    : 'agent-directory'
  const configLabel = configLabelForTarget(configTarget)
  return {
    buttonLabel: auth.connected ? configLabel : 'Configure',
    buttonStyle: 'secondary',
    buttonEnabled: true,
    menuActionLabel: auth.connected ? configLabel : 'Configure',
  }
}

function setupLaneApiKeyEditor(
  lane: AgentHarnessSettingsSetupLane,
  provider: (PiInferenceProviderDefinition & { id: PiInferenceProviderId }) | null,
  credentialType: BrowserShellAgentCredentialType,
  auth: ProviderAuthSnapshot,
): Pick<
  NativeSettingsChatSetupLaneSnapshot,
  'apiKeyEditable' | 'apiKeyPlaceholder' | 'apiKeySaveButtonLabel' | 'apiKeySaveActionPayload'
> {
  if (lane.configTarget === 'codex-auth-file' && credentialType === 'api-key') {
    return {
      apiKeyEditable: true,
      apiKeyPlaceholder: 'OpenAI API key',
      apiKeySaveButtonLabel: 'Save',
      apiKeySaveActionPayload: { type: 'save-codex-api-key' },
    }
  }
  if (lane.configTarget === 'claude-code-auth-file' && credentialType === 'api-key') {
    return {
      apiKeyEditable: true,
      apiKeyPlaceholder: 'Anthropic API key',
      apiKeySaveButtonLabel: 'Save',
      apiKeySaveActionPayload: { type: 'save-claude-code-api-key' },
    }
  }
  if (lane.configTarget === 'cursor-api-key' && credentialType === 'api-key') {
    return {
      apiKeyEditable: true,
      apiKeyPlaceholder: 'Cursor API key',
      apiKeySaveButtonLabel: 'Save',
      apiKeySaveActionPayload: { type: 'save-cursor-api-key' },
    }
  }
  if (!provider || credentialType !== 'api-key') return {}
  if (configTargetForSetupLane(lane, provider, auth) !== 'auth-file') return {}
  return {
    apiKeyEditable: true,
    apiKeyPlaceholder: provider.label,
    apiKeySaveButtonLabel: 'Save',
    apiKeySaveActionPayload: { type: 'save-agent-api-key', agent: provider.id },
  }
}

function authLabelForSetupLane(auth: ProviderAuthSnapshot): string {
  if (auth.authLabel) return auth.authLabel
  if (auth.credentialType === 'api-key') return 'API key'
  if (auth.credentialType === 'oauth') return 'ChatGPT'
  if (auth.credentialType === 'ambient') return 'Needs login'
  return 'Not configured'
}

function setupLaneDetailRows(
  lane: AgentHarnessSettingsSetupLane,
  auth: ProviderAuthSnapshot,
): NativeSettingsChatSetupLaneSnapshot['detailRows'] {
  if (!isNativeHarnessConfigTarget(lane.configTarget)) return undefined
  return [
    { label: 'Provider', value: auth.providerLabel ?? 'Not configured' },
    { label: 'Auth', value: authLabelForSetupLane(auth) },
  ]
}

function setupLaneDisconnectAction(
  lane: AgentHarnessSettingsSetupLane,
  auth: ProviderAuthSnapshot,
): NativeSettingsAction | undefined {
  if (lane.configTarget === 'cursor-api-key' && auth.connected && auth.credentialSource === 'secure-store') {
    return { type: 'clear-cursor-api-key' }
  }
  if (!lane.piProvider) return undefined
  const provider = getPiInferenceProviderDefinition(lane.piProvider)
  const credentialType = credentialTypeForSetupLane(lane, provider)
  if (credentialType !== 'oauth' || !auth.connected || auth.credentialSource !== 'auth-file') return undefined
  return { type: 'disconnect-agent', agent: lane.piProvider }
}

function setupLaneStatus(
  auth: ProviderAuthSnapshot,
  connectState: ReturnType<typeof getNativeChatAgentConnectState>,
): NativeSettingsChatSetupStatus {
  if (auth.connected || connectState === 'success') return 'configured'
  if (connectState === 'running') return 'configuring'
  return 'missing'
}

function setupConnectionStatus(
  setupStatus: NativeSettingsChatSetupStatus,
): NonNullable<NativeSettingsChatSetupLaneSnapshot['connectionStatus']> {
  if (setupStatus === 'configured') return 'connected'
  if (setupStatus === 'configuring') return 'connecting'
  return 'disconnected'
}

function buildNativeSetupLaneSnapshot(
  lane: AgentHarnessSettingsSetupLane,
  providerAuth: Record<PiInferenceProviderId, ProviderAuthSnapshot>,
  credentialAuth: HarnessLaneCredentialSetupSnapshots,
  nativeConfigAuth: NativeHarnessConfigAuth,
): NativeSettingsChatSetupLaneSnapshot {
  const provider = lane.piProvider
    ? getPiInferenceProviderDefinition(lane.piProvider) as PiInferenceProviderDefinition & { id: PiInferenceProviderId }
    : null
  const auth = authForHarnessSetupLane(lane, providerAuth, credentialAuth, nativeConfigAuth)
  const connectState = lane.piProvider
    ? getNativeChatAgentConnectState(lane.piProvider)
    : 'idle'
  const credentialType = isNativeHarnessConfigTarget(lane.configTarget)
    ? lane.credentialType ?? auth.credentialType
    : credentialTypeForSetupLane(lane, provider ?? undefined)
  const apiKeyEditor = setupLaneApiKeyEditor(lane, provider, credentialType, auth)
  const primaryButton = setupLanePrimaryButton(lane, auth, connectState)
  const detailRows = setupLaneDetailRows(lane, auth)
  const status = setupLaneStatus(auth, connectState)
  return {
    id: lane.id,
    label: lane.label,
    logo: lane.logo ?? provider?.logo,
    description: auth.description ?? lane.description ?? provider?.description,
    ...(detailRows ? { detailRows } : {}),
    credentialSource: auth.credentialSource,
    credentialType,
    setupStatus: status,
    connectionStatus: setupConnectionStatus(status),
    actionPayload: setupLanePrimaryAction(lane, auth),
    disconnectActionPayload: setupLaneDisconnectAction(lane, auth),
    ...apiKeyEditor,
    ...(apiKeyEditor.apiKeyEditable ? {} : primaryButton),
  }
}

function buildNativeAdvancedSetupSnapshot(
  setup: AgentHarnessSettingsAdvancedSetup | undefined,
): NativeSettingsChatAdvancedSetupSnapshot | undefined {
  if (!setup) return undefined
  return {
    label: setup.label,
    ...(setup.description ? { description: setup.description } : {}),
    buttonLabel: `Open ${setup.file}`,
    actionPayload: configActionForTarget(setup.configTarget, setup.piProvider),
  }
}

function defaultSetupLaneForHarness(
  config: AgentHarnessSettingsConfig,
  laneSnapshots: readonly NativeSettingsChatSetupLaneSnapshot[],
): NativeSettingsChatSetupLaneSnapshot | undefined {
  return laneSnapshots.find((lane) => lane.id === config.defaultSetupLane)
    ?? laneSnapshots.find((lane) => config.setupLanes.find((setupLane) => setupLane.id === lane.id)?.default)
    ?? laneSnapshots[0]
}

function harnessSetupStatus(
  laneSnapshots: readonly NativeSettingsChatSetupLaneSnapshot[],
): NativeSettingsChatSetupStatus {
  if (laneSnapshots.some((lane) => lane.setupStatus === 'configured')) return 'configured'
  if (laneSnapshots.some((lane) => lane.setupStatus === 'configuring')) return 'configuring'
  return 'missing'
}

function buildNativeChatPane(options: {
  harnessSettingsConfigs: readonly AgentHarnessSettingsConfig[]
  providerAuth: Record<PiInferenceProviderId, ProviderAuthSnapshot>
  credentialAuth: HarnessLaneCredentialSetupSnapshots
  nativeConfigAuth: NativeHarnessConfigAuth
}): NativeSettingsChatPaneSnapshot {
  const harnessRows = options.harnessSettingsConfigs.map((config): NativeSettingsBuiltinChatAgentSnapshot => {
    const setupLanes = config.setupLanes.map((lane) => (
      buildNativeSetupLaneSnapshot(lane, options.providerAuth, options.credentialAuth, options.nativeConfigAuth)
    ))
    const defaultLane = defaultSetupLaneForHarness(config, setupLanes)
    const status = harnessSetupStatus(setupLanes)
    const advancedSetup = buildNativeAdvancedSetupSnapshot(config.advancedSetup)
    return {
      id: config.id,
      label: config.label,
      logo: config.logo,
      description: config.description ?? config.runtimeLabel,
      ...(config.overview ? { overview: config.overview } : {}),
      runtimeLabel: config.runtimeLabel,
      models: [...config.models],
      settingsItems: [...config.settings],
      capabilities: [...config.capabilities],
      setupLanes,
      ...(advancedSetup ? { advancedSetup } : {}),
      credentialSource: defaultLane?.credentialSource ?? 'none',
      credentialType: defaultLane?.credentialType ?? 'none',
      setupStatus: status,
      connectionStatus: setupConnectionStatus(status),
      preferenceValue: config.id,
      menuActionLabel: defaultLane?.menuActionLabel,
      buttonLabel: defaultLane?.buttonLabel,
      buttonAccessoryLabel: defaultLane?.buttonAccessoryLabel,
      buttonStyle: defaultLane?.buttonStyle,
      buttonEnabled: defaultLane?.buttonEnabled,
      actionPayload: defaultLane?.actionPayload ?? { type: 'noop', reason: `No setup lane for ${config.id}` },
      buttonAccessoryActionPayload: defaultLane?.buttonAccessoryActionPayload,
      disconnectActionPayload: defaultLane?.disconnectActionPayload,
    }
  })

  const selectedHarness = harnessRows[0]

  debugLogNativeProviderButtons(harnessRows)

  return {
    defaultHeaderLabel: 'Agent Harness',
    connectHeaderLabel: 'Agent Harnesses',
    placeholder: selectedHarness?.label ?? 'Select harness',
    popupEnabled: harnessRows.length > 1,
    defaultAgentOptions: harnessRows.map((agent, index) => ({
      id: agent.id,
      label: agent.label,
      logo: agent.logo,
      // Presentational only — harness selection is per-chat, not a preference.
      selected: index === 0,
      actionPayload: { type: 'noop', reason: 'Harness selection is controlled by the chat runtime.' },
    })),
    agentRows: harnessRows,
  }
}

function buildNativeProfilesPane(selectedProfileId?: string): {
  items: Array<{
    id: string
    name: string
    isDefault?: boolean
    isSelected?: boolean
    colorHex?: string
    colorId?: string
  }>
  colorOptions: Array<{ id: string; hex: string; label: string }>
} {
  const registry = getProfileRegistry()
  const profiles = registry.listProfiles()
  const defaultProfileId = registry.getDefaultProfileId()
  const resolvedSelectedProfileId = profiles.some((profile) => profile.id === selectedProfileId)
    ? selectedProfileId
    : defaultProfileId ?? profiles[0]?.id

  return {
    items: profiles.map((profile) => {
      const color = resolveProfileColor(profile)
      return {
        id: profile.id,
        name: profile.name,
        isDefault: profile.id === defaultProfileId,
        isSelected: profile.id === resolvedSelectedProfileId,
        colorHex: color.hex,
        colorId: color.id,
      }
    }),
    colorOptions: PROFILE_COLOR_PALETTE.map((option) => ({
      id: option.id,
      hex: option.hex,
      label: option.label,
    })),
  }
}

function getContentBlockingPrefsForSettings(
  options?: SettingsWindowShowOptions,
): ElectronContentBlockingPrefs {
  const registry = getProfileRegistry()
  const profileId = options?.profileId ?? registry.getDefaultProfileId()
  const profile = profileId ? registry.getProfile(profileId) : null
  const browserSession = (
    profile ? session.fromPartition(profile.partition) : session.defaultSession
  ) as ElectronContentBlockingSession
  const prefs = browserSession.getContentBlockingPrefs?.()
  return {
    enabled: prefs?.enabled ?? false,
    blockAds: prefs?.blockAds ?? true,
    blockTrackers: prefs?.blockTrackers ?? true,
    blockCookieBanners: prefs?.blockCookieBanners ?? true,
  }
}

export async function buildNativeSettingsSnapshot(
  options?: SettingsWindowShowOptions,
): Promise<NativeSettingsSnapshot> {
  const selectedPaneId = normalizeSettingsSection(options?.section)
  const appVersion = typeof app?.getVersion === 'function' ? app.getVersion() : '0.0.0'
  const preferences = getNativeSettingsPreferences()
  const defaultChatModelMenu = buildDefaultChatModelMenu(
    listBuiltinRuntimeManagedAgentRuntimeCatalogs({
      preferences: { ...preferences, piRuntimeModelOverrides: getPiRuntimeModelOverrides() },
    }),
    readSolDeclaredChatDefaults()?.model,
  )
  const effectiveUpdateChannel = getBrowserShellUpdateState().requestedChannel
  const contentBlockingPrefs = getContentBlockingPrefsForSettings(options)
  const updatePhase = getNativeSettingsUpdatePhase()
  const updateStatusAccessory: NativeSettingsInfoRowSnapshot['statusAccessory'] =
    updatePhase === 'checking' ? 'loading' : updatePhase === 'checked' ? 'success' : 'none'

  const agentAuthStatuses = await getAgentAuthStatuses()
  const workOSAuthSession = await getWorkOSAuthSession()
  const accountTitle = workOSAuthSession.authenticated && workOSAuthSession.user
    ? getWorkOSAuthUserFirstName(workOSAuthSession.user)
    : 'Account'
  const providerAuth = Object.fromEntries(
    PI_INFERENCE_PROVIDERS.map((provider) => [provider.id, {
      connected: agentAuthStatuses[provider.id]?.connected ?? false,
      credentialSource: agentAuthStatuses[provider.id]?.credentialSource ?? 'none',
      credentialType: agentAuthStatuses[provider.id]?.credentialType ?? 'none',
    }]),
  ) as Record<PiInferenceProviderId, ProviderAuthSnapshot>
  const harnessCredentialAuth = await getHarnessSetupLaneCredentialSnapshots(AGENT_HARNESS_SETTINGS_CONFIGS)
  const codexConfigStatus = await getUserCodexConfigStatus()
  const codexConfigAuth: ProviderAuthSnapshot = {
    connected: codexConfigStatus.connected,
    credentialSource: codexConfigStatus.credentialSource,
    credentialType: codexConfigStatus.credentialType,
    description: codexConfigStatus.description,
    providerLabel: codexConfigStatus.providerLabel,
    authLabel: codexConfigStatus.authLabel,
  }
  const claudeCodeConfigStatus = await getUserClaudeCodeConfigStatus()
  const claudeCodeConfigAuth: ProviderAuthSnapshot = {
    connected: claudeCodeConfigStatus.connected,
    credentialSource: claudeCodeConfigStatus.credentialSource,
    credentialType: claudeCodeConfigStatus.credentialType,
    description: claudeCodeConfigStatus.description,
    providerLabel: claudeCodeConfigStatus.providerLabel,
    authLabel: claudeCodeConfigStatus.authLabel,
  }
  const cursorConfigStatus = await getUserCursorConfigStatus()
  const cursorConfigAuth: ProviderAuthSnapshot = {
    connected: cursorConfigStatus.connected,
    credentialSource: cursorConfigStatus.credentialSource,
    credentialType: cursorConfigStatus.credentialType,
    description: cursorConfigStatus.description,
    providerLabel: cursorConfigStatus.providerLabel,
    authLabel: cursorConfigStatus.authLabel,
  }
  const nativeConfigAuth: NativeHarnessConfigAuth = {
    codex: codexConfigAuth,
    claudeCode: claudeCodeConfigAuth,
    cursor: cursorConfigAuth,
  }

  const nativePanesBySection = new Map(
    NATIVE_PANE_DEFINITIONS.map((pane) => [pane.sectionId, pane])
  )
  const toolbarItems: NativeSettingsToolbarItemSnapshot[] = NATIVE_TOOLBAR_SECTION_ORDER
    .map((sectionId) => nativePanesBySection.get(sectionId))
    .filter((pane): pane is NativePaneDefinition => Boolean(pane))
    .map((pane) => ({
      id: pane.sectionId,
      label: pane.sectionId === 'account' ? accountTitle : pane.toolbarLabel,
      paneId: pane.sectionId,
      icon: pane.toolbarIcon,
    }))

  const panes = {} as Record<SettingsSectionId, NativeSettingsPaneSnapshot>

  for (const pane of NATIVE_PANE_DEFINITIONS) {
    const label = SETTINGS_SECTION_LABELS[pane.sectionId]

    switch (pane.sectionId) {
      case 'account':
        panes.account = {
          id: 'account',
          label,
          kind: 'account',
          title: accountTitle,
          toolbarLabel: accountTitle,
          toolbarIcon: pane.toolbarIcon,
          fields: workOSAuthSession.authenticated && workOSAuthSession.user
            ? [
                {
                  id: 'name',
                  label: 'Name',
                  value: getWorkOSAuthUserDisplayName(workOSAuthSession.user),
                  buttonLabel: '',
                },
                {
                  id: 'email',
                  label: 'Email',
                  value: workOSAuthSession.user.email,
                  buttonLabel: '',
                },
              ]
            : [
                {
                  id: 'status',
                  label: 'Status',
                  value: 'Not signed in',
                  buttonLabel: 'Sign In',
                  actionPayload: { type: 'connect-workos-auth', screenHint: 'sign-in' },
                },
                {
                  id: 'signup',
                  label: 'Account',
                  value: 'Create an account',
                  buttonLabel: 'Sign Up',
                  actionPayload: { type: 'connect-workos-auth', screenHint: 'sign-up' },
                },
                {
                  id: 'redirect',
                  label: 'Redirect',
                  value: 'sol-workos-auth://callback',
                  buttonLabel: '',
                },
              ],
          rows: [
            sectionHeader('appearance-header', 'Appearance'),
            infoRow('theme-preference', 'Appearance', {
              value: getThemePreferenceLabel(preferences.themePreference),
              menuOptions: buildThemePreferenceMenuOptions(preferences.themePreference),
            }),
          ],
        }
        break

      case 'chat':
        panes.chat = {
          id: 'chat',
          label,
          kind: 'chat',
          title: label,
          toolbarLabel: pane.toolbarLabel,
          toolbarIcon: pane.toolbarIcon,
          chat: buildNativeChatPane({
            harnessSettingsConfigs: AGENT_HARNESS_SETTINGS_CONFIGS,
            providerAuth,
            credentialAuth: harnessCredentialAuth,
            nativeConfigAuth,
          }),
          rows: [],
        }
        break

      case 'tabs':
        panes.tabs = {
          id: 'tabs',
          label,
          kind: 'tabs',
          title: label,
          toolbarLabel: pane.toolbarLabel,
          toolbarIcon: pane.toolbarIcon,
          tabs: {
            layoutOptions: [
              {
                id: 'top-of-window',
                label: 'Top of Window',
                imagePath: resolveBrowserShellAssetPath('settings/tabs/top_window_tabs.png'),
                disabled: true,
                badgeLabel: 'Coming soon',
              },
              {
                id: 'sidebar',
                label: 'Sidebar',
                imagePath: resolveBrowserShellAssetPath('settings/tabs/sidebar_tabs.png'),
                selected: preferences.tabLayout === 'sidebar',
                actionPayload: {
                  type: 'update-preference',
                  key: 'tabLayout',
                  value: 'sidebar',
                },
              },
            ],
          },
          rows: [
            infoRow('bookmark-bar-visibility', 'Show Bookmarks Bar', {
              value: getBookmarkBarVisibilityLabel(preferences.bookmarkBarVisibility),
              menuOptions: buildBookmarkBarVisibilityMenuOptions(preferences.bookmarkBarVisibility),
            }),
          ],
        }
        break

      case 'privacy':
        panes.privacy = {
          id: 'privacy',
          label,
          kind: 'rows',
          title: label,
          toolbarLabel: pane.toolbarLabel,
          toolbarIcon: pane.toolbarIcon,
          rows: [
            sectionHeader('privacy-blocking-header', 'Blocking'),
            infoRow('enable-content-blocking', 'Content blocking', {
              checkboxValue: contentBlockingPrefs.enabled,
              actionPayload: {
                type: 'update-content-blocking-preference',
                key: 'enabled',
                value: !contentBlockingPrefs.enabled,
              },
            }),
            infoRow('block-ads', 'Block ads', {
              checkboxValue: contentBlockingPrefs.blockAds,
              actionPayload: {
                type: 'update-content-blocking-preference',
                key: 'blockAds',
                value: !contentBlockingPrefs.blockAds,
              },
            }),
            infoRow('block-trackers', 'Block trackers', {
              checkboxValue: contentBlockingPrefs.blockTrackers,
              actionPayload: {
                type: 'update-content-blocking-preference',
                key: 'blockTrackers',
                value: !contentBlockingPrefs.blockTrackers,
              },
            }),
            infoRow('block-cookie-banners', 'Block cookie banners', {
              checkboxValue: contentBlockingPrefs.blockCookieBanners,
              actionPayload: {
                type: 'update-content-blocking-preference',
                key: 'blockCookieBanners',
                value: !contentBlockingPrefs.blockCookieBanners,
              },
            }),
            infoRow('advanced-privacy-settings', 'Advanced Settings', {
              buttonLabel: 'Advanced Settings',
              actionPayload: {
                type: 'open-profile-url',
                url: 'sol://settings/privacy',
                profileId: options?.profileId,
              },
            }),
            sectionHeader('privacy-data-header', 'Data'),
            infoRow('share-content-data', 'Share content data to help improve Sol', {
              description: 'This data will not be tied to your profile',
              checkboxValue: preferences.shareContentData,
              actionPayload: {
                type: 'update-preference',
                key: 'shareContentData',
                value: !preferences.shareContentData,
              },
            }),
          ],
        }
        break

      case 'shortcuts':
        panes.shortcuts = {
          id: 'shortcuts',
          label,
          kind: 'shortcuts',
          title: label,
          toolbarLabel: pane.toolbarLabel,
          toolbarIcon: pane.toolbarIcon,
          shortcuts: {
            ...getBrowserKeybindingsSnapshot(),
            categories: BROWSER_SHORTCUT_CATEGORIES.map((category) => ({
              id: category.id,
              label: category.label,
            })),
            selectedCommandId: 'tabs.new',
            selectedCategory: 'all',
          },
        }
        break

      case 'memory':
        panes.memory = {
          id: 'memory',
          label,
          kind: 'rows',
          title: label,
          toolbarLabel: pane.toolbarLabel,
          toolbarIcon: pane.toolbarIcon,
          rows: [
            sectionHeader('memory-performance-header', 'Performance'),
            infoRow('memory-saver', 'Memory Saver', {
              value: 'gauge.with.dots.needle.bottom.50percent',
              actionPayload: {
                type: 'open-profile-url',
                url: 'sol://settings/performance',
                profileId: options?.profileId,
              },
            }),
            infoRow('tab-memory', 'Tab Memory', {
              value: 'rectangle.stack',
              actionPayload: {
                type: 'open-profile-url',
                url: 'sol://discards',
                profileId: options?.profileId,
              },
            }),
          ],
        }
        break

      case 'profiles':
        panes.profiles = {
          id: 'profiles',
          label,
          kind: 'profiles',
          title: label,
          toolbarLabel: pane.toolbarLabel,
          toolbarIcon: pane.toolbarIcon,
          profiles: buildNativeProfilesPane(options?.profileId),
          rows: [
            infoRow('privacy', 'Privacy and Security', {
              value: 'lock.shield',
              actionPayload: {
                type: 'open-profile-url',
                url: 'sol://settings/privacy',
                profileId: options?.profileId,
              },
            }),
            infoRow('threat-protection', 'Threat Protection', {
              value: 'shield',
              actionPayload: {
                type: 'open-profile-url',
                url: 'sol://settings/security',
                profileId: options?.profileId,
              },
            }),
            infoRow('passwords', 'Passwords', {
              value: 'key',
              actionPayload: {
                type: 'open-profile-url',
                url: 'sol://password-manager/passwords',
                profileId: options?.profileId,
              },
            }),
            infoRow('credit-cards', 'Credit Cards', {
              value: 'creditcard',
              actionPayload: {
                type: 'open-profile-url',
                url: 'sol://settings/payments',
                profileId: options?.profileId,
              },
            }),
            infoRow('notifications', 'Notifications', {
              value: 'bell.badge',
              actionPayload: {
                type: 'open-profile-url',
                url: 'sol://settings/content/notifications',
                profileId: options?.profileId,
              },
            }),
          ],
        }
        break

      case 'advanced':
        panes.advanced = {
          id: 'advanced',
          label,
          kind: 'rows',
          title: label,
          toolbarLabel: pane.toolbarLabel,
          toolbarIcon: pane.toolbarIcon,
          rows: [
            sectionHeader('files-header', 'Files'),
            infoRow('preferred-editor', 'Default IDE', {
              value: getPreferredEditorLabel(preferences.preferredEditor),
              menuOptions: buildPreferredEditorMenuOptions(preferences.preferredEditor),
            }),
            sectionHeader('advanced-extensions-header', 'Extensions'),
            infoRow('disable-extension-newtab-overrides', 'Disable New Tab overrides', {
              description: 'Ignore extension New Tab Page overrides and keep Sol as the New Tab page.',
              checkboxValue: preferences.disableExtensionNewtabOverrides,
              actionPayload: {
                type: 'update-preference',
                key: 'disableExtensionNewtabOverrides',
                value: !preferences.disableExtensionNewtabOverrides,
              },
            }),
            sectionHeader('advanced-chat-header', 'Chat'),
            infoRow('default-chat-model', 'Default model', {
              description: 'Model new agent chats start with. Saved to ~/.sol/settings.toml.',
              value: defaultChatModelMenu.value,
              menuOptions: defaultChatModelMenu.menuOptions,
            }),
            infoRow('hide-reasoning-events', 'Hide reasoning events', {
              description: 'Hide intermediate reasoning events from agent chats.',
              checkboxValue: preferences.hideReasoningEvents,
              actionPayload: {
                type: 'update-preference',
                key: 'hideReasoningEvents',
                value: !preferences.hideReasoningEvents,
              },
            }),
            infoRow('add-co-author-trailer', 'Sol Browser commit attribution', {
              description: 'Add Sol Browser as a co-author when the agent creates Git commits.',
              checkboxValue: preferences.addCoAuthorTrailer,
              actionPayload: {
                type: 'update-preference',
                key: 'addCoAuthorTrailer',
                value: !preferences.addCoAuthorTrailer,
              },
            }),
            infoRow('share-chat-telemetry', 'Use my chats to improve Sol', {
              description: 'Share agent chat telemetry to help us improve Sol.',
              checkboxValue: preferences.shareChatTelemetry,
              actionPayload: {
                type: 'update-preference',
                key: 'shareChatTelemetry',
                value: !preferences.shareChatTelemetry,
              },
            }),
            infoRow('completion-sound', 'Agent Completion Sound', {
              checkboxValue: preferences.agentCompletionSound,
              actionPayload: {
                type: 'update-preference',
                key: 'agentCompletionSound',
                value: !preferences.agentCompletionSound,
              },
            }),
          ],
        }
        break

      case 'about':
        panes.about = {
          id: 'about',
          label,
          kind: 'about',
          title: label,
          toolbarLabel: pane.toolbarLabel,
          toolbarIcon: pane.toolbarIcon,
          heroTitle: 'Sol',
          rows: [
            sectionHeader('app-header', 'Application'),
            infoRow('app-version', 'Version', {
              value: appVersion,
            }),

            sectionHeader('updates-header', 'Updates'),
            infoRow('update-channel', 'Channel', {
              value: getUpdateChannelLabel(effectiveUpdateChannel),
              menuOptions: buildUpdateChannelMenuOptions(effectiveUpdateChannel),
            }),
            infoRow('check-for-updates', 'Update App', {
              buttonLabel: 'Check for Updates',
              buttonEnabled: updatePhase !== 'checking',
              statusAccessory: updateStatusAccessory,
              reserveStatusAccessory: true,
              actionPayload: { type: 'check-for-updates' },
            }),

            sectionHeader('system-header', 'System'),
            infoRow('platform', 'Platform', {
              value: `${process.platform} ${process.arch}`,
            }),
            infoRow('engine', 'Chromium', {
              value: process.versions.chrome,
            }),
          ],
        }
        break
    }
  }

  const selectedToolbarItemId = toolbarItems.some((item) => item.paneId === selectedPaneId) ? selectedPaneId : 'account'

  return {
    selectedPaneId,
    selectedToolbarItemId,
    toolbarItems,
    panes,
    appearance: preferences.themePreference,
    metadata: {
      profileId: options?.profileId,
      workspacePath: options?.workspacePath,
    },
  }
}
