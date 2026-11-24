import type {
  RadiusAgentHostBrowserHarnessContext,
  RadiusAgentHostBrowserHarnessControlLease,
} from '@shared/agent-runtime/agent-host-contracts'
import type {
  BrowserHarnessPreviewEnd,
  BrowserHarnessPreviewFrame,
} from '@shared/browser-harness/preview-contracts'

/** Let the page paint the result of the action before copying its surface. */
export const PREVIEW_SETTLE_MS = 60
/** At most ~4 frames a second per turn, however fast `browser_run` issues input. */
export const PREVIEW_MIN_INTERVAL_MS = 250
/** One more frame after the agent goes quiet, so loads that finish late still show. */
export const PREVIEW_FOLLOW_UP_MS = 900

export type PreviewCapture = Omit<BrowserHarnessPreviewFrame, 'conversationId' | 'requestId' | 'turnId' | 'sequence'>

export type AgentBrowserPreviewDeps = {
  /** Whether a chat renderer currently owns this turn. */
  hasTurn: (lease: RadiusAgentHostBrowserHarnessControlLease) => boolean
  capture: (context: RadiusAgentHostBrowserHarnessContext) => Promise<PreviewCapture | null>
  sendFrame: (lease: RadiusAgentHostBrowserHarnessControlLease, frame: BrowserHarnessPreviewFrame) => void
  sendEnd: (lease: RadiusAgentHostBrowserHarnessControlLease, event: BrowserHarnessPreviewEnd) => void
  now?: () => number
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

type PreviewState = {
  context: RadiusAgentHostBrowserHarnessContext
  conversationId: string
  lease: RadiusAgentHostBrowserHarnessControlLease
  timer: unknown
  followUpTimer: unknown
  inFlight: boolean
  dirty: boolean
  lastStartedAt: number
  sequence: number
}

function leaseKey(lease: Pick<RadiusAgentHostBrowserHarnessControlLease, 'requestId' | 'turnId'>): string {
  return `${lease.requestId}:${lease.turnId}`
}

/**
 * Coalesces browser tool activity into a throttled trailing capture per chat
 * turn: a burst of input yields one frame per interval plus one after the
 * burst, never a frame per call. Never throws into the caller.
 */
export class AgentBrowserPreviewScheduler {
  private readonly states = new Map<string, PreviewState>()
  private readonly now: () => number
  private readonly setTimer: (callback: () => void, ms: number) => unknown
  private readonly clearTimer: (handle: unknown) => void

  constructor(private readonly deps: AgentBrowserPreviewDeps) {
    this.now = deps.now ?? Date.now
    this.setTimer = deps.setTimer ?? ((callback, ms) => {
      const handle = setTimeout(callback, ms)
      handle.unref?.()
      return handle
    })
    this.clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  }

  schedule(context: RadiusAgentHostBrowserHarnessContext | undefined): void {
    const lease = context?.controlLease
    const conversationId = context?.identity?.conversationId
    if (!context || !lease?.requestId || !lease.turnId || !conversationId) return
    if (!this.deps.hasTurn(lease)) return
    const key = leaseKey(lease)
    let state = this.states.get(key)
    if (!state) {
      state = {
        context, conversationId, lease,
        timer: null, followUpTimer: null,
        inFlight: false, dirty: false, lastStartedAt: Number.NEGATIVE_INFINITY, sequence: 0,
      }
      this.states.set(key, state)
    }
    state.context = context
    state.dirty = true
    if (state.followUpTimer) this.clearTimer(state.followUpTimer)
    const owner = state
    state.followUpTimer = this.setTimer(() => {
      if (this.states.get(key) !== owner) return
      owner.followUpTimer = null
      owner.dirty = true
      this.queue(key, owner)
    }, PREVIEW_FOLLOW_UP_MS)
    this.queue(key, state)
  }

  end(lease: RadiusAgentHostBrowserHarnessControlLease | undefined): void {
    if (!lease?.requestId || !lease.turnId) return
    const key = leaseKey(lease)
    const state = this.states.get(key)
    if (!state) return
    this.clearTimers(state)
    this.states.delete(key)
    try {
      this.deps.sendEnd(lease, { conversationId: state.conversationId, requestId: lease.requestId, turnId: lease.turnId })
    } catch {
      // The chat renderer may already be gone.
    }
  }

  reset(): void {
    for (const state of this.states.values()) this.clearTimers(state)
    this.states.clear()
  }

  get activeTurnCount(): number {
    return this.states.size
  }

  private queue(key: string, state: PreviewState): void {
    if (state.inFlight || state.timer) return
    const delay = Math.max(PREVIEW_SETTLE_MS, PREVIEW_MIN_INTERVAL_MS - (this.now() - state.lastStartedAt))
    state.timer = this.setTimer(() => {
      state.timer = null
      void this.run(key, state)
    }, delay)
  }

  private async run(key: string, state: PreviewState): Promise<void> {
    if (this.states.get(key) !== state || !state.dirty) return
    state.dirty = false
    state.inFlight = true
    state.lastStartedAt = this.now()
    try {
      const captured = await this.deps.capture(state.context)
      if (captured && this.states.get(key) === state && this.deps.hasTurn(state.lease)) {
        state.sequence += 1
        this.deps.sendFrame(state.lease, {
          ...captured,
          conversationId: state.conversationId,
          requestId: state.lease.requestId,
          turnId: state.lease.turnId,
          sequence: state.sequence,
        })
      }
    } catch {
      // A preview is best-effort; the agent's browser work never depends on it.
    } finally {
      state.inFlight = false
      if (state.dirty && this.states.get(key) === state) this.queue(key, state)
    }
  }

  private clearTimers(state: PreviewState): void {
    if (state.timer) this.clearTimer(state.timer)
    if (state.followUpTimer) this.clearTimer(state.followUpTimer)
    state.timer = null
    state.followUpTimer = null
  }
}
