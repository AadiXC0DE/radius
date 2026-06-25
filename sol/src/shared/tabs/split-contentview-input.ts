export const SPLIT_CONTENTVIEW_CLICK_THROUGH_CHANNEL =
  'browser-shell:split-contentview-click-through'

export type SplitContentViewClickThroughButton = 'left' | 'middle' | 'right'

export type SplitContentViewClickThroughModifier =
  | 'shift'
  | 'control'
  | 'alt'
  | 'meta'

export type SplitContentViewClickThroughRequest = {
  button?: SplitContentViewClickThroughButton
  clickCount?: number
  dragEndGuestX?: number
  dragEndGuestY?: number
  dragEndHostX?: number
  dragEndHostY?: number
  dragSteps?: number
  guestX: number
  guestY: number
  hostX: number
  hostY: number
  modifiers?: SplitContentViewClickThroughModifier[]
  runId?: string
  targetWebContentsId: number
}

export type SplitContentViewClickThroughResponse =
  | {
      ok: true
    }
  | {
      ok: false
      error: string
    }
