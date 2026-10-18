import { byId } from './vendor/cua-motion/motion/candidates.js'
import { plan, sampleAt } from './vendor/cua-motion/motion/plan.js'
import { ease, wrapAngle } from './vendor/cua-motion/motion/math.js'
import { durations, sampleTimed } from './vendor/cua-motion/motion/generators.js'
import { RADIUS_INTERACTION_DURATION_MS } from '@shared/ui-motion'

export type CursorSample = { x: number; y: number; t: number; heading?: number }
export type CursorPoint = { x: number; y: number }

/** Preserve Cua's distance-aware travel and easing, including arrival settle. */
export function planLiveCursor(from: CursorPoint & { heading?: number }, to: CursorPoint): CursorSample[] {
  if (Math.hypot(to.x - from.x, to.y - from.y) < 0.5) return [{ ...to, t: 0, heading: 0 }]
  const candidate = byId['dc-comet-swoop']
  const scene = { id: 'radius-live', start: from, waypoints: [
    { id: 'input', ...to, w: 0, h: 0, action: 'click' },
  ] }
  // Cursor travel is continuous motion, not an 80 ms UI interaction. Retiming
  // the full move + dwell + press to 80 ms made actual travel about 20 ms.
  const generated = plan(candidate, scene, { seed: 1, params: {}, timing: 'native' })
  // Keep Cua's arrival/heading settle, excluding its demo post-action idle.
  const arrival = generated.events.find((event: { type: string }) => event.type === 'click')?.t
  if (arrival === undefined) return [{ ...to, t: 0, heading: 0 }]
  const headingOffset = wrapAngle((from.heading ?? 0) - (generated.points[0].heading ?? 0))
  const points = generated.points.filter((point: CursorSample) => point.t <= arrival)
    .map((point: CursorSample) => ({ x: point.x, y: point.y,
      t: point.t, heading: (point.heading ?? 0) + headingOffset *
        (1 - ease.inOutCubic(Math.min(1, point.t / RADIUS_INTERACTION_DURATION_MS))) }))
  // Zero-sized targets disable demo jitter. The exact input hotspot is authoritative.
  const last = points.at(-1)
  if (last) { last.x = to.x; last.y = to.y }
  return points
}

export function sampleLiveCursor(points: CursorSample[], elapsedMs: number): CursorSample {
  return sampleAt(points, elapsedMs)
}

/** Pace real held-button input along the requested line, never a cosmetic
 * curve that could leave a slider/drag target. Small existing path segments
 * stay linear so they do not stop and restart at every supplied waypoint.
 * Continuous drag travel is distance based, not the 80 ms UI transition token.
 */
export function planDragInput(from: CursorPoint, to: CursorPoint): CursorSample[] {
  const distance = Math.hypot(to.x - from.x, to.y - from.y)
  if (distance < 1) return [{ ...to, t: 0 }]
  const duration = Math.min(1150, durations.speed(distance, 900, 0))
  const profile = distance < 64 ? ease.linear : ease.minJerk
  return sampleTimed((t: number) => {
    const progress = profile(t)
    return { x: from.x + (to.x - from.x) * progress, y: from.y + (to.y - from.y) * progress }
  }, duration)
}
