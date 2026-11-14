import { planDragInput, type CursorPoint } from './cua-motion'
import { publishBrowserCursorActivity, shouldAnimateBrowserCursorInput, validateBrowserCursorInput } from './activity-scope'

type Params = Record<string, unknown>
type Dispatch = (params: Params) => Promise<unknown>
const buttonMasks: Record<string, number> = { left: 1, right: 2, middle: 4, back: 8, forward: 16 }

/** Per-target actual input trajectory. The native cursor follows these same
 * samples; it must not animate toward a destination ahead of the dragged item.
 */
export class DragInput {
  private point: CursorPoint | null = null
  private generation = 0
  private buttons = 0
  private modifiers = 0

  constructor(private readonly targetId: number, private readonly timing = {
    now: () => performance.now(),
    sleep: (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
  }) {}

  reset(): void { this.point = null; this.buttons = 0; this.generation++ }

  /** Cleanup only: release every button this transport pressed and still
   * holds, at the last successful input point. For a caller that held a button
   * on purpose (captcha.hold) and lost its control lease before it could
   * release; `release` must be a path the lease does not gate. Supersedes any
   * drag in flight. Returns how many buttons were released.
   */
  async releaseHeld(release: Dispatch): Promise<number> {
    if (!this.point || !this.buttons) return 0
    const generation = ++this.generation
    const point = { ...this.point }
    let released = 0
    for (const [button, mask] of Object.entries(buttonMasks)) {
      if (generation !== this.generation || !(this.buttons & mask)) continue
      this.buttons &= ~mask
      try {
        await release({ type: 'mouseReleased', ...point, button, buttons: this.buttons, modifiers: this.modifiers, clickCount: 1 })
        released += 1
      } catch { /* Best effort: the target may be gone. */ }
    }
    if (generation === this.generation) publishBrowserCursorActivity(this.targetId, {
      action: 'drag', point, pressed: false, animateMovement: false,
    })
    return released
  }

  async send(params: Params, dispatch: Dispatch, release: Dispatch = dispatch): Promise<unknown> {
    const generation = ++this.generation
    const x = Number(params.x), y = Number(params.y)
    const finite = Number.isFinite(x) && Number.isFinite(y)
    const held = params.type === 'mouseMoved' &&
      (Number(params.buttons) > 0 || (Boolean(params.button) && params.button !== 'none'))
    const send = async (next: Params) => {
      if (generation !== this.generation) throw new Error('Browser drag superseded by newer input')
      validateBrowserCursorInput()
      const result = await dispatch(next)
      if (finite && generation === this.generation) {
        this.point = { x: Number(next.x), y: Number(next.y) }
        this.modifiers = Number(next.modifiers) || 0
        const mask = buttonMasks[String(next.button)] ?? 0
        if (next.type === 'mousePressed') this.buttons |= mask
        else if (next.type === 'mouseReleased') this.buttons &= ~mask
        else if (next.type === 'mouseMoved') {
          this.buttons = typeof next.buttons === 'number' ? next.buttons : mask || this.buttons
        }
      }
      return result
    }
    try {
      if (!held || !finite || !this.point || !shouldAnimateBrowserCursorInput(this.targetId)) return await send(params)
      const samples = planDragInput(this.point, { x, y })
      let startedAt = this.timing.now()
      let result: unknown
      for (let i = samples.length > 1 ? 1 : 0; i < samples.length; i++) {
        // Retain every small spatial step. If the browser falls behind (for
        // example while recording), stretch the clock instead of skipping ahead
        // or bursting through overdue input. Fast dispatch still uses deadlines.
        if (!shouldAnimateBrowserCursorInput(this.targetId)) return await send(params)
        const sample = samples[i]
        const remaining = startedAt + sample.t - this.timing.now()
        if (remaining > 0) await this.timing.sleep(remaining)
        else startedAt -= remaining
        result = await send({ ...params, x: sample.x, y: sample.y })
      }
      return result
    } catch (error) {
      // A revoked lease forbids further movement, but must not strand a button
      // already pressed by this transport. Release only at the last successful
      // input point, never at the unexecuted destination or after newer input.
      if (generation === this.generation && this.point && this.buttons) {
        const point = { ...this.point }
        for (const [button, mask] of Object.entries(buttonMasks)) {
          if (generation !== this.generation || !(this.buttons & mask)) continue
          this.buttons &= ~mask
          try { await release({ type: 'mouseReleased', ...point, button, buttons: this.buttons,
            modifiers: this.modifiers, clickCount: 1 }) } catch { /* Preserve the original input failure. */ }
        }
        if (generation === this.generation) publishBrowserCursorActivity(this.targetId, {
          action: 'drag', point, pressed: false, animateMovement: false,
        })
      }
      throw error
    }
  }
}
