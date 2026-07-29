import type { OmnibarOverlayUpdateRequest } from '@shared/omnibar-overlay/contracts'

const DEFAULT_PRESENTATION_FRAME_MS = 10

type PendingPresentation = {
  request: OmnibarOverlayUpdateRequest
  resolve: (updated: boolean) => void
}

type PromptPresentationState = {
  sessionId: string | null
  lastAppliedResultSeq: number | null
  pending: PendingPresentation[]
  timer: ReturnType<typeof setTimeout> | null
}

export type OmnibarPresentationController = {
  submit: (request: OmnibarOverlayUpdateRequest) => Promise<boolean>
  cancel: (promptId: string) => void
}

function validResultSeq(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value
    : null
}

/**
 * Owns native omnibar presentation cadence in the browser process.
 *
 * Chromium may publish several valid result snapshots for one input. Renderer
 * work (notably favicon mapping) can make those snapshots arrive over IPC in a
 * burst. Applying each snapshot directly makes AppKit paint intermediate lists
 * that Chrome's same-sequence native UI normally coalesces before a frame.
 *
 * This controller keeps Chromium's ordering authoritative while presenting at
 * most the newest non-final snapshot per native-display frame. Final snapshots
 * flush immediately, stale sequences are acknowledged without repainting, and
 * callers whose snapshots were coalesced resolve with the result of the newest
 * applied snapshot.
 */
export function createOmnibarPresentationController(
  apply: (request: OmnibarOverlayUpdateRequest) => boolean,
  frameMs = DEFAULT_PRESENTATION_FRAME_MS,
): OmnibarPresentationController {
  const states = new Map<string, PromptPresentationState>()

  const stateFor = (promptId: string): PromptPresentationState => {
    let state = states.get(promptId)
    if (!state) {
      state = {
        sessionId: null,
        lastAppliedResultSeq: null,
        pending: [],
        timer: null,
      }
      states.set(promptId, state)
    }
    return state
  }

  const resolvePending = (
    state: PromptPresentationState,
    updated: boolean,
  ): void => {
    const pending = state.pending.splice(0)
    for (const entry of pending) entry.resolve(updated)
  }

  const applyNewestPending = (state: PromptPresentationState): boolean => {
    if (state.timer) {
      clearTimeout(state.timer)
      state.timer = null
    }
    const newest = state.pending.at(-1)
    if (!newest) return true
    const resultSeq = validResultSeq(newest.request.resultSeq)
    const updated = apply(newest.request)
    if (updated && resultSeq !== null) {
      state.lastAppliedResultSeq = resultSeq
    }
    resolvePending(state, updated)
    return updated
  }

  return {
    submit: (request) => {
      const promptId = String(request.promptId ?? '')
      const state = stateFor(promptId)
      const resultSeq = validResultSeq(request.resultSeq)
      const sessionId = typeof request.sessionId === 'string' && request.sessionId.length > 0
        ? request.sessionId
        : null
      if (resultSeq !== null && sessionId !== null && state.sessionId !== sessionId) {
        if (state.timer) clearTimeout(state.timer)
        resolvePending(state, false)
        state.timer = null
        state.lastAppliedResultSeq = null
        state.sessionId = sessionId
      }
      const pendingSeq = validResultSeq(state.pending.at(-1)?.request.resultSeq)
      const newestKnownSeq = pendingSeq ?? state.lastAppliedResultSeq

      if (
        resultSeq !== null &&
        newestKnownSeq !== null &&
        resultSeq <= newestKnownSeq
      ) {
        return Promise.resolve(true)
      }

      return new Promise<boolean>((resolve) => {
        if (resultSeq === null) {
          if (state.pending.length > 0) applyNewestPending(state)
          resolve(apply(request))
          return
        }

        state.pending.push({ request, resolve })
        if (request.done === true) {
          applyNewestPending(state)
          return
        }
        if (state.timer) return
        state.timer = setTimeout(() => {
          state.timer = null
          applyNewestPending(state)
        }, Math.max(0, frameMs))
      })
    },
    cancel: (promptId) => {
      const state = states.get(promptId)
      if (!state) return
      if (state.timer) clearTimeout(state.timer)
      resolvePending(state, false)
      states.delete(promptId)
    },
  }
}
