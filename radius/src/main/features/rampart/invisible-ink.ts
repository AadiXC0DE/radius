// Canvas port of Pablo Giraud-Carrier's textfx Invisible Ink.
// Source: https://github.com/pablogdcr/textfx/blob/3856689d5ed3cdebcabdd75159c84d430ba6f38b/src/effects/invisibleInk.tsx
// Particle placement, drift, sprite sizing and reveal displacement follow that
// implementation. Radius supplies DOM geometry and explicit click reveal.
// Self-contained because the factory is serialized into an isolated world.
export function createInvisibleInk(canvas: HTMLCanvasElement, interactionDuration: number) {
  // Keep the notice in the shipped/serialized renderer, including minified builds.
  canvas.dataset.license = 'The MIT License (MIT)\nCopyright (c) 2026 Pablo Giraud-Carrier\n\n' +
    'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\n' +
    'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\n' +
    'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.'
  canvas.dataset.source = 'pablogdcr/textfx@3856689d5ed3cdebcabdd75159c84d430ba6f38b'
  type Rect = { x: number; y: number; width: number; height: number }
  type Area = { key: object; rects: Rect[]; clip: string }
  type Particle = { char: number; fx: number; fy: number; scatX: number; scatY: number; driftPhase: number; driftFreq: number; driftR: number; blowAngle: number; size: number; alpha: number }
  type Cloud = Area & { particles: Particle[]; clipping: Path2D; started: number; revealed?: number }
  const context = canvas.getContext('2d')
  if (!context) throw Error('Particle rendering unavailable')
  const ctx = context
  const SPRITE = 10, MAX_PARTICLES = 1400, MAX_DOCUMENT_PARTICLES = 5600
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const dark = matchMedia('(prefers-color-scheme: dark)')
  const clouds = new Map<object, Cloud>(), departures: Cloud[] = []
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
      const amount = Math.min(MAX_PARTICLES, area.rects.length * perChar, budget)
      budget -= amount
      const previous = clouds.get(area.key)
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

  function reveal(key: object) {
    const cloud = clouds.get(key)
    if (cloud && !reduced.matches) departures.push({ ...cloud, revealed: performance.now() })
    clouds.delete(key)
    invalid = true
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
    if (still) departures.length = 0
    if (still && !invalid) return
    invalid = false
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0); ctx.clearRect(0, 0, width, height)
    const time = still ? 0 : now / 1000
    const currentSprite = sprite
    if (!currentSprite) return
    function draw(cloud: Cloud, level: number) {
      // Short materialization and click dispersal use Radius's shared 80ms
      // interaction duration. Continuous drift retains Pablo's frequencies.
      const progress = still ? 1 : Math.min(1, Math.max(0, (now - cloud.started) / interactionDuration))
      const mat = 1 - (1 - progress) ** 3
      ctx.save(); ctx.clip(cloud.clipping)
      for (const pt of cloud.particles) {
        const rect = cloud.rects[pt.char]
        if (!rect) continue
        const driftX = Math.sin(time * pt.driftFreq + pt.driftPhase) * pt.driftR +
          Math.sin(time * pt.driftFreq * 1.7 + pt.driftPhase * 2.3) * pt.driftR * .6
        const driftY = Math.cos(time * pt.driftFreq * 1.3 + pt.driftPhase) * pt.driftR +
          Math.cos(time * pt.driftFreq * .7 + pt.driftPhase * 1.7) * pt.driftR * .6
        const blow = level * (26 + pt.driftR * 6)
        const px = rect.x + pt.fx * rect.width + pt.scatX * (1 - mat) + driftX + Math.cos(pt.blowAngle) * blow
        const py = rect.y + pt.fy * rect.height + pt.scatY * (1 - mat) + driftY + Math.sin(pt.blowAngle) * blow
        const size = SPRITE * pt.size * mat * (1 - level)
        if (size <= 0) continue
        ctx.globalAlpha = pt.alpha
        ctx.drawImage(currentSprite, px - size / 2, py - size / 2, size, size)
      }
      ctx.restore()
    }
    for (const cloud of clouds.values()) draw(cloud, 0)
    for (let i = departures.length - 1; i >= 0; i--) {
      const level = Math.min(1, (now - (departures[i].revealed ?? now)) / interactionDuration)
      if (level === 1) departures.splice(i, 1)
      else draw(departures[i], level)
    }
  }
  function dispose() { stopped = true; clouds.clear(); departures.length = 0; ctx.clearRect(0, 0, canvas.width, canvas.height) }
  return { update, reveal, paint, dispose }
}
