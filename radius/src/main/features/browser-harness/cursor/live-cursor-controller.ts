import type { BrowserHarnessCursorNativeMoveRequest } from '@shared/browser-harness/cursor-contracts'
import { RADIUS_INTERACTION_DURATION_MS } from '@shared/ui-motion'
import type { BrowserCursorActivity } from './activity-scope'
import { planLiveCursor, sampleLiveCursor, type CursorSample, type CursorPoint } from './cua-motion'

export type CursorPresentation = {
  ownerId: number
  viewport: { x: number; y: number; width: number; height: number } | null
  /** Composited sent-message bubble fill from the target's owning window. */
  accentColor: string
  textColor: string
  zoom: number
}
type Dependencies = {
  resolve: (targetId: number) => CursorPresentation | null
  show: (targetId: number, payload: BrowserHarnessCursorNativeMoveRequest, onArrived: (motionId: number, visible?: boolean) => void) => boolean
  hide: (promptId: string) => void
  subscribe: (targetId: number, refresh: () => void) => () => void
  now?: () => number
}

const actionLabels: Record<BrowserCursorActivity['action'], string> = {
  move: 'Moving', click: 'Clicking', drag: 'Dragging', scroll: 'Scrolling',
  type: 'Typing', read: 'Reading page', navigate: 'Navigating',
}

export function cursorActivityLabel(title: unknown, action: BrowserCursorActivity['action']): string {
  return typeof title === 'string' && title.trim()
    // eslint-disable-next-line no-control-regex -- Native single-line text, without control characters.
    ? title.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 160)
    : actionLabels[action]
}

export const CURSOR_ARRIVAL_TIMEOUT_MS = 1500

/** Per-turn presentation; native arrival releases input, with a bounded fallback. */
export class LiveCursorController {
  private targetId: number | null = null
  private ownerId: number | null = null
  private point: CursorPoint | null = null
  private points: CursorSample[] = []
  private startedAt = 0
  private motionId = 0
  private label = 'Reading page'
  private action: BrowserCursorActivity['action'] = 'read'
  private pressed = false
  private animateMovement = true
  private arrival: { motionId: number; promise: Promise<void>; settle: () => void } | null = null
  private unsubscribe: (() => void) | null = null
  private visible = false
  private readonly now: () => number

  constructor(private readonly promptId: string, private readonly deps: Dependencies) {
    this.now = deps.now ?? (() => performance.now())
  }

  update(targetId: number, activity: BrowserCursorActivity, title?: string): void {
    if (this.targetId !== targetId) {
      this.hide()
      this.targetId = targetId
    }
    this.action = activity.action
    this.animateMovement = activity.animateMovement !== false
    this.pressed = activity.pressed ?? this.pressed
    this.label = cursorActivityLabel(title, activity.action)
    if (activity.point) this.point = activity.point
    this.present()
  }

  setLabel(label: string): void {
    this.label = cursorActivityLabel(label, this.action)
    if (this.targetId !== null) this.present()
  }

  hide(): void {
    this.suspend()
    this.unsubscribe?.()
    this.unsubscribe = null
    this.targetId = null
    this.ownerId = null
    this.point = null
    this.points = []
    this.pressed = false
    this.visible = false
  }

  private suspend(): void {
    this.arrival?.settle()
    this.deps.hide(this.promptId)
    this.visible = false
    this.points = []
  }

  waitForArrival(): Promise<void> {
    return this.arrival?.promise ?? Promise.resolve()
  }

  private beginArrival(): void {
    this.arrival?.settle()
    const motionId = this.motionId
    let resolve!: () => void
    const promise = new Promise<void>(done => { resolve = done })
    const settle = () => {
      clearTimeout(timer)
      if (this.arrival?.motionId === motionId) this.arrival = null
      resolve()
    }
    const timer = setTimeout(settle, CURSOR_ARRIVAL_TIMEOUT_MS)
    timer.unref?.()
    this.arrival = { motionId, promise, settle }
  }

  private arrived = (motionId: number, visible = true): void => {
    if (this.arrival?.motionId !== motionId) return
    if (!visible) this.suspend()
    else this.arrival.settle()
  }

  private present(): void {
    if (this.targetId === null) return
    const presentation = this.deps.resolve(this.targetId)
    if (!presentation) { this.hide(); return }
    if (presentation.ownerId !== this.ownerId) {
      this.deps.hide(this.promptId)
      this.unsubscribe?.()
      this.ownerId = presentation.ownerId
      this.visible = false
      this.unsubscribe = this.deps.subscribe(this.targetId, () => this.present())
    }
    const viewport = presentation.viewport
    if (!viewport || viewport.width <= 0 || viewport.height <= 0) {
      this.suspend()
      return
    }
    const zoom = presentation.zoom > 0 ? presentation.zoom : 1
    const destination = this.point ? { x: this.point.x * zoom, y: this.point.y * zoom } : { x: 24, y: 24 }
    if (destination.x < 0 || destination.y < 0 || destination.x > viewport.width || destination.y > viewport.height) {
      this.suspend()
      return
    }
    const now = this.now()
    const previous = this.visible && this.points.length ? sampleLiveCursor(this.points, now - this.startedAt) : destination
    // Continuous drags track dispatched input directly. Retarget regular travel
    // from the currently drawn point, not the previous destination.
    const last = this.points.at(-1)
    const sameDestination = last && last.x === destination.x && last.y === destination.y
    const trackInput = this.action === 'drag' || !this.animateMovement
    const animate = this.visible && !trackInput && !sameDestination
    if (!sameDestination || !this.visible || (trackInput && this.arrival !== null)) {
      this.points = animate ? planLiveCursor(previous, destination) : [{ ...destination, t: 0, heading: 0 }]
      this.startedAt = now
      this.motionId++
      if (trackInput) this.arrival?.settle()
      else this.beginArrival()
    }
    // Native playback keeps its own clock for this motionId. Label, theme,
    // click and viewport refreshes must not restart or advance that clock.
    try { this.visible = this.deps.show(this.targetId, {
      promptId: this.promptId, screenX: destination.x, screenY: destination.y,
      action: this.action, viewport, points: this.points,
      motionId: this.motionId,
      accentColor: presentation.accentColor, label: this.label, pressed: this.pressed,
      textColor: presentation.textColor,
      animationDurationMs: this.points.at(-1)?.t ?? RADIUS_INTERACTION_DURATION_MS,
    }, this.arrived) } catch { this.visible = false }
    if (!this.visible) this.arrival?.settle()
  }
}
