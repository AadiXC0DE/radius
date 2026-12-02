import type {
  RadiusAgentHostBrowserHarnessContext,
  RadiusAgentHostBrowserHarnessControlLease,
} from '@shared/agent-runtime/agent-host-contracts'
import type {
  BrowserHarnessPreviewEnd,
  BrowserHarnessPreviewFrame,
  BrowserHarnessPreviewVisibility,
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

/** How often a turn's previewed tabs are checked for coming on or off screen. */
export const PREVIEW_VISIBILITY_POLL_MS = 250

export type PreviewVisibilityWatcherDeps = {
  isVisible: (webContentsId: number) => boolean | null
  /** Positive native presentation updates hide a tile without waiting for a poll. */
  subscribeVisible?: (webContentsId: number, onVisible: () => void) => (() => void) | null
  /** Stable identity of the shell sender; a moved target must rebind. */
  visibilityOwner?: (webContentsId: number) => unknown
  send: (lease: RadiusAgentHostBrowserHarnessControlLease, event: BrowserHarnessPreviewVisibility) => void
  setInterval?: (callback: () => void, ms: number) => unknown
  clearInterval?: (handle: unknown) => void
}

type WatchedTurn = {
  lease: RadiusAgentHostBrowserHarnessControlLease
  conversationId: string
  /** webContentsId → visibility last reported to the renderer. */
  targets: Map<number, boolean>
  subscriptions: Map<number, { owner: unknown; unsubscribe: () => void }>
}

/**
 * Tiles hide while their tab is on screen. Screenshots only report that when
 * the agent acts. Native presentation updates hide a tile as soon as its tab
 * comes on screen; polling handles departures and targets without a shell.
 */
export class PreviewVisibilityWatcher {
  private readonly turns = new Map<string, WatchedTurn>()
  private timer: unknown = null
  private readonly setIntervalFn: (callback: () => void, ms: number) => unknown
  private readonly clearIntervalFn: (handle: unknown) => void

  constructor(private readonly deps: PreviewVisibilityWatcherDeps) {
    this.setIntervalFn = deps.setInterval ?? ((callback, ms) => {
      const handle = setInterval(callback, ms)
      handle.unref?.()
      return handle
    })
    this.clearIntervalFn = deps.clearInterval ?? ((handle) => clearInterval(handle as ReturnType<typeof setInterval>))
  }

  /** A frame was sent: its tab is now watched, starting from what the frame reported. */
  noteFrame(lease: RadiusAgentHostBrowserHarnessControlLease, frame: BrowserHarnessPreviewFrame): void {
    const key = leaseKey(lease)
    let turn = this.turns.get(key)
    if (!turn) {
      turn = { lease, conversationId: frame.conversationId, targets: new Map(), subscriptions: new Map() }
      this.turns.set(key, turn)
    }
    const targetId = frame.targetWebContentsId
    turn.targets.set(targetId, frame.targetVisible)
    this.subscribe(turn, targetId)
    if (this.timer === null) this.timer = this.setIntervalFn(() => this.poll(), PREVIEW_VISIBILITY_POLL_MS)
  }

  end(lease: RadiusAgentHostBrowserHarnessControlLease | undefined): void {
    if (!lease?.requestId || !lease.turnId) return
    const key = leaseKey(lease)
    const turn = this.turns.get(key)
    this.turns.delete(key)
    if (turn) for (const subscription of turn.subscriptions.values()) subscription.unsubscribe()
    this.stopIfIdle()
  }

  reset(): void {
    const turns = [...this.turns.values()]
    this.turns.clear()
    for (const turn of turns) for (const subscription of turn.subscriptions.values()) subscription.unsubscribe()
    this.stopIfIdle()
  }

  poll(): void {
    for (const turn of this.turns.values()) {
      for (const [webContentsId, reported] of turn.targets) {
        let visible: boolean | null
        // A failed read is not evidence that the target was destroyed.
        try { visible = this.deps.isVisible(webContentsId) } catch { continue }
        // null explicitly means destroyed. Retire the cached tile too, so a
        // resumed chat never keeps querying a target no longer authorized here.
        if (visible === null) {
          turn.targets.delete(webContentsId)
          turn.subscriptions.get(webContentsId)?.unsubscribe()
          turn.subscriptions.delete(webContentsId)
          try {
            this.deps.send(turn.lease, {
              conversationId: turn.conversationId,
              requestId: turn.lease.requestId,
              turnId: turn.lease.turnId,
              targetWebContentsId: webContentsId,
              targetVisible: true,
              targetClosed: true,
            })
          } catch { /* The owning chat may already be gone. */ }
          continue
        }
        this.subscribe(turn, webContentsId)
        if (visible === reported) continue
        this.report(turn, webContentsId, visible)
      }
    }
  }

  get watchedTurnCount(): number {
    return this.turns.size
  }

  ownsTargets(request: { conversationId: string; requestId: string; turnId: string; targets: number[] }): boolean {
    return [...this.turns.values()].some(turn => turn.conversationId === request.conversationId
      && turn.lease.requestId === request.requestId && turn.lease.turnId === request.turnId
      && request.targets.every(id => turn.targets.has(id)))
  }

  private subscribe(turn: WatchedTurn, targetId: number): void {
    if (!this.deps.subscribeVisible) return
    const owner = this.deps.visibilityOwner?.(targetId)
    const existing = turn.subscriptions.get(targetId)
    if (existing && existing.owner === owner) return
    existing?.unsubscribe()
    turn.subscriptions.delete(targetId)
    const unsubscribe = this.deps.subscribeVisible(targetId, () => {
      if (this.turns.get(leaseKey(turn.lease)) !== turn || !turn.targets.has(targetId)) return
      if (this.deps.visibilityOwner?.(targetId) !== owner) {
        this.subscribe(turn, targetId)
        return
      }
      this.report(turn, targetId, true)
    })
    // No owner yet is not a subscription. Later frames and polls retry it.
    if (unsubscribe) turn.subscriptions.set(targetId, { owner, unsubscribe })
  }

  private report(turn: WatchedTurn, webContentsId: number, visible: boolean): void {
    if (turn.targets.get(webContentsId) === visible) return
    turn.targets.set(webContentsId, visible)
    try {
      this.deps.send(turn.lease, {
        conversationId: turn.conversationId,
        requestId: turn.lease.requestId,
        turnId: turn.lease.turnId,
        targetWebContentsId: webContentsId,
        targetVisible: visible,
      })
    } catch {
      // The chat renderer may already be gone.
    }
  }

  private stopIfIdle(): void {
    if (this.turns.size > 0 || this.timer === null) return
    this.clearIntervalFn(this.timer)
    this.timer = null
  }
}
