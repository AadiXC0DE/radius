import { planDragInput, type CursorPoint } from './cua-motion'
import { shouldAnimateBrowserCursorInput, validateBrowserCursorInput } from './activity-scope'

type Params = Record<string, unknown>
type Dispatch = (params: Params) => Promise<unknown>

/** Per-target actual input trajectory. The native cursor follows these same
 * samples; it must not animate toward a destination ahead of the dragged item.
 */
export class DragInput {
  private point: CursorPoint | null = null
  private generation = 0

  constructor(private readonly targetId: number, private readonly timing = {
    now: () => performance.now(),
    sleep: (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
  }) {}

  reset(): void { this.point = null; this.generation++ }

  async send(params: Params, dispatch: Dispatch): Promise<unknown> {
    const generation = ++this.generation
    const x = Number(params.x), y = Number(params.y)
    const finite = Number.isFinite(x) && Number.isFinite(y)
    const held = params.type === 'mouseMoved' &&
      (Number(params.buttons) > 0 || (Boolean(params.button) && params.button !== 'none'))
    const send = async (next: Params) => {
      if (generation !== this.generation) throw new Error('Browser drag superseded by newer input')
      validateBrowserCursorInput()
      const result = await dispatch(next)
      if (finite && generation === this.generation) this.point = { x: Number(next.x), y: Number(next.y) }
      return result
    }
    if (!held || !finite || !this.point || !shouldAnimateBrowserCursorInput(this.targetId)) return send(params)
    const samples = planDragInput(this.point, { x, y })
    let startedAt = this.timing.now()
    let result: unknown
    for (let i = samples.length > 1 ? 1 : 0; i < samples.length; i++) {
      // Retain every small spatial step. If the browser falls behind (for
      // example while recording), stretch the clock instead of skipping ahead
      // or bursting through overdue input. Fast dispatch still uses deadlines.
      if (!shouldAnimateBrowserCursorInput(this.targetId)) return send(params)
      const sample = samples[i]
      const remaining = startedAt + sample.t - this.timing.now()
      if (remaining > 0) await this.timing.sleep(remaining)
      else startedAt -= remaining
      result = await send({ ...params, x: sample.x, y: sample.y })
    }
    return result
  }
}
