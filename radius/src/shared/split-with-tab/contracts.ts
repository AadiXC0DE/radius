import type {
  TabSearchPopoverEntry,
  TabSearchPopoverPlacement,
} from '@shared/tab-search/contracts'

export const SPLIT_WITH_TAB_SHOW_MENU_CHANNEL = 'browser-shell:split-with-tab:show-menu'
export const SPLIT_WITH_TAB_HIDE_MENU_CHANNEL = 'browser-shell:split-with-tab:hide-menu'

export interface SplitWithTabMenuShowRequest {
  promptId: string
  anchorRect: { x: number; y: number; width: number; height: number }
  coordinateSpace?: 'view' | 'screen'
  sourceCellId?: string | null
  sourceTabId?: number
  tabs: TabSearchPopoverEntry[]
  placement?: TabSearchPopoverPlacement
  commands?: SplitWithTabMenuCommand[]
}

export const SPLIT_WITH_TAB_MENU_COMMAND_ACTIONS = [
  'new-tab',
  'move-tab-left',
  'move-tab-right',
  'add-left-split',
  'add-right-split',
  'add-down-split',
  'add-up-split',
  'separate-tab-from-split',
] as const

export type SplitWithTabMenuCommandAction =
  typeof SPLIT_WITH_TAB_MENU_COMMAND_ACTIONS[number]

export const SPLIT_WITH_TAB_MENU_MUTATION_ACTIONS = [
  'select',
  ...SPLIT_WITH_TAB_MENU_COMMAND_ACTIONS,
] as const

export type SplitWithTabMenuMutationAction =
  typeof SPLIT_WITH_TAB_MENU_MUTATION_ACTIONS[number]

export interface SplitWithTabMenuCommand {
  action: SplitWithTabMenuCommandAction
  label: string
  enabled?: boolean
  separatorBefore?: boolean
}

export type SplitWithTabMenuAction =
  | SplitWithTabMenuMutationAction
  | 'cancel'
  | 'dismiss'

export interface SplitWithTabMenuShowResponse {
  action: SplitWithTabMenuAction
  tabId: number | null
}

export interface SplitWithTabMenuHideRequest {
  promptId: string
}
