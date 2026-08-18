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
  tabs: TabSearchPopoverEntry[]
  placement?: TabSearchPopoverPlacement
  commands?: SplitWithTabMenuCommand[]
}

export type SplitWithTabMenuCommandAction =
  | 'new-tab'
  | 'move-tab-left'
  | 'move-tab-right'
  | 'add-left-split'
  | 'add-right-split'
  | 'separate-tab-from-split'

export interface SplitWithTabMenuCommand {
  action: SplitWithTabMenuCommandAction
  label: string
  enabled?: boolean
  separatorBefore?: boolean
}

export type SplitWithTabMenuAction =
  | 'select'
  | SplitWithTabMenuCommandAction
  | 'cancel'
  | 'dismiss'

export interface SplitWithTabMenuShowResponse {
  action: SplitWithTabMenuAction
  tabId: number | null
}

export interface SplitWithTabMenuHideRequest {
  promptId: string
}
