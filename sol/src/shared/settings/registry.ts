import type {
  NativeSettingsToolbarItemSnapshot,
  SettingsGroupDefinition,
  SettingsGroupId,
  SettingsSectionDefinition,
  SettingsSectionId,
} from './types'

export const SETTINGS_GROUP_DEFINITIONS: SettingsGroupDefinition[] = [
  { id: 'account', label: 'Account', icon: 'account' },
  { id: 'tabs', label: 'Tabs', icon: 'tabs' },
  { id: 'privacy', label: 'Privacy', icon: 'privacy' },
  { id: 'profiles', label: 'Profiles', icon: 'users' },
  { id: 'memory', label: 'Memory', icon: 'memory' },
  { id: 'apps', label: 'Apps', icon: 'apps' },
  { id: 'skills', label: 'Skills', icon: 'skills' },
  { id: 'chat', label: 'Chat', icon: 'message-square' },
  { id: 'shortcuts', label: 'Shortcuts', icon: 'keyboard' },
  { id: 'advanced', label: 'Advanced', icon: 'sliders' },
  { id: 'about', label: 'Info', icon: 'info' },
]

export const SETTINGS_SECTION_DEFINITIONS: SettingsSectionDefinition[] = [
  {
    id: 'account',
    label: 'Account',
    groupId: 'account',
    icon: 'account',
    aliases: ['user', 'login'],
    showInSidebar: true,
    showInNativeGroup: true,
  },
  {
    id: 'general',
    label: 'General',
    groupId: 'general',
    icon: 'settings',
    showInSidebar: false,
    showInNativeGroup: false,
  },
  {
    id: 'tabs',
    label: 'Tabs',
    groupId: 'tabs',
    icon: 'tabs',
    aliases: ['tab', 'layout'],
    showInSidebar: true,
    showInNativeGroup: true,
  },
  {
    id: 'privacy',
    label: 'Privacy',
    groupId: 'privacy',
    icon: 'privacy',
    aliases: ['security', 'permissions', 'passwords'],
    showInSidebar: true,
    showInNativeGroup: true,
  },
  {
    id: 'shortcuts',
    label: 'Shortcuts',
    groupId: 'shortcuts',
    icon: 'keyboard',
    aliases: ['keyboard', 'keybindings', 'hotkeys'],
    showInSidebar: true,
    showInNativeGroup: true,
  },
  {
    id: 'memory',
    label: 'Memory',
    groupId: 'memory',
    icon: 'memory',
    aliases: ['performance', 'resources'],
    showInSidebar: true,
    showInNativeGroup: true,
  },
  {
    id: 'chat',
    label: 'Chat',
    groupId: 'chat',
    icon: 'message-square',
    showInSidebar: true,
    showInNativeGroup: true,
  },
  {
    id: 'apps',
    label: 'Apps',
    groupId: 'apps',
    icon: 'apps',
    aliases: ['extensions'],
    showInSidebar: true,
    showInNativeGroup: true,
  },
  {
    id: 'skills',
    label: 'Skills',
    groupId: 'skills',
    icon: 'skills',
    aliases: ['ai', 'mcp', 'agents'],
    showInSidebar: true,
    showInNativeGroup: true,
  },
  {
    id: 'agents',
    label: 'Agents',
    groupId: 'agents',
    icon: 'cpu',
    aliases: ['ai', 'mcp', 'skills'],
    showInSidebar: false,
    showInNativeGroup: false,
  },
  {
    id: 'profiles',
    label: 'Profiles',
    groupId: 'profiles',
    icon: 'users',
    aliases: ['browser', 'sessions'],
    showInSidebar: true,
    showInNativeGroup: true,
  },
  {
    id: 'advanced',
    label: 'Advanced',
    groupId: 'advanced',
    icon: 'sliders',
    aliases: ['beta', 'project'],
    showInSidebar: true,
    showInNativeGroup: true,
  },
  {
    id: 'about',
    label: 'Info',
    groupId: 'about',
    icon: 'info',
    aliases: ['about', 'version', 'updates'],
    showInSidebar: true,
    showInNativeGroup: true,
  },
]

export const SETTINGS_NAV_SECTION_GROUPS: SettingsSectionId[][] = [
  ['account'],
  ['tabs'],
  ['privacy'],
  ['profiles'],
  ['memory'],
  ['apps'],
  ['skills'],
  ['chat'],
  ['shortcuts'],
  ['advanced'],
  ['about'],
]

export const SETTINGS_NATIVE_TOOLBAR_ITEMS: NativeSettingsToolbarItemSnapshot[] = [
  { id: 'account', label: 'Account', paneId: 'account', icon: 'person.crop.rectangle' },
  { id: 'tabs', label: 'Tabs', paneId: 'tabs', icon: 'square.on.square' },
  { id: 'privacy', label: 'Privacy', paneId: 'privacy', icon: 'hand.raised' },
  { id: 'profiles', label: 'Profiles', paneId: 'profiles', icon: 'person.2' },
  { id: 'memory', label: 'Memory', paneId: 'memory', icon: 'signature' },
  { id: 'apps', label: 'Apps', paneId: 'apps', icon: 'app' },
  { id: 'skills', label: 'Skills', paneId: 'skills', icon: 'list.bullet.rectangle' },
  { id: 'shortcuts', label: 'Shortcuts', paneId: 'shortcuts', icon: 'keyboard' },
  { id: 'advanced', label: 'Advanced', paneId: 'advanced', icon: 'slider.horizontal.3' },
]

export const SETTINGS_SECTION_LABELS = Object.fromEntries(
  SETTINGS_SECTION_DEFINITIONS.map((section) => [section.id, section.label])
) as Record<SettingsSectionId, string>

export const SETTINGS_GROUP_LABELS = Object.fromEntries(
  SETTINGS_GROUP_DEFINITIONS.map((group) => [group.id, group.label])
) as Record<SettingsGroupId, string>

export const SETTINGS_GROUP_SECTIONS = SETTINGS_GROUP_DEFINITIONS.reduce(
  (groups, group) => {
    groups[group.id] = SETTINGS_SECTION_DEFINITIONS.filter(
      (section) => section.groupId === group.id && section.showInNativeGroup
    ).map((section) => section.id)
    return groups
  },
  {} as Record<SettingsGroupId, SettingsSectionId[]>
)

export const SETTINGS_SECTIONS_BY_ID = Object.fromEntries(
  SETTINGS_SECTION_DEFINITIONS.map((section) => [section.id, section])
) as Record<SettingsSectionId, SettingsSectionDefinition>

const SETTINGS_ALIAS_LOOKUP = SETTINGS_SECTION_DEFINITIONS.reduce(
  (lookup, section) => {
    for (const alias of section.aliases ?? []) {
      lookup[alias] = section.id
    }
    return lookup
  },
  {} as Record<string, SettingsSectionId>
)

export function normalizeSettingsSection(section?: string): SettingsSectionId {
  if (!section) return 'account'
  if (section in SETTINGS_ALIAS_LOOKUP) {
    return SETTINGS_ALIAS_LOOKUP[section]
  }
  if (section in SETTINGS_SECTIONS_BY_ID) {
    return section as SettingsSectionId
  }
  return 'account'
}

export function getSettingsGroupForSection(section: SettingsSectionId): SettingsGroupId {
  return SETTINGS_SECTIONS_BY_ID[section]?.groupId ?? 'tabs'
}

export function getSectionsForGroup(groupId: SettingsGroupId): SettingsSectionId[] {
  return SETTINGS_GROUP_SECTIONS[groupId] ?? ['account']
}

export function getNativeToolbarItemIdForSection(section?: string): string {
  const normalizedSection = normalizeSettingsSection(section)
  const item = SETTINGS_NATIVE_TOOLBAR_ITEMS.find((toolbarItem) => toolbarItem.paneId === normalizedSection)
  return item?.id ?? 'account'
}
