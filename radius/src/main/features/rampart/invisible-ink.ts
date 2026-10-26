// Canvas port of Pablo Giraud-Carrier's textfx Invisible Ink.
// Source: https://github.com/pablogdcr/textfx/blob/3856689d5ed3cdebcabdd75159c84d430ba6f38b/src/effects/invisibleInk.tsx
// Particle placement, drift, sprite sizing and reveal displacement follow that
// implementation. Radius supplies DOM geometry and directional hover reveal.
// Self-contained because the factory is serialized into an isolated world.
export function createInvisibleInk(canvas: HTMLCanvasElement, interactionDuration: number, revealDuration: number) {
  // Keep the notice in the shipped/serialized renderer, including minified builds.
  canvas.dataset.license = 'The MIT License (MIT)\nCopyright (c) 2026 Pablo Giraud-Carrier\n\n' +
    'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\n' +
    'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\n' +
    'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.'
  canvas.dataset.source = 'pablogdcr/textfx@3856689d5ed3cdebcabdd75159c84d430ba6f38b'
  type Rect = { x: number; y: number; width: number; height: number }
  type Area = { key: object; rects: Rect[]; clip: string; releaseClip: string }
  type Particle = { char: number; fx: number; fy: number; scatX: number; scatY: number; driftPhase: number; driftFreq: number; driftR: number; blowAngle: number; size: number; alpha: number }
  type Cloud = Area & { particles: Particle[]; clipping: Path2D; started: number }
  type Point = { x: number; y: number }
  type Departure = { cloud: Cloud; started: number; delays: number[]; direction?: Point; progress: (levels: number[]) => boolean; finish: () => void }
  const context = canvas.getContext('2d')
  if (!context) throw Error('Particle rendering unavailable')
  const ctx = context
  const SPRITE = 10, MAX_PARTICLES = 1400, MAX_DOCUMENT_PARTICLES = 5600
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const dark = matchMedia('(prefers-color-scheme: dark)')
  const clouds = new Map<object, Cloud>(), departures: Departure[] = []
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
          fx: (Math.random() + Math.random()) / 2, fy: (Math.random() + Math.random()) / 2,
          scatX: (Math.random() - .5) * 110, scatY: (Math.random() - .5) * 110,
          driftPhase: Math.random() * Math.PI * 2, driftFreq: .6 + Math.random() * 1.6,
          driftR: 2 + Math.random() * 4, blowAngle: Math.random() * Math.PI * 2,
          size: .35 + Math.random() * .6, alpha: .35 + Math.random() * .65,
        }))
      }
      clouds.set(area.key, { ...area, particles, clipping: new Path2D(area.clip), started: previous?.started ?? performance.now() })
    }
    for (const key of clouds.keys()) if (!live.has(key)) clouds.delete(key)
    canvas.dataset.particles = String(MAX_DOCUMENT_PARTICLES - budget)
    invalid = true
  }

  function reveal(key: object, point: Point | undefined, direction: Point | undefined, progress: Departure['progress'], finish: () => void) {
    const cloud = clouds.get(key)
    if (cloud?.rects.length && !reduced.matches) {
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
      departures.push({ cloud: { ...cloud, clipping: new Path2D(cloud.releaseClip) }, started: performance.now(), delays, direction, progress, finish })
      progress(delays.map(() => 0))
    } else finish()
    clouds.delete(key)
    invalid = true
  }

  function cancelReveals() {
    for (const departure of departures) departure.finish()
    departures.length = 0; invalid = true
  }

  function paint(now: number) {
    if (stopped || document.hidden) return
    const still = reduced.matches
    const nextColor = dark.matches ? '#ebedff' : '#65758d'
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
      // Equivalent to textfx's pre-blurred 10px Skia dot sprite.
      sprite.width = SPRITE * ratio; sprite.height = SPRITE * ratio
      const brush = sprite.getContext('2d')
      if (!brush) throw Error('Particle sprite unavailable')
      brush.scale(ratio, ratio); brush.filter = 'blur(2px)'; brush.fillStyle = color
      brush.beginPath(); brush.arc(SPRITE / 2, SPRITE / 2, 2, 0, Math.PI * 2); brush.fill()
      invalid = true
    }
    if (canvas.dataset.motion !== (still ? 'still' : 'animated')) {
      canvas.dataset.motion = still ? 'still' : 'animated'; invalid = true
    }
    if (still && departures.length) cancelReveals()
    if (still && !invalid) return
    invalid = false
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0); ctx.clearRect(0, 0, width, height)
    const time = still ? 0 : now / 1000
    const currentSprite = sprite
    if (!currentSprite) return
    function draw(cloud: Cloud, levels?: number[], direction?: Point) {
      // Materialization keeps the normal interaction timing. The reveal uses a
      // separate content-motion token, shared with the glyph opacity wave.
      const progress = still ? 1 : Math.min(1, Math.max(0, (now - cloud.started) / interactionDuration))
      const mat = 1 - (1 - progress) ** 3
      ctx.save(); ctx.clip(cloud.clipping)
      for (const pt of cloud.particles) {
        const level = levels?.[pt.char] ?? 0
        const rect = cloud.rects[pt.char]
        if (!rect) continue
        const driftX = Math.sin(time * pt.driftFreq + pt.driftPhase) * pt.driftR +
          Math.sin(time * pt.driftFreq * 1.7 + pt.driftPhase * 2.3) * pt.driftR * .6
        const driftY = Math.cos(time * pt.driftFreq * 1.3 + pt.driftPhase) * pt.driftR +
          Math.cos(time * pt.driftFreq * .7 + pt.driftPhase * 1.7) * pt.driftR * .6
        const blow = level * (26 + pt.driftR * 6)
        // Keep a little individual drift, but carry the cloud with the pointer
        // instead of spraying it equally in every direction.
        const flowX = direction ? direction.x * .85 + Math.cos(pt.blowAngle) * .3 : Math.cos(pt.blowAngle)
        const flowY = direction ? direction.y * .85 + Math.sin(pt.blowAngle) * .3 : Math.sin(pt.blowAngle)
        const px = rect.x + pt.fx * rect.width + pt.scatX * (1 - mat) + driftX + flowX * blow
        const py = rect.y + pt.fy * rect.height + pt.scatY * (1 - mat) + driftY + flowY * blow
        const size = SPRITE * pt.size * mat * (1 - level)
        if (size <= 0) continue
        ctx.globalAlpha = pt.alpha * (1 - level)
        ctx.drawImage(currentSprite, px - size / 2, py - size / 2, size, size)
      }
      ctx.restore()
    }
    for (const cloud of clouds.values()) draw(cloud)
    for (let i = departures.length - 1; i >= 0; i--) {
      const departure = departures[i]
      const elapsed = Math.max(0, now - departure.started)
      const levels = departure.delays.map(delay => {
        const p = Math.max(0, Math.min(1, (elapsed - delay) / (revealDuration * .65)))
        return p * p * (3 - 2 * p)
      })
      if (elapsed >= revealDuration || !departure.progress(levels)) {
        departure.finish(); departures.splice(i, 1)
      } else draw(departure.cloud, levels, departure.direction)
    }
    canvas.dataset.revealing = String(departures.length)
  }
  function dispose() { stopped = true; clouds.clear(); cancelReveals(); ctx.clearRect(0, 0, canvas.width, canvas.height) }
  return { update, reveal, paint, cancelReveals, dispose }
}
