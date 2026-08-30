export const NATIVE_BROWSER_SHELL_SHOW_CHANNEL = 'native-browser-shell:show'
export const NATIVE_BROWSER_SHELL_UPDATE_CHANNEL = 'native-browser-shell:update'
export const NATIVE_BROWSER_SHELL_HIDE_CHANNEL = 'native-browser-shell:hide'
export const NATIVE_BROWSER_SHELL_FOCUS_ADDRESS_CHANNEL = 'native-browser-shell:focus-address'
export const NATIVE_BROWSER_SHELL_INTENT_EVENT = 'native-browser-shell:intent'

export const NATIVE_BROWSER_SHELL_SIDEBAR_WIDTH = 220
export const NATIVE_BROWSER_SHELL_TOOLBAR_HEIGHT = 40

export interface NativeBrowserShellTab {
  tabId: number
  title: string
  url: string
  active: boolean
  pinned: boolean
  loading: boolean
  audible: boolean
  muted: boolean
  favicons: string[]
}

export interface NativeBrowserShellTabGroup {
  id: string
  name: string
  tabIds: number[]
  collapsed: boolean
  color?: string
  pinned: boolean
  kind?: string
  managed: boolean
}

export type NativeBrowserShellTabSlotNode =
  | { kind: 'leaf'; id: string; tabId: number }
  | {
      kind: 'split'
      id: string
      axis: 'horizontal' | 'vertical'
      children: NativeBrowserShellTabSlotNode[]
      sizes?: number[]
    }

export interface NativeBrowserShellTabLayout {
  slots: Array<{ id: string; root: NativeBrowserShellTabSlotNode }>
  activeSlotId: string | null
  focusedCellId: string | null
}

export interface NativeBrowserShellMetrics {
  sidebarWidth: number
  sidebarMinimumWidth: number
  sidebarMaximumWidth: number
  toolbarHeight: number
  sidebarHeaderHeight: number
  listTopInset: number
  listBottomInset: number
  normalLeftInset: number
  normalRightInset: number
  groupedLeftInset: number
  groupedRightInset: number
  groupHeaderRightInset: number
  rowHeight: number
  rowSpacing: number
  rowCornerRadius: number
  groupHeaderHeight: number
  pinnedTileHeight: number
  pinnedTileMinimumWidth: number
  pinnedTileSpacing: number
  pinnedTileCornerRadius: number
  pinnedSectionBottomInset: number
}

export interface NativeBrowserShellMotionConfiguration {
  rowDurationMilliseconds: number
  fastDurationMilliseconds: number
  collapseDurationMilliseconds: number
  springResponse: number
  springDampingRatio: number
  dragLiftScale: number
  dragLiftShadowOpacity: number
  reducedMotion: boolean
}

export interface NativeBrowserShellState {
  shellId: string
  profileName: string
  accentColor: string
  dark: boolean
  sidebarCollapsed: boolean
  activeTabId: number | null
  activeUrl: string
  activeAddressDisplayValue: string
  activeAddressEditValue: string
  canGoBack: boolean
  canGoForward: boolean
  loading: boolean
  tabs: NativeBrowserShellTab[]
  tabGroups: NativeBrowserShellTabGroup[]
  splitLayout: NativeBrowserShellTabLayout
  metrics: NativeBrowserShellMetrics
  motion: NativeBrowserShellMotionConfiguration
}

export const NATIVE_BROWSER_SHELL_TAB_COMMANDS = [
  'new-tab-right',
  'duplicate',
  'pin',
  'unpin',
  'mute',
  'unmute',
  'new-group',
  'split',
  'separate-split',
  'move-left',
  'move-right',
  'close-others',
  'close-to-right',
  'close',
] as const

export type NativeBrowserShellTabCommand = typeof NATIVE_BROWSER_SHELL_TAB_COMMANDS[number]

export const NATIVE_BROWSER_SHELL_GROUP_COMMANDS = [
  'toggle-collapsed',
  'new-tab-in-group',
  'rename-group',
  'pin-group',
  'unpin-group',
  'ungroup',
  'close-group',
] as const

export type NativeBrowserShellGroupCommand = typeof NATIVE_BROWSER_SHELL_GROUP_COMMANDS[number]

export type NativeBrowserShellIntent =
  | { shellId: string; action: 'activate-tab' | 'close-tab'; tabId: number }
  | {
      shellId: string
      action: 'new-tab' | 'go-back' | 'go-forward' | 'reload' | 'stop' | 'toggle-sidebar'
    }
  | { shellId: string; action: 'navigate'; value: string }
  | { shellId: string; action: 'resize-sidebar'; width: number }
  | {
      shellId: string
      action: 'tab-command'
      tabId: number
      command: NativeBrowserShellTabCommand
    }
  | {
      shellId: string
      action: 'group-command'
      groupId: string
      command: NativeBrowserShellGroupCommand
      value?: string
    }
  | {
      shellId: string
      action: 'reorder-tab'
      tabId: number
      targetTabId: number
      targetGroupId: string | null
      targetGroupTabIndex: number | null
      index: number
    }
  | { shellId: string; action: 'reorder-group'; groupId: string; index: number }
