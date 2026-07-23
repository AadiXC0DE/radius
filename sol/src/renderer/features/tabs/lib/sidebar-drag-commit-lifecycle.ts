export type SidebarDragCommitLifecycle =
  | { phase: 'idle' }
  | { phase: 'committing'; operationId: string; tabId: number }
  | { phase: 'settled'; operationId: string; tabId: number; acceptedRevision: number }
  | { phase: 'failed'; operationId: string; tabId: number }

export type SidebarDragCommitLifecycleEvent =
  | { type: 'begin'; operationId: string; tabId: number }
  | { type: 'accept'; operationId: string; acceptedRevision: number }
  | { type: 'reject'; operationId: string }
  | { type: 'reset'; operationId?: string }

export const initialSidebarDragCommitLifecycle: SidebarDragCommitLifecycle = { phase: 'idle' }

export function reduceSidebarDragCommitLifecycle(
  state: SidebarDragCommitLifecycle,
  event: SidebarDragCommitLifecycleEvent,
): SidebarDragCommitLifecycle {
  if (event.type === 'begin') {
    return {
      phase: 'committing',
      operationId: event.operationId,
      tabId: event.tabId,
    }
  }
  if (event.type === 'reset') {
    if (event.operationId && state.phase !== 'idle' && state.operationId !== event.operationId) {
      return state
    }
    return initialSidebarDragCommitLifecycle
  }
  if (state.phase !== 'committing' || state.operationId !== event.operationId) {
    return state
  }
  if (event.type === 'accept') {
    return {
      phase: 'settled',
      operationId: state.operationId,
      tabId: state.tabId,
      acceptedRevision: event.acceptedRevision,
    }
  }
  return {
    phase: 'failed',
    operationId: state.operationId,
    tabId: state.tabId,
  }
}
