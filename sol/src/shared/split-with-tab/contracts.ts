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
}

export type SplitWithTabMenuAction = 'select' | 'new-tab' | 'cancel' | 'dismiss'

export interface SplitWithTabMenuShowResponse {
  action: SplitWithTabMenuAction
  tabId: number | null
}

export interface SplitWithTabMenuHideRequest {
  promptId: string
}
