import type {
  SplitContentViewClickThroughButton,
  SplitContentViewClickThroughModifier,
  SplitContentViewClickThroughRequest,
} from '@shared/tabs/split-contentview-input'

export const SPLIT_CONTENTVIEW_CLICK_REPLAY_MAX_MOVEMENT = 4
export const SPLIT_CONTENTVIEW_DRAG_REPLAY_STEPS = 8

export type PendingSplitContentViewPointerReplay = {
  altKey: boolean
  button: number
  cellId: string
  clientX: number
  clientY: number
  contentViewLeft: number
  contentViewTop: number
  ctrlKey: boolean
  metaKey: boolean
  pointerId: number
  shiftKey: boolean
}

export type SplitContentViewPointerRelease = {
  button: number
  cellId: string
  clientX: number
  clientY: number
  pointerId: number
}

export type SplitContentViewPointerReplayDecision = {
  kind: 'click' | 'drag' | null
  movementX: number
  movementY: number
  request: SplitContentViewClickThroughRequest | null
  shouldReplay: boolean
}

export function splitClickThroughButton(button: number): SplitContentViewClickThroughButton {
  if (button === 1) return 'middle'
  if (button === 2) return 'right'
  return 'left'
}

export function splitClickThroughModifiers(
  request: Pick<
    PendingSplitContentViewPointerReplay,
    'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'
  >,
): SplitContentViewClickThroughModifier[] {
  const modifiers: SplitContentViewClickThroughModifier[] = []
  if (request.shiftKey) modifiers.push('shift')
  if (request.ctrlKey) modifiers.push('control')
  if (request.altKey) modifiers.push('alt')
  if (request.metaKey) modifiers.push('meta')
  return modifiers
}

export function guestPointForClient(
  request: Pick<PendingSplitContentViewPointerReplay, 'contentViewLeft' | 'contentViewTop'>,
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  return {
    x: Math.round(clientX - request.contentViewLeft),
    y: Math.round(clientY - request.contentViewTop),
  }
}

export function resolveSplitContentViewPointerReplay(
  pending: PendingSplitContentViewPointerReplay,
  release: SplitContentViewPointerRelease,
  targetWebContentsId: number | null | undefined,
  runId?: string,
): SplitContentViewPointerReplayDecision {
  const movementX = Math.abs(release.clientX - pending.clientX)
  const movementY = Math.abs(release.clientY - pending.clientY)
  const matchesPointer =
    release.button === pending.button &&
    release.pointerId === pending.pointerId &&
    release.cellId === pending.cellId
  if (!matchesPointer || typeof targetWebContentsId !== 'number') {
    return {
      kind: null,
      movementX,
      movementY,
      request: null,
      shouldReplay: false,
    }
  }

  const startGuest = guestPointForClient(pending, pending.clientX, pending.clientY)
  const endGuest = guestPointForClient(pending, release.clientX, release.clientY)
  const baseRequest: SplitContentViewClickThroughRequest = {
    button: splitClickThroughButton(pending.button),
    clickCount: 1,
    guestX: startGuest.x,
    guestY: startGuest.y,
    hostX: Math.round(pending.clientX),
    hostY: Math.round(pending.clientY),
    modifiers: splitClickThroughModifiers(pending),
    runId,
    targetWebContentsId,
  }

  const isClick =
    movementX <= SPLIT_CONTENTVIEW_CLICK_REPLAY_MAX_MOVEMENT &&
    movementY <= SPLIT_CONTENTVIEW_CLICK_REPLAY_MAX_MOVEMENT
  if (isClick) {
    return {
      kind: 'click',
      movementX,
      movementY,
      request: baseRequest,
      shouldReplay: true,
    }
  }

  if (pending.button !== 0) {
    return {
      kind: null,
      movementX,
      movementY,
      request: null,
      shouldReplay: false,
    }
  }

  return {
    kind: 'drag',
    movementX,
    movementY,
    request: {
      ...baseRequest,
      dragEndGuestX: endGuest.x,
      dragEndGuestY: endGuest.y,
      dragEndHostX: Math.round(release.clientX),
      dragEndHostY: Math.round(release.clientY),
      dragSteps: SPLIT_CONTENTVIEW_DRAG_REPLAY_STEPS,
    },
    shouldReplay: true,
  }
}
