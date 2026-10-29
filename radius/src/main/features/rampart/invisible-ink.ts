// Canvas port of Pablo Giraud-Carrier's textfx Invisible Ink.
// Source: https://github.com/pablogdcr/textfx/blob/3856689d5ed3cdebcabdd75159c84d430ba6f38b/src/effects/invisibleInk.tsx
// Particle placement, drift, sprite sizing and reveal displacement are based on
// that implementation. Radius supplies DOM geometry, soft cloud envelopes and
// directional hover reveal.
// Self-contained because the factory is serialized into an isolated world.
export function createInvisibleInk(canvas: HTMLCanvasElement, interactionDuration: number, revealDuration: number, holdDuration: number, concealDuration: number) {
  // Keep the notice in the shipped/serialized renderer, including minified builds.
  canvas.dataset.license = 'The MIT License (MIT)\nCopyright (c) 2026 Pablo Giraud-Carrier\n\n' +
    'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\n' +
    'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\n' +
    'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.'
  canvas.dataset.source = 'pablogdcr/textfx@3856689d5ed3cdebcabdd75159c84d430ba6f38b'
  type Rect = { x: number; y: number; width: number; height: number }
  type Area = { key: object; rects: Rect[]; envelopes: Rect[]; releaseClip: string; revealed?: boolean }
  type Particle = { char: number; fx: number; fy: number; scatX: number; scatY: number; driftPhase: number; driftFreq: number; driftR: number; blowAngle: number; size: number; alpha: number }
  type Cloud = Area & { particles: Particle[]; bounds: Rect[]; clipping: Path2D; started: number }
  type Point = { x: number; y: number }
  type Cycle = { started: number; delays: number[]; direction?: Point; initialText: number[]; initialParticles: number[]; settled: boolean; progress: (levels: number[]) => boolean; finish: () => void; conceal: () => void }
  const context = canvas.getContext('2d')
  if (!context) throw Error('Particle rendering unavailable')
  const ctx = context
  const SPRITE = 10, MAX_PARTICLES = 1400, MAX_DOCUMENT_PARTICLES = 5600
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const dark = matchMedia('(prefers-color-scheme: dark)')
  const clouds = new Map<object, Cloud>(), cycles = new Map<object, Cycle>()
  let invalid = true, stopped = false, color = '', sprite: HTMLCanvasElement | undefined
  let width = 0, height = 0, ratio = 0

  function update(areas: Area[]) {
    const count = areas.reduce((sum, area) => sum + area.rects.length, 0)
    // The original caps one text overlay at 1,400. Share a bounded budget across
    // the whole viewport so a page of many independent details stays responsive.
    const perChar = Math.max(1, Math.min(26, Math.floor(MAX_DOCUMENT_PARTICLES / Math.max(1, count))))
    const live = new Set<object>()
    let budget = MAX_DOCUMENT_PARTICLES
    for (const area of areas) {
      live.add(area.key)
      const previous = clouds.get(area.key)
      // Revealing a neighbor must not reseed or densify an unchanged cloud.
      const amount = Math.min(MAX_PARTICLES, previous?.rects.length === area.rects.length ? previous.particles.length : area.rects.length * perChar, budget)
      budget -= amount
      let particles = previous?.particles
      if (!particles || particles.length !== amount || previous?.rects.length !== area.rects.length) {
        particles = Array.from({ length: amount }, (_, i) => ({
          // Distribute budget over the whole area, including its last glyph.
          char: Math.floor(i * area.rects.length / Math.max(1, amount)),
          fx: (Math.random() + Math.random()) * .7 - .2,
          fy: (Math.random() + Math.random() + Math.random() - 1.5) * .7 + .5,
          scatX: (Math.random() - .5) * 110, scatY: (Math.random() - .5) * 110,
          driftPhase: Math.random() * Math.PI * 2, driftFreq: .6 + Math.random() * 1.6,
          driftR: 2 + Math.random() * 4, blowAngle: Math.random() * Math.PI * 2,
          size: .35 + Math.random() * .6, alpha: .35 + Math.random() * .65,
        }))
      }
      // Merge adjacent inline fragments into one cloud per line. Feathering
      // each glyph or <b>/<span> separately would leave visible internal seams.
      const envelopes: Rect[] = []
      for (const r of [...area.envelopes].sort((a, b) => a.y - b.y || a.x - b.x)) {
        const line = envelopes.find(b => Math.abs(b.y + b.height / 2 - r.y - r.height / 2) < Math.max(b.height, r.height) * .3 &&
          r.x <= b.x + b.width + 2 && r.x + r.width >= b.x - 2)
        if (!line) envelopes.push({ ...r })
        else {
          const right = Math.max(line.x + line.width, r.x + r.width), bottom = Math.max(line.y + line.height, r.y + r.height)
          line.x = Math.min(line.x, r.x); line.y = Math.min(line.y, r.y)
          line.width = right - line.x; line.height = bottom - line.y
        }
      }
      const bounds = area.rects.map(r => envelopes.find(b => r.x + r.width / 2 >= b.x && r.x + r.width / 2 <= b.x + b.width &&
        r.y + r.height / 2 >= b.y && r.y + r.height / 2 <= b.y + b.height) ?? r)
      clouds.set(area.key, { ...area, particles, bounds, clipping: new Path2D(area.releaseClip), started: previous?.started ?? performance.now() })
    }
    for (const key of clouds.keys()) if (!live.has(key)) {
      const cycle = cycles.get(key)
      clouds.delete(key); cycles.delete(key)
      // A detail leaving the viewport must not lose its deadline and remain
      // revealed forever when the user scrolls back to it.
      cycle?.conceal(); cycle?.finish()
    }
    canvas.dataset.particles = String(MAX_DOCUMENT_PARTICLES - budget)
    invalid = true
  }

  const smooth = (value: number) => { const p = Math.max(0, Math.min(1, value)); return p * p * (3 - 2 * p) }
  function visibility(cycle: Cycle, now: number, text = false) {
    const elapsed = Math.max(0, now - cycle.started)
    if (elapsed >= holdDuration) {
      const p = Math.min(1, (elapsed - holdDuration) / concealDuration)
      return cycle.delays.map(() => reduced.matches ? 0 : 1 - p * p)
    }
    if (cycle.settled || reduced.matches) return cycle.delays.map(() => 1)
    const initial = text ? cycle.initialText : cycle.initialParticles
    return cycle.delays.map((delay, index) => {
      // A smooth feather reaches full text opacity without the previous hard
      // clamp midway through the easing curve. Particles linger behind it.
      const level = smooth((elapsed - delay) / (revealDuration * (text ? .38 : .65)))
      return (initial[index] ?? 0) + (1 - (initial[index] ?? 0)) * level
    })
  }
  function reveal(key: object, point: Point | undefined, direction: Point | undefined, progress: Cycle['progress'], finish: () => void, conceal: () => void) {
    const cloud = clouds.get(key)
    if (cloud?.rects.length) {
      const now = performance.now(), previous = cycles.get(key)
      const initialText = previous ? visibility(previous, now, true) : cloud.rects.map(() => 0)
      const initialParticles = previous ? visibility(previous, now) : cloud.rects.map(() => 0)
      previous?.finish()
      const xs = cloud.rects.map(r => r.x + r.width / 2), ys = cloud.rects.map(r => r.y + r.height / 2)
      const origin = point ?? { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }
      // A moving pointer sweeps a front from its incoming edge. Keyboard or
      // stationary activation keeps the centered radial fallback.
      const projections = cloud.rects.map(r => direction ?
        (r.x + r.width / 2 - origin.x) * direction.x + (r.y + r.height / 2 - origin.y) * direction.y :
        Math.hypot(r.x + r.width / 2 - origin.x, r.y + r.height / 2 - origin.y))
      const first = direction ? Math.min(...projections) : 0
      const distances = projections.map(value => value - first)
      const farthest = Math.max(1, ...distances)
      const delays = distances.map(distance => distance / farthest * revealDuration * .35)
      const cycle = { started: now, delays, direction, initialText, initialParticles, settled: reduced.matches, progress, finish, conceal }
      cycles.set(key, cycle)
      progress(visibility(cycle, now, true))
    } else finish()
    invalid = true
  }

  function cancelReveals() {
    // Geometry changes end only the departing tail. The original deadline still
    // applies, and re-cover uses the cloud's current viewport geometry.
    for (const cycle of cycles.values()) {
      cycle.settled = true
      cycle.progress(visibility(cycle, performance.now(), true))
    }
    invalid = true
  }

  function paint(now: number) {
    if (stopped || document.hidden) return
    const still = reduced.matches
    const nextColor = dark.matches ? '#f5f5f5' : '#222222'
    const dpr = Math.min(2, devicePixelRatio || 1)
    if (width !== innerWidth || height !== innerHeight || ratio !== dpr) {
      if (ratio !== dpr) sprite = undefined
      width = innerWidth; height = innerHeight; ratio = dpr
      canvas.width = Math.ceil(width * ratio); canvas.height = Math.ceil(height * ratio)
      invalid = true
    }
    if (!sprite || color !== nextColor) {
      color = nextColor
      sprite = document.createElement('canvas')
      // Keep textfx's reusable sprite, with the smaller, sharper neutral grains
      // observed in the supplied Messages reference instead of a blurred haze.
      sprite.width = SPRITE * ratio; sprite.height = SPRITE * ratio
      const brush = sprite.getContext('2d')
      if (!brush) throw Error('Particle sprite unavailable')
      brush.scale(ratio, ratio); brush.filter = 'blur(.3px)'; brush.fillStyle = color
      brush.beginPath(); brush.arc(SPRITE / 2, SPRITE / 2, 1.5, 0, Math.PI * 2); brush.fill()
      invalid = true
    }
    if (canvas.dataset.motion !== (still ? 'still' : 'animated')) {
      canvas.dataset.motion = still ? 'still' : 'animated'; invalid = true
    }
    if (still && !invalid && !cycles.size) return
    invalid = false
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0); ctx.clearRect(0, 0, width, height)
    const time = still ? 0 : now / 1000
    const currentSprite = sprite
    if (!currentSprite) return
    function draw(cloud: Cloud, levels?: number[], direction?: Point, returning = false) {
      // Materialization keeps the normal interaction timing. The reveal uses a
      // separate content-motion token, shared with the glyph opacity wave.
      const progress = still ? 1 : Math.min(1, Math.max(0, (now - cloud.started) / interactionDuration))
      const mat = 1 - (1 - progress) ** 3
      // Only real viewport/ancestor limits clip the decoration. Text geometry
      // supplies a soft density envelope, never a rectangular particle cutout.
      ctx.save(); ctx.clip(cloud.clipping)
      for (const pt of cloud.particles) {
        const level = levels?.[pt.char] ?? 0
        const rect = cloud.rects[pt.char]
        if (!rect) continue
        const driftX = Math.sin(time * pt.driftFreq + pt.driftPhase) * pt.driftR +
          Math.sin(time * pt.driftFreq * 1.7 + pt.driftPhase * 2.3) * pt.driftR * .6
        const driftY = Math.cos(time * pt.driftFreq * 1.3 + pt.driftPhase) * pt.driftR +
          Math.cos(time * pt.driftFreq * .7 + pt.driftPhase * 1.7) * pt.driftR * .6
        const blow = returning ? 0 : level * (26 + pt.driftR * 6)
        // Keep a little individual drift, but carry the cloud with the pointer
        // instead of spraying it equally in every direction.
        const flowX = direction ? direction.x * .85 + Math.cos(pt.blowAngle) * .3 : Math.cos(pt.blowAngle)
        const flowY = direction ? direction.y * .85 + Math.sin(pt.blowAngle) * .3 : Math.sin(pt.blowAngle)
        const restingX = rect.x + pt.fx * rect.width + driftX, restingY = rect.y + pt.fy * rect.height + driftY
        const b = cloud.bounds[pt.char], radius = Math.min(b.width, b.height) / 2
        const dx = Math.abs(restingX - b.x - b.width / 2) - (b.width / 2 - radius)
        const dy = Math.abs(restingY - b.y - b.height / 2) - (b.height / 2 - radius)
        const distance = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - radius
        const feather = Math.max(6, Math.min(14, b.height * .4))
        const density = 1 - smooth((distance + feather * .5) / (feather * 1.5))
        const px = restingX + pt.scatX * (1 - mat) + flowX * blow
        const py = restingY + pt.scatY * (1 - mat) + flowY * blow
        const size = SPRITE * pt.size * mat * (returning ? 1 : 1 - level)
        if (size <= 0) continue
        ctx.globalAlpha = pt.alpha * (1 - level) * density
        ctx.drawImage(currentSprite, px - size / 2, py - size / 2, size, size)
      }
      ctx.restore()
    }
    let revealing = 0, returning = 0
    for (const [key, cloud] of clouds) {
      const cycle = cycles.get(key)
      if (!cycle) { if (!cloud.revealed) draw(cloud); continue }
      if (still) cycle.settled = true
      const elapsed = Math.max(0, now - cycle.started)
      const isReturning = elapsed >= holdDuration
      if (elapsed >= holdDuration + (still ? 0 : concealDuration) || !cycle.progress(visibility(cycle, now, true))) {
        cycles.delete(key)
        // Restore the opaque highlight before releasing the temporary fade.
        cycle.conceal(); cycle.finish(); draw(cloud)
      } else if (isReturning) {
        returning++; draw(cloud, visibility(cycle, now), undefined, true)
      } else if (!still && !cycle.settled && elapsed < revealDuration) {
        revealing++; draw(cloud, visibility(cycle, now), cycle.direction)
      }
    }
    canvas.dataset.revealing = String(revealing)
    canvas.dataset.returning = String(returning)
    canvas.dataset.cycles = String(cycles.size)
  }
  function dispose() {
    stopped = true
    for (const cycle of cycles.values()) cycle.finish()
    cycles.clear(); clouds.clear(); ctx.clearRect(0, 0, canvas.width, canvas.height)
  }
  return { update, reveal, paint, cancelReveals, dispose }
}
