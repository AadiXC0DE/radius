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
  type SettingsIconId,
  type SettingsSectionId,
  type SettingsWindowShowOptions,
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
import { BROWSER_SHORTCUT_CATEGORIES } from '@shared/shortcuts/contracts'
import { getBrowserKeybindingsSnapshot } from '@main/lib/keybindings/keybindings-store'
import {
  getBrowserShellUpdateChannelLabel,
  getBrowserShellUpdateChannelOptions,
  getBrowserShellUpdateState,
} from '@main/lib/updates/update-controller'
import {
  PI_INFERENCE_PROVIDERS,
  type PiInferenceProviderId,
} from '@shared/pi/inference-providers'

type ElectronContentBlockingPrefs = {
  enabled: boolean
  blockAds: boolean
  blockTrackers: boolean
  blockCookieBanners: boolean
}

type ElectronContentBlockingSession = Session & {
  getContentBlockingPrefs?: () => Partial<ElectronContentBlockingPrefs>
}

export type NativeSettingsAccountSnapshotInput = {
  name?: string | null
  email?: string | null
}

const NATIVE_ICON_TO_SF_SYMBOL: Record<SettingsIconId, string> = {
  user: 'person.crop.circle',
  creditcard: 'creditcard',
  tabs: 'square.on.square',
  privacy: 'hand.raised',
  keyboard: 'keyboard',
  settings: 'gearshape',
  'message-square': 'message',
  memory: 'signature',
  pro: 'seal',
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
    case 'plan':
      return 'plan'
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
  'plan',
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

function buildNativeChatPane(options: {
  defaultInferenceProvider: PiInferenceProviderId
  providerConnected: Record<PiInferenceProviderId, boolean>
}): NativeSettingsChatPaneSnapshot {
  const allProviders: Array<
    NativeSettingsChatAgentSnapshot & {
      connected: boolean
      preferenceValue: PiInferenceProviderId
    }
  > = PI_INFERENCE_PROVIDERS.map((provider) => ({
    id: provider.id,
    label: provider.label,
    logo: provider.logo,
    connected: options.providerConnected[provider.id] ?? false,
    preferenceValue: provider.id,
    actionPayload: { type: 'connect-agent', agent: provider.id },
  }))

  const connectStateByAgent = Object.fromEntries(
    allProviders.map((agent) => [agent.id, getNativeChatAgentConnectState(agent.id)])
  ) as Record<(typeof allProviders)[number]['id'], ReturnType<typeof getNativeChatAgentConnectState>>

  const selectedProvider = allProviders.find((provider) => provider.preferenceValue === options.defaultInferenceProvider)
    ?? allProviders[0]

  return {
    defaultHeaderLabel: 'Inference Provider',
    connectHeaderLabel: 'Inference Providers',
    placeholder: selectedProvider?.label ?? 'Select provider',
    popupEnabled: allProviders.length > 0,
    defaultAgentOptions: allProviders.map((agent) => ({
      id: agent.id,
      label: agent.label,
      logo: agent.logo,
      selected: selectedProvider?.id === agent.id,
      actionPayload: {
        type: 'update-preference',
        key: 'defaultInferenceProvider',
        value: agent.preferenceValue,
      },
    })),
    agentRows: allProviders.map((agent) => {
      const connectState = connectStateByAgent[agent.id]
      const connectedAction: NativeSettingsChatAgentSnapshot['actionPayload'] = {
        type: 'disconnect-agent',
        agent: agent.id,
      }

      return {
        id: agent.id,
        label: agent.label,
        logo: agent.logo,
        buttonLabel:
          connectState === 'running'
            ? 'Opening...'
            : agent.connected
              ? 'Disconnect'
              : connectState === 'success' ? 'Connected' : 'Connect',
        buttonStyle: agent.connected ? 'menu' : 'primary',
        buttonEnabled:
          agent.connected ||
          (
            connectState !== 'running' &&
            connectState !== 'success'
          ),
        actionPayload: agent.connected ? connectedAction : agent.actionPayload,
      }
    }),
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
  account?: NativeSettingsAccountSnapshotInput
): Promise<NativeSettingsSnapshot> {
  const selectedPaneId = normalizeSettingsSection(options?.section)
  const displayEmail = account?.email || 'Not available'
  const appVersion = typeof app?.getVersion === 'function' ? app.getVersion() : '0.0.0'
  const preferences = getNativeSettingsPreferences()
  const effectiveUpdateChannel = getBrowserShellUpdateState().requestedChannel
  const contentBlockingPrefs = getContentBlockingPrefsForSettings(options)
  const updatePhase = getNativeSettingsUpdatePhase()
  const updateStatusAccessory: NativeSettingsInfoRowSnapshot['statusAccessory'] =
    updatePhase === 'checking' ? 'loading' : updatePhase === 'checked' ? 'success' : 'none'

  const agentAuthStatuses = await getAgentAuthStatuses()
  // Stubbed: in the full app these come from external services
  const githubAuthenticated = false
  const githubUsername: string | undefined = undefined
  const activePlanName = 'Free'
  const isPro = false
  const providerConnected = Object.fromEntries(
    PI_INFERENCE_PROVIDERS.map((provider) => [provider.id, agentAuthStatuses[provider.id]?.connected ?? false]),
  ) as Record<PiInferenceProviderId, boolean>

  const nativePanesBySection = new Map(
    NATIVE_PANE_DEFINITIONS.map((pane) => [pane.sectionId, pane])
  )
  const toolbarItems: NativeSettingsToolbarItemSnapshot[] = NATIVE_TOOLBAR_SECTION_ORDER
    .map((sectionId) => nativePanesBySection.get(sectionId))
    .filter((pane): pane is NativePaneDefinition => Boolean(pane))
    .map((pane) => ({
      id: pane.sectionId,
      label: pane.toolbarLabel,
      paneId: pane.sectionId,
      icon: pane.toolbarIcon,
    }))

  const panes = {} as Record<SettingsSectionId, NativeSettingsPaneSnapshot>

  for (const pane of NATIVE_PANE_DEFINITIONS) {
    const label = SETTINGS_SECTION_LABELS[pane.sectionId]

    switch (pane.sectionId) {
      case 'plan':
        panes.plan = {
          id: 'plan',
          label,
          kind: 'plan',
          title: label,
          toolbarLabel: pane.toolbarLabel,
          toolbarIcon: pane.toolbarIcon,
          heroTitle: 'Welcome to Sol',
          heroSubtitle: 'One window for all your workflows',
          heroFooter: isPro ? 'Thank you for being a pro' : undefined,
          fields: [
            { id: 'first-name', label: 'First Name', value: (account?.name?.trim().split(/\s+/)[0]) || 'Not available' },
            { id: 'last-name', label: 'Last Name', value: (account?.name?.trim().split(/\s+/).slice(1).join(' ')) || '' },
            { id: 'email', label: 'Email', value: displayEmail },
          ],
          rows: [
            infoRow('plan-name', 'Current Plan', {
              value: activePlanName,
            }),
            ...(isPro
              ? [infoRow('manage-plan', 'Manage Plan', {
                  buttonLabel: 'Manage Plan',
                  actionPayload: { type: 'open-account-portal' },
                })]
              : [infoRow('upgrade-plan', 'Upgrade', {
                  buttonLabel: 'Upgrade to Pro',
                  actionPayload: { type: 'open-account-portal' },
                })]),
            sectionHeader('connections-header', 'GitHub'),
            githubAuthenticated
              ? infoRow('github', githubUsername ? `@${githubUsername}` : 'GitHub', {
                  buttonLabel: 'Disconnect',
                  actionPayload: { type: 'disconnect-github' },
                })
              : infoRow('github', 'GitHub', {
                  buttonLabel: 'Connect',
                  actionPayload: { type: 'connect-github' },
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
            providerConnected,
          }),
          rows: [
            sectionHeader('chat-preferences-header', 'Preferences'),
            infoRow('completion-sound', 'Agent Completion Sound', {
              checkboxValue: preferences.agentCompletionSound,
              actionPayload: {
                type: 'update-preference',
                key: 'agentCompletionSound',
                value: !preferences.agentCompletionSound,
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
          ],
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
                selected: preferences.tabLayout === 'top-of-window',
                actionPayload: {
                  type: 'update-preference',
                  key: 'tabLayout',
                  value: 'top-of-window',
                },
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
                url: 'chrome://settings/privacy',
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
                url: 'chrome://settings/performance',
                profileId: options?.profileId,
              },
            }),
            infoRow('tab-memory', 'Tab Memory', {
              value: 'rectangle.stack',
              actionPayload: {
                type: 'open-profile-url',
                url: 'chrome://discards',
                profileId: options?.profileId,
              },
            }),
          ],
        }
        break

      case 'pro':
        panes.pro = {
          id: 'pro',
          label,
          kind: 'rows',
          title: label,
          toolbarLabel: pane.toolbarLabel,
          toolbarIcon: pane.toolbarIcon,
          rows: [
            sectionHeader('sol-pro-header', 'Sol Pro'),
            infoRow('plan-name', 'Current Plan', {
              value: activePlanName,
            }),
            infoRow('upgrade-plan', isPro ? 'Manage Plan' : 'Upgrade', {
              buttonLabel: isPro ? 'Manage Plan' : 'Upgrade to Pro',
              actionPayload: { type: 'open-account-portal' },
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
                url: 'chrome://settings/privacy',
                profileId: options?.profileId,
              },
            }),
            infoRow('threat-protection', 'Threat Protection', {
              value: 'shield',
              actionPayload: {
                type: 'open-profile-url',
                url: 'chrome://settings/security',
                profileId: options?.profileId,
              },
            }),
            infoRow('passwords', 'Passwords', {
              value: 'key',
              actionPayload: {
                type: 'open-profile-url',
                url: 'chrome://password-manager/passwords',
                profileId: options?.profileId,
              },
            }),
            infoRow('credit-cards', 'Credit Cards', {
              value: 'creditcard',
              actionPayload: {
                type: 'open-profile-url',
                url: 'chrome://settings/payments',
                profileId: options?.profileId,
              },
            }),
            infoRow('notifications', 'Notifications', {
              value: 'bell.badge',
              actionPayload: {
                type: 'open-profile-url',
                url: 'chrome://settings/content/notifications',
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

  const selectedToolbarItemId = toolbarItems.some((item) => item.paneId === selectedPaneId) ? selectedPaneId : 'plan'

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
