import { join } from 'node:path'

import { app, session, type Session } from 'electron'

import {
  SETTINGS_SECTION_DEFINITIONS,
  SETTINGS_SECTION_LABELS,
  normalizeSettingsSection,
  type NativeSettingsAction,
  type NativeSettingsChatAgentSnapshot,
  type NativeSettingsChatPaneSnapshot,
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
import { getNativeSettingsPreferences } from './settings-preferences-store'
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
  PI_CUSTOM_PROVIDER_ROW,
  PI_AZURE_OPENAI_PROVIDER_ID,
  PI_INFERENCE_PROVIDERS,
  type PiInferenceProviderDefinition,
  type PiInferenceProviderId,
} from '@shared/pi/inference-providers'
import { getPiRuntimeModelsForProvider } from '@shared/pi/codex-models'
import {
  getPiProviderCredentialAuthStatus,
  getPiRuntimeModelOverrides,
  type PiProviderAuthStatus,
} from '@main/lib/pi/pi-auth'
import type {
  BrowserShellAgentCredentialSource,
  BrowserShellAgentCredentialType,
} from '@shared/agent-auth/contracts'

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

type ProviderAuthSnapshot = {
  connected: boolean
  credentialSource: BrowserShellAgentCredentialSource
  credentialType: BrowserShellAgentCredentialType
}

type NativeSettingsBuiltinChatAgentSnapshot = NativeSettingsChatAgentSnapshot & {
  id: NativeSettingsChatAgentSnapshot['id']
  connected: boolean
  preferenceValue: PiInferenceProviderId
}

const ANTHROPIC_PROVIDER_ID = 'anthropic' as PiInferenceProviderId
const ANTHROPIC_API_KEY_ROW_ID = 'anthropic-api-key' as const
const DISCONNECTED_PROVIDER_AUTH: ProviderAuthSnapshot = {
  connected: false,
  credentialSource: 'none',
  credentialType: 'none',
}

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
      status: row.connectionStatus,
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

function providerModelLabels(providerId: PiInferenceProviderId, fallback: readonly string[] = []): string[] {
  try {
    const configuredModels = getPiRuntimeModelOverrides()[providerId]
    if (configuredModels && configuredModels.length > 0) {
      return [...new Set(configuredModels.map((model) => model.label))]
    }

    const models = [...getPiRuntimeModelsForProvider(providerId)]
    if (providerId === 'anthropic') {
      const anthropicPreviewRank = new Map([
        ['claude-opus-4-8', 0],
        ['claude-opus-4-7', 1],
        ['claude-opus-4-6', 2],
        ['claude-opus-4-5', 3],
        ['claude-sonnet-4-6', 4],
        ['claude-sonnet-4-5', 5],
        ['claude-haiku-4-5', 6],
      ])
      models.sort((a, b) => (
        (anthropicPreviewRank.get(a.modelId) ?? Number.MAX_SAFE_INTEGER) -
        (anthropicPreviewRank.get(b.modelId) ?? Number.MAX_SAFE_INTEGER)
      ))
    }
    const labels = [...new Set(models.map((model) => model.label))]
    if (labels.length > 0) {
      return labels
    }
  } catch {
    // Keep settings resilient when a dev checkout has not installed Pi yet.
  }

  return [...fallback]
}

function providerSetupItems(provider: PiInferenceProviderDefinition): string[] {
  const items: string[] = []
  if (provider.envVars?.length) {
    items.push(`Environment: ${provider.envVars.join(' or ')}`)
  }
  if (provider.requiredEnvVars?.length) {
    items.push(`Also requires: ${provider.requiredEnvVars.join(', ')}`)
  }
  if (provider.requiredAnyEnvVars?.length) {
    items.push(`Requires one of: ${provider.requiredAnyEnvVars.join(', ')}`)
  }
  if (provider.authJsonKey) {
    items.push(`auth.json key: ${provider.authJsonKey}`)
  }
  return items
}

function providerPrimaryAction(
  provider: PiInferenceProviderDefinition & { id: PiInferenceProviderId },
  auth: ProviderAuthSnapshot,
): NativeSettingsAction {
  if (provider.authKind === 'oauth') {
    if (!auth.connected) return { type: 'connect-agent', agent: provider.id }
    if (auth.credentialSource === 'auth-file') return { type: 'disconnect-agent', agent: provider.id }
    return {
      type: 'open-provider-config',
      target: auth.credentialSource === 'models-json' ? 'models-file' : 'auth-file',
      agent: provider.id,
    }
  }

  if (provider.authKind === 'ambient') {
    if (provider.id === 'google-vertex') {
      return { type: 'open-provider-config', target: 'auth-file', agent: provider.id }
    }
    return { type: 'open-provider-setup', agent: provider.id }
  }

  return {
    type: 'open-provider-config',
    target: provider.id === PI_AZURE_OPENAI_PROVIDER_ID ? 'models-file' : 'auth-file',
    agent: provider.id,
  }
}

function providerSecondaryAction(
  provider: PiInferenceProviderDefinition & { id: PiInferenceProviderId },
): Pick<NativeSettingsChatAgentSnapshot, 'secondaryActionLabel' | 'secondaryActionPayload'> {
  if (provider.id === 'google-vertex') {
    return {
      secondaryActionLabel: 'Use Google ADC',
      secondaryActionPayload: { type: 'open-provider-setup', agent: provider.id },
    }
  }
  return {}
}

function providerPrimaryButton(
  provider: PiInferenceProviderDefinition & { id: PiInferenceProviderId },
  auth: ProviderAuthSnapshot,
  connectState: ReturnType<typeof getNativeChatAgentConnectState>,
): Pick<
  NativeSettingsChatAgentSnapshot,
  'buttonLabel' | 'buttonAccessoryLabel' | 'buttonStyle' | 'buttonEnabled' | 'menuActionLabel' | 'buttonAccessoryActionPayload'
> {
  if (connectState === 'running') {
    return {
      buttonLabel: 'Opening...',
      buttonAccessoryLabel: 'Cancel',
      buttonStyle: 'primary',
      buttonEnabled: false,
      menuActionLabel: 'Opening...',
      buttonAccessoryActionPayload: { type: 'cancel-agent', agent: provider.id },
    }
  }
  if (connectState === 'success' && !auth.connected) {
    return {
      buttonLabel: 'Connected',
      buttonStyle: 'secondary',
      buttonEnabled: false,
      menuActionLabel: 'Connected',
    }
  }

  if (provider.authKind === 'oauth') {
    if (auth.connected || connectState === 'success') {
      if (auth.credentialSource !== 'auth-file') {
        return {
          buttonLabel: auth.credentialSource === 'models-json' ? 'Open models.json' : 'Open Auth File',
          buttonStyle: 'secondary',
          buttonEnabled: true,
          menuActionLabel: auth.credentialSource === 'models-json' ? 'Open models.json' : 'Open Auth File',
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

  if (provider.authKind === 'ambient') {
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

  const configLabel = provider.id === PI_AZURE_OPENAI_PROVIDER_ID
    ? 'Open models.json'
    : 'Open Auth File'
  return {
    buttonLabel: auth.connected ? configLabel : 'Configure',
    buttonStyle: 'secondary',
    buttonEnabled: true,
    menuActionLabel: auth.connected ? configLabel : 'Configure',
  }
}

function buildNativeChatPane(options: {
  defaultInferenceProvider: PiInferenceProviderId
  providerAuth: Record<PiInferenceProviderId, ProviderAuthSnapshot>
  anthropicCredentialAuth?: {
    oauth: ProviderAuthSnapshot
    apiKey: ProviderAuthSnapshot
  }
}): NativeSettingsChatPaneSnapshot {
  function buildProviderAgent(
    provider: PiInferenceProviderDefinition & { id: PiInferenceProviderId },
    auth: ProviderAuthSnapshot,
    connectState: ReturnType<typeof getNativeChatAgentConnectState>,
    overrides: Partial<NativeSettingsBuiltinChatAgentSnapshot> = {},
  ): NativeSettingsBuiltinChatAgentSnapshot {
    const connected = auth.connected || connectState === 'success'
    const primaryButton = providerPrimaryButton(provider, auth, connectState)
    const disconnectAction: NativeSettingsAction | undefined =
      connected && auth.credentialSource === 'auth-file'
        ? { type: 'disconnect-agent', agent: provider.id }
        : undefined

    return {
      id: provider.id,
      label: provider.label,
      logo: provider.logo,
      description: provider.description,
      overview: provider.overview,
      models: providerModelLabels(provider.id, provider.modelHighlights),
      setupItems: providerSetupItems(provider),
      authKind: provider.authKind,
      credentialSource: auth.credentialSource,
      credentialType: auth.credentialType,
      connectionStatus:
        connected
          ? 'connected'
          : connectState === 'running'
            ? 'connecting'
            : 'disconnected',
      connected,
      preferenceValue: provider.id,
      defaultProvider: provider.id === options.defaultInferenceProvider,
      actionPayload: providerPrimaryAction(provider, auth),
      disconnectActionPayload: disconnectAction,
      ...providerSecondaryAction(provider),
      ...primaryButton,
      ...overrides,
    }
  }

  const allProviders: NativeSettingsBuiltinChatAgentSnapshot[] = PI_INFERENCE_PROVIDERS.flatMap((provider) => {
    const auth = options.providerAuth[provider.id] ?? DISCONNECTED_PROVIDER_AUTH
    const connectState = getNativeChatAgentConnectState(provider.id)

    if (provider.id !== ANTHROPIC_PROVIDER_ID) {
      return [buildProviderAgent(provider, auth, connectState)]
    }

    const subscriptionAuth = options.anthropicCredentialAuth?.oauth ?? authForCredentialType(auth, 'oauth')
    const apiKeyAuth = options.anthropicCredentialAuth?.apiKey ?? authForCredentialType(auth, 'api-key')
    const apiKeyProvider = {
      ...provider,
      label: 'Anthropic API key',
      shortLabel: 'Anthropic',
      logo: 'anthropic' as const,
      category: 'api-key' as const,
      authKind: 'api-key' as const,
      description: 'Anthropic API key',
      overview: 'Bring your own Anthropic API key for direct access to Claude models.',
      connectedMessage: 'Anthropic API key configured.',
      authJsonKey: undefined,
      envVars: ['ANTHROPIC_API_KEY'],
    }
    const anthropicIsDefault = options.defaultInferenceProvider === ANTHROPIC_PROVIDER_ID
    const anthropicDefaultUsesApiKey = anthropicIsDefault && auth.credentialType === 'api-key'
    const apiKeyConfigLabel = apiKeyAuth.connected && apiKeyAuth.credentialSource === 'models-json'
      ? 'Open models.json'
      : 'Configure'

    return [
      buildProviderAgent(provider, subscriptionAuth, connectState, {
        label: 'Claude subscription',
        logo: 'claude',
        description: 'Claude subscription',
        defaultProvider: anthropicIsDefault && !anthropicDefaultUsesApiKey,
      }),
      buildProviderAgent(apiKeyProvider, apiKeyAuth, 'idle', {
        id: ANTHROPIC_API_KEY_ROW_ID,
        preferenceValue: ANTHROPIC_PROVIDER_ID,
        defaultProvider: anthropicDefaultUsesApiKey,
        setupItems: ['models.json provider: anthropic', 'Environment: ANTHROPIC_API_KEY'],
        buttonLabel: apiKeyConfigLabel,
        menuActionLabel: apiKeyConfigLabel,
        actionPayload: {
          type: 'open-provider-config',
          target: 'models-file',
          agent: ANTHROPIC_PROVIDER_ID,
        },
      }),
    ]
  })

  const selectedProvider = PI_INFERENCE_PROVIDERS.find((provider) => provider.id === options.defaultInferenceProvider)
    ?? PI_INFERENCE_PROVIDERS[0]

  debugLogNativeProviderButtons(allProviders)

  return {
    defaultHeaderLabel: 'Inference Provider',
    connectHeaderLabel: 'Inference Providers',
    placeholder: selectedProvider?.label ?? 'Select provider',
    popupEnabled: allProviders.length > 0,
    defaultAgentOptions: PI_INFERENCE_PROVIDERS.map((agent) => ({
      id: agent.id,
      label: agent.label,
      logo: agent.logo,
      selected: selectedProvider?.id === agent.id,
      actionPayload: {
        type: 'update-preference',
        key: 'defaultInferenceProvider',
        value: agent.id,
      },
    })),
    agentRows: [
      ...allProviders.map((agent) => ({
        id: agent.id,
        label: agent.label,
        logo: agent.logo,
        description: agent.description,
        overview: agent.overview,
        models: agent.models,
        setupItems: agent.setupItems,
        authKind: agent.authKind,
        credentialSource: agent.credentialSource,
        credentialType: agent.credentialType,
        connectionStatus: agent.connectionStatus,
        preferenceValue: agent.preferenceValue,
        defaultProvider: agent.defaultProvider,
        menuActionLabel: agent.menuActionLabel,
        secondaryActionLabel: agent.secondaryActionLabel,
        buttonLabel: agent.buttonLabel,
        buttonStyle: agent.buttonStyle,
        buttonEnabled: agent.buttonEnabled,
        actionPayload: agent.actionPayload,
        secondaryActionPayload: agent.secondaryActionPayload,
        disconnectActionPayload: agent.disconnectActionPayload,
      })),
      {
        id: PI_CUSTOM_PROVIDER_ROW.id,
        label: PI_CUSTOM_PROVIDER_ROW.label,
        logo: PI_CUSTOM_PROVIDER_ROW.logo,
        description: PI_CUSTOM_PROVIDER_ROW.description,
        overview: PI_CUSTOM_PROVIDER_ROW.overview,
        models: [...PI_CUSTOM_PROVIDER_ROW.modelHighlights],
        setupItems: ['models.json providers', 'Pi extensions with registerProvider()', 'Local servers and private gateways'],
        authKind: PI_CUSTOM_PROVIDER_ROW.authKind,
        credentialSource: 'models-json',
        connectionStatus: 'disconnected',
        menuActionLabel: 'Open models.json',
        buttonLabel: 'Open models.json',
        buttonStyle: 'secondary',
        buttonEnabled: true,
        actionPayload: {
          type: 'open-provider-config',
          target: 'models-file',
        },
      },
    ],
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
  const anthropicCredentialAuth = {
    oauth: await getProviderCredentialAuthSnapshot(ANTHROPIC_PROVIDER_ID, 'oauth'),
    apiKey: await getProviderCredentialAuthSnapshot(ANTHROPIC_PROVIDER_ID, 'api-key'),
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
            defaultInferenceProvider: preferences.defaultInferenceProvider,
            providerAuth,
            anthropicCredentialAuth,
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
