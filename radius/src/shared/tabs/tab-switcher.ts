export const TAB_SWITCHER_START_CHANNEL = 'browser-shell:tab-switcher:start'
export const TAB_SWITCHER_UPDATE_CHANNEL = 'browser-shell:tab-switcher:update'
export const TAB_SWITCHER_SET_INDEX_CHANNEL = 'browser-shell:tab-switcher:set-index'
export const TAB_SWITCHER_END_CHANNEL = 'browser-shell:tab-switcher:end'
export const TAB_SWITCHER_INPUT_EVENT = 'browser-shell:tab-switcher:input'
export const TAB_SWITCHER_RESOLVE_FAVICON_CHANNEL = 'browser-shell:tab-switcher:resolve-favicon'

export interface TabSwitcherInputEvent {
  kind: 'advance' | 'commit' | 'cancel'
  shiftKey?: boolean
}

export type TabSwitcherPreviewLayout =
  | {
      kind: 'leaf'
      tabId: number
      preview?: string
    }
  | {
      kind: 'split'
      axis: 'horizontal' | 'vertical'
      children: TabSwitcherPreviewLayout[]
      sizes?: number[]
    }

export interface TabSwitcherLabelItem {
  tabId: number
  title: string
  favicon?: string
}

export interface TabSwitcherTab {
  tabId: number
  webContentsId?: number
  slotId?: string
  tabIds?: number[]
  title: string
  groupName?: string
  url: string
  favicon?: string
  /** Small source thumbnail/icon, analogous to Chromium DesktopMediaList::Source.thumbnail. */
  thumbnail?: string
  /** Large preview image, analogous to Chromium DesktopMediaList::Source.preview. */
  preview?: string
  /** Nested preview panes for split/grid slots. */
  previewLayout?: TabSwitcherPreviewLayout
  /** Per-pane label chunks for split/grid slots. */
  labelItems?: TabSwitcherLabelItem[]
}

export interface TabSwitcherStartRequest {
  sessionId: string
  tabs: TabSwitcherTab[]
  selectedIndex: number
}

export interface TabSwitcherUpdateRequest {
  sessionId: string
  tabs: TabSwitcherTab[]
  selectedIndex: number
}

export interface TabSwitcherSetIndexRequest {
  sessionId: string
  selectedIndex: number
}

export interface TabSwitcherEndRequest {
  sessionId: string
}
