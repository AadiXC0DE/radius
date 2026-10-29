import { createInvisibleInk } from './invisible-ink'
import { RADIUS_INTERACTION_DURATION_MS, RADIUS_INVISIBLE_INK_REVEAL_MS, RADIUS_INVISIBLE_INK_HOLD_MS, RADIUS_INVISIBLE_INK_CONCEAL_MS } from '../../../shared/ui-motion'

// Serialized into the preview's isolated world; the timing token is supplied.
export function createRampartMaskLayer(interactionDuration = RADIUS_INTERACTION_DURATION_MS, createInk = createInvisibleInk, revealDuration = RADIUS_INVISIBLE_INK_REVEAL_MS, holdDuration = RADIUS_INVISIBLE_INK_HOLD_MS, concealDuration = RADIUS_INVISIBLE_INK_CONCEAL_MS) {
  type Region = { key: object; ranges: Range[]; field?: Element; pending?: boolean; revealed?: boolean; reveal?: (visible?: boolean) => boolean | void }
  type Surface = { path: SVGPathElement; reveal?: (visible?: boolean) => boolean | void; text: Range[]; field?: Element; revealed?: boolean; inside?: boolean; activate: (event: Event) => void }
  const name = `radius-rampart-${Math.random().toString(36).slice(2)}`
  if (!globalThis.CSS?.highlights || typeof Highlight !== 'function') throw Error('Text masking unavailable')
  const highlight = new Highlight()
  highlight.priority = 2147483647
  CSS.highlights.set(name, highlight)
  const style = document.createElement('style')
  const fallback = document.createElement('style')
  const host = document.createElement('div')
  host.dataset.radiusRampart = name
  host.popover = 'manual'
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483646!important;pointer-events:none!important;display:block!important;visibility:visible!important;'
  const shadow = host.attachShadow({ mode: 'open' })
  // The Canvas draws Pablo's particle effect; highlights conceal glyphs.
  shadow.innerHTML = `<style>
    :host { color-scheme:light dark;--particle-color:#222222 }
    canvas,svg { position:absolute;inset:0;width:100%;height:100%;overflow:hidden;pointer-events:none;forced-color-adjust:none }
    :host::backdrop { background:transparent;pointer-events:none }
    .mask { fill:transparent;pointer-events:all;cursor:default;outline:none }
    .mask[role=button] { cursor:pointer }
    .mask:focus-visible { stroke:var(--particle-color);stroke-width:1;stroke-dasharray:2 3 }
    [role=status] { position:absolute;bottom:16px;right:16px;max-width:380px;padding:9px 13px;border:1px solid #ffffff70;border-radius:12px;background:#eef2f7f2;color:#36445a;box-shadow:0 2px 12px #10182814;font:12px/1.45 system-ui;-webkit-text-fill-color:currentColor }
    @media(prefers-color-scheme:dark) { :host { --particle-color:#f5f5f5 } [role=status] { background:#253044f5;color:#e6edf8;border-color:#ffffff26 } }
  </style><canvas aria-hidden="true"></canvas><svg xmlns="http://www.w3.org/2000/svg">
    <path class="coverage" fill="none" aria-hidden="true"/><g class="masks"/>
  </svg><div role="status" aria-live="polite"></div>`
  function requiredElement(selector: string) {
    const element = shadow.querySelector(selector)
    if (!element) { CSS.highlights.delete(name); throw Error('Mask surface unavailable') }
    return element
  }
  const coverage = requiredElement('.coverage')
  const masks = requiredElement('.masks')
  let ink: ReturnType<typeof createInvisibleInk>
  try { ink = createInk(requiredElement('canvas') as HTMLCanvasElement, interactionDuration, revealDuration, holdDuration, concealDuration) }
  catch (error) { CSS.highlights.delete(name); throw error }
  const badge = requiredElement('[role=status]')
  const revealedAttribute = `data-${name}-revealed`
  const concealedAttribute = `data-${name}-concealed`
  const concealedFields = `[${concealedAttribute}]`
  style.textContent = `::highlight(${name}){color:transparent!important;-webkit-text-fill-color:transparent!important;-webkit-text-stroke-width:0!important;text-shadow:none!important;text-decoration:none!important}
    ::selection{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important}
    ${concealedFields},${concealedFields} *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;caret-color:transparent!important;}
    ${concealedFields}::placeholder{color:transparent!important;-webkit-text-fill-color:transparent!important}
    ::view-transition{display:none!important}`
  document.documentElement.append(style, fallback, host)
  let ranges: Range[] = [], fields: Element[] = [], regions: Region[] = [], frame = 0, disposed = false, needsDraw = true, wasMoving = false
  const surfaces = new Map<object, Surface>()
  const glyphs = new Map<object, Range[]>()
  const glyphSources = new Map<object, { node: Node; endNode: Node; start: number; end: number }[]>()
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  const inert = new Map<Element, string | null>()
  let modalOrder: HTMLDialogElement[] = []
  function positionHost() {
    const open = Array.from(document.querySelectorAll<HTMLDialogElement>('dialog:modal'))
    modalOrder = modalOrder.filter(dialog => open.includes(dialog))
    for (const dialog of open) if (!modalOrder.includes(dialog)) modalOrder.push(dialog)
    // showModal focuses the blocking dialog. This also identifies the topmost
    // dialog when several were already open before the preview was enabled.
    const focused = document.activeElement?.closest<HTMLDialogElement>('dialog:modal')
    if (focused && open.includes(focused)) modalOrder = [...modalOrder.filter(dialog => dialog !== focused), focused]
    const parent = modalOrder.at(-1) ?? document.documentElement
    if (host.parentElement !== parent) {
      if (host.matches(':popover-open')) host.hidePopover()
      parent.append(host)
    }
    // A root-level popover alone would still be inert during showModal. It
    // must be a descendant of the blocking dialog as well as in the top layer.
    if (!host.matches(':popover-open')) host.showPopover()
  }
  function dialogChanged(event: Event) {
    if (!(event.target instanceof HTMLDialogElement)) return
    if (event.target.matches(':modal')) modalOrder = [...modalOrder.filter(dialog => dialog !== event.target), event.target]
    schedule()
  }
  window.addEventListener('toggle', dialogChanged, true)
  window.addEventListener('close', dialogChanged, true)
  type PointerSample = { x: number; y: number; at: number }
  let pointer: PointerSample | undefined, previousPointer: PointerSample | undefined
  function trackPointer(event: PointerEvent) {
    if (event.pointerType !== 'mouse') return
    if (pointer?.x === event.clientX && pointer.y === event.clientY) return
    previousPointer = pointer; pointer = { x: event.clientX, y: event.clientY, at: performance.now() }
    // Revealed paths pass input to the actual page. Track re-entry without an
    // overlay intercepting links or editable fields during the reading interval.
    for (const item of surfaces.values()) {
      const inside = item.path.isPointInFill(new DOMPoint(event.clientX, event.clientY))
      if (inside && !item.inside && event.buttons === 0) item.activate(event)
      item.inside = inside
    }
  }
  function resetPointer() { pointer = previousPointer = undefined }
  function approach(event: MouseEvent, path: SVGPathElement) {
    // Include the new position without waiting for another pointer event.
    const now = performance.now()
    const samples = [pointer, previousPointer]
    for (const sample of samples) {
      if (!sample || now - sample.at > 200) continue
      const dx = event.clientX - sample.x, dy = event.clientY - sample.y, length = Math.hypot(dx, dy)
      if (length >= 2) return { x: dx / length, y: dy / length }
    }
    // If the first observed event is entry, use the incoming edge of that
    // fragment. A stationary activation in the interior remains radial.
    if (event.type !== 'pointerenter' && event.type !== 'pointermove') return undefined
    const bounds = path.getBoundingClientRect(), x = event.clientX, y = event.clientY
    const edges = [
      { distance: Math.abs(x - bounds.left), x: 1, y: 0 }, { distance: Math.abs(x - bounds.right), x: -1, y: 0 },
      { distance: Math.abs(y - bounds.top), x: 0, y: 1 }, { distance: Math.abs(y - bounds.bottom), x: 0, y: -1 },
    ].sort((a, b) => a.distance - b.distance)
    return edges[0].distance <= 4 ? { x: edges[0].x, y: edges[0].y } : undefined
  }
  window.addEventListener('pointermove', trackPointer, { capture: true, passive: true })
  window.addEventListener('blur', resetPointer)
  document.addEventListener('visibilitychange', resetPointer)
  const resize = new ResizeObserver(() => schedule())
  const owned = (node: Node) => node === style || node === fallback || node === host || host.contains(node)
  const rect = (left: number, top: number, right: number, bottom: number) => {
    const width = right - left, height = bottom - top
    if (width < .5 || height < .5) return ''
    const radius = Math.min(4, width / 2, height / 2)
    return `M${left + radius},${top}H${right - radius}Q${right},${top} ${right},${top + radius}V${bottom - radius}Q${right},${bottom} ${right - radius},${bottom}H${left + radius}Q${left},${bottom} ${left},${bottom - radius}V${top + radius}Q${left},${top} ${left + radius},${top}Z`
  }
  let revealSequence = 0
  function fadeText(text: Range[], field?: Element) {
    // Highlights change paint only: text nodes, links, and line boxes stay put.
    // The normal concealed highlight has higher priority if replacement text
    // becomes covered while a reveal is still in flight.
    const sheet = new CSSStyleSheet(), prefix = `${name}-reveal-${revealSequence++}`
    const snapshots = text.map(range => ({ range: range.cloneRange(), text: range.toString() }))
    const groups = new Map<string, { id: string; index: number; color: string; highlight: Highlight; rule: CSSStyleRule }>()
    for (const [index, snapshot] of snapshots.entries()) {
      const parent = snapshot.range.startContainer.parentElement
      if (!parent) continue
      const css = getComputedStyle(parent), color = css.webkitTextFillColor || css.color
      // Adjacent letters share at most 128 opacity bands per source color.
      const key = `${color}/${Math.floor(index * Math.min(128, text.length) / text.length)}`
      let group = groups.get(key)
      if (!group) {
        const id = `${prefix}-${groups.size}`, highlight = new Highlight()
        sheet.insertRule(`::highlight(${id}){color:transparent!important;-webkit-text-fill-color:transparent!important;-webkit-text-stroke-width:0!important;text-shadow:none!important;text-decoration:none!important}`, sheet.cssRules.length)
        group = { id, index, color, highlight, rule: sheet.cssRules[sheet.cssRules.length - 1] as CSSStyleRule }
        groups.set(key, group); CSS.highlights.set(id, highlight)
      }
      group.highlight.add(snapshot.range)
    }
    let fieldRule: CSSStyleRule | undefined, fieldColor = ''
    if (field) {
      const css = getComputedStyle(field)
      fieldColor = css.webkitTextFillColor || css.color
      field.setAttribute(revealedAttribute, prefix)
      sheet.insertRule(`[${revealedAttribute}="${prefix}"],[${revealedAttribute}="${prefix}"] *,[${revealedAttribute}="${prefix}"]::placeholder{color:transparent!important;-webkit-text-fill-color:transparent!important}`, sheet.cssRules.length)
      fieldRule = sheet.cssRules[sheet.cssRules.length - 1] as CSSStyleRule
    }
    let installed = false
    const attach = () => {
      if (installed) return
      installed = true
      for (const group of groups.values()) CSS.highlights.set(group.id, group.highlight)
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
    }
    const detach = () => {
      for (const group of groups.values()) CSS.highlights.delete(group.id)
      if (installed) document.adoptedStyleSheets = document.adoptedStyleSheets.filter(item => item !== sheet)
      installed = false
    }
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      detach()
    }
    const progress = (levels: number[]) => {
      if (finished || (field && !field.isConnected) || snapshots.some(snapshot => !snapshot.range.startContainer.isConnected || snapshot.range.toString() !== snapshot.text)) return false
      if (levels.every(level => level >= 1)) { detach(); return true }
      attach()
      for (const group of groups.values()) {
        // Text settles before the last particles: the reference has a readable
        // message with a short residual drift, rather than a simultaneous cut.
        const color = `color-mix(in srgb, ${group.color} ${(levels[group.index] ?? 0) * 100}%, transparent)`
        group.rule.style.setProperty('color', color, 'important')
        group.rule.style.setProperty('-webkit-text-fill-color', color, 'important')
      }
      if (fieldRule) {
        const opacity = levels.reduce((sum, level) => sum + level, 0) / Math.max(1, levels.length)
        const color = `color-mix(in srgb, ${fieldColor} ${opacity * 100}%, transparent)`
        fieldRule.style.setProperty('color', color, 'important')
        fieldRule.style.setProperty('-webkit-text-fill-color', color, 'important')
      }
      return true
    }
    return { progress, finish }
  }
  function draw() {
    if (disposed) return
    positionHost()
    const bounds = new Map<Element, { left: number; top: number; right: number; bottom: number } | null>()
    function visibleBounds(parent: Element) {
      // Moving the portal into a modal must not make background-page reveal
      // targets interactive through the dialog's otherwise inert backdrop.
      const modal = modalOrder.at(-1)
      if (modal && !modal.contains(parent)) return null
      const cached = bounds.get(parent)
      if (cached !== undefined) return cached
      const box = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
      for (let element: Element | null = parent; element; element = element.parentElement) {
        const css = getComputedStyle(element)
        if (css.visibility !== 'visible' || css.display === 'none' || css.opacity === '0') { bounds.set(parent, null); return null }
        if (element === document.body || element === document.documentElement) continue
        if (/(auto|scroll|hidden|clip)/.test(css.overflowX + css.overflowY)) {
          const r = element.getBoundingClientRect()
          if (/(auto|scroll|hidden|clip)/.test(css.overflowX)) { box.left = Math.max(box.left, r.left); box.right = Math.min(box.right, r.right) }
          if (/(auto|scroll|hidden|clip)/.test(css.overflowY)) { box.top = Math.max(box.top, r.top); box.bottom = Math.min(box.bottom, r.bottom) }
        }
      }
      bounds.set(parent, box); return box
    }
    const shapes: string[] = []
    type Box = { x: number; y: number; width: number; height: number }
    const inkAreas: { key: object; rects: Box[]; envelopes: Box[]; releaseClip: string; revealed?: boolean }[] = []
    function cover(parent: Element, rectangles: DOMRectList | DOMRect[], shapes: string[], boxes?: Box[], releaseShapes?: string[]) {
      const limit = visibleBounds(parent)
      if (!limit) return
      for (const r of Array.from(rectangles)) {
        const left = Math.max(limit.left, r.left), top = Math.max(limit.top, r.top)
        const right = Math.min(limit.right, r.right), bottom = Math.min(limit.bottom, r.bottom)
        if (right <= left || bottom <= top) continue
        const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
        if (hit && hit !== host && !parent.contains(hit) && !hit.contains(parent)) continue
        shapes.push(rect(left, top, right, bottom))
        // Ambient wisps and departing particles extend beyond the hit target,
        // while actual scrolling/clipping ancestors still constrain decoration.
        releaseShapes?.push(rect(Math.max(limit.left, left - 64), Math.max(limit.top, top - 64), Math.min(limit.right, right + 64), Math.min(limit.bottom, bottom + 64)))
        boxes?.push({ x: left, y: top, width: right - left, height: bottom - top })
      }
    }
    const live = new Set<object>()
    function surface(key: object, geometry: string[], boxes: Box[], envelopes: Box[], release: string[], text: Range[], reveal?: (visible?: boolean) => boolean | void, revealed = false, field?: Element) {
      const d = geometry.join('')
      if (!d) return
      live.add(key); shapes.push(d)
      inkAreas.push({ key, rects: boxes, envelopes, releaseClip: release.join('') || d, revealed })
      let item = surfaces.get(key)
      if (!item) {
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
        path.setAttribute('class', 'mask')
        path.addEventListener('pointerdown', event => { event.preventDefault(); event.stopPropagation() })
        const activate = (event: Event) => {
          if (event.type !== 'pointermove') { event.preventDefault(); event.stopPropagation() }
          const current = surfaces.get(key)
          if (!current?.reveal) return
          current.inside = true
          // Hover, touch and keyboard share one interruptible reveal cycle.
          const mouse = event instanceof MouseEvent && (event.type.startsWith('pointer') || event.detail > 0) ? event : undefined
          const point = mouse ? { x: mouse.clientX, y: mouse.clientY } : undefined
          const direction = mouse ? approach(mouse, path) : undefined
          if (current.reveal(true) === false) return
          const fade = fadeText(current.text, current.field)
          ink.reveal(key, point, direction, fade.progress, fade.finish, () => current.reveal?.(false))
        }
        // Only actual pointer movement starts hover. A new mask appearing under
        // a stationary cursor must not immediately reveal unchecked page text.
        path.addEventListener('click', activate)
        path.addEventListener('keydown', event => {
          if (event.key === 'Enter' || event.key === ' ') { if (!event.repeat) activate(event); else event.preventDefault() }
        })
        masks.append(path); item = { path, text, activate }; surfaces.set(key, item)
      }
      item.reveal = reveal; item.text = text; item.revealed = revealed; item.field = field
      item.path.style.pointerEvents = revealed ? 'none' : 'all'
      if (item.path.getAttribute('d') !== d) item.path.setAttribute('d', d)
      if (reveal && !revealed) {
        item.path.setAttribute('role', 'button'); item.path.setAttribute('tabindex', '0')
        item.path.setAttribute('aria-label', field ? 'Reveal protected field' : 'Reveal protected detail')
      } else { item.path.removeAttribute('role'); item.path.removeAttribute('tabindex'); item.path.removeAttribute('aria-label') }
    }
    for (const region of regions) {
      // Pending classification changes glyph paint only. Do not construct
      // particles, hit targets, or per-character geometry for ordinary loading.
      if (region.pending) continue
      const geometry: string[] = [], release: string[] = [], envelopes: Box[] = []
      const boxes: Box[] = [], text: Range[] = []
      if (region.field) {
        const field = region.field
        if (!field.isConnected) continue
        cover(field, [field.getBoundingClientRect()], geometry, envelopes, release)
        for (const box of envelopes) {
          for (let y = box.y; y < box.y + box.height; y += 16) {
            for (let x = box.x; x < box.x + box.width; x += 10) boxes.push({
              x, y, width: Math.min(10, box.x + box.width - x), height: Math.min(16, box.y + box.height - y),
            })
          }
        }
      } else {
        for (const range of region.ranges) {
          const parent = range.startContainer.parentElement
          if (parent?.isConnected) cover(parent, range.getClientRects(), geometry, envelopes, release)
        }
        if (!geometry.length) continue
        // Segment only visible confirmed details, once per unchanged region.
        // Whole documents previously created tens of thousands of Ranges here.
        let pieces = glyphs.get(region.key)
        if (!pieces) {
          pieces = []
          for (const range of region.ranges) {
            if (range.startContainer !== range.endContainer || range.startContainer.nodeType !== 3) { pieces.push(range); continue }
            const value = (range.startContainer as Text).data.slice(range.startOffset, range.endOffset)
            for (const part of segmenter.segment(value)) {
              const glyph = document.createRange()
              glyph.setStart(range.startContainer, range.startOffset + part.index)
              glyph.setEnd(range.startContainer, range.startOffset + part.index + part.segment.length)
              pieces.push(glyph)
            }
          }
          glyphs.set(region.key, pieces)
          glyphSources.set(region.key, region.ranges.map(range => ({ node: range.startContainer, endNode: range.endContainer, start: range.startOffset, end: range.endOffset })))
        }
        for (const range of pieces) {
          const parent = range.startContainer.parentElement
          if (parent?.isConnected) {
            cover(parent, range.getClientRects(), [], boxes)
            while (text.length < boxes.length) text.push(range)
          }
        }
      }
      surface(region.key, geometry, boxes, envelopes, release, text, region.reveal, region.revealed, region.field)
    }
    for (const [key, item] of surfaces) if (!live.has(key)) { item.path.remove(); surfaces.delete(key) }
    const d = shapes.join('')
    if (coverage.getAttribute('d') !== d) coverage.setAttribute('d', d)
    ink.update(inkAreas)
  }

  function tick(now: number) {
    if (disposed) return
    // Web Animations can start without a DOM mutation or animationstart event.
    // Poll animation state, but only read range geometry when something moves.
    // Our Canvas particles do not trigger geometry reads on idle pages.
    const moving = document.getAnimations().some(animation => animation.playState === 'running' &&
      (animation.effect as KeyframeEffect | null)?.target?.getRootNode() === document)
    if (needsDraw || moving || wasMoving) { needsDraw = false; draw() }
    wasMoving = moving
    ink.paint(now)
    frame = requestAnimationFrame(tick)
  }
  function schedule() {
    if (disposed) return
    needsDraw = true
    if (!frame) frame = requestAnimationFrame(tick)
  }
  function geometryChanged() {
    // Stop the short decorative tail when its viewport geometry is invalidated;
    // never leave a departing cloud at an old scroll/resize position.
    resetPointer(); ink.cancelReveals(); schedule()
  }
  const events = ['scroll', 'resize', 'load', 'animationstart', 'transitionrun']
  for (const event of events) window.addEventListener(event, geometryChanged, true)
  document.fonts.addEventListener('loadingdone', geometryChanged)
  function restoreField(field: Element) {
    if (!inert.has(field)) return
    const previous = inert.get(field)
    if (field.getAttribute('inert') === '') { if (previous == null) field.removeAttribute('inert'); else field.setAttribute('inert', previous) }
    inert.delete(field)
  }
  function update(next: Range[], overflow: boolean, nextRegions: Region[]) {
    // Keep the surface in the focused modal while updating its controls.
    positionHost()
    ranges = next; regions = nextRegions; highlight.clear()
    const byKey = new Map(regions.map(region => [region.key, region]))
    for (const [key, pieces] of glyphs) {
      const region = byKey.get(key), source = glyphSources.get(key)
      // CharacterData replacement can collapse live Ranges even when text and
      // node identity stay the same. Never retain geometry from that mutation.
      if (!region || region.pending || !source || source.length !== region.ranges.length ||
          pieces.some(range => range.collapsed || !range.startContainer.isConnected) ||
          source.some((value, index) => { const range = region.ranges[index]; return value.node !== range.startContainer || value.endNode !== range.endContainer || value.start !== range.startOffset || value.end !== range.endOffset })) {
        glyphs.delete(key); glyphSources.delete(key)
      }
    }
    for (const range of ranges) highlight.add(range)
    // On a scan-limit failure, retain the page's boxes and backgrounds. The
    // broader mask also covers text beyond the bounded traversal.
    fallback.textContent = overflow ? 'body,body *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;background-image:radial-gradient(#8290a5 1px,transparent 1px)!important;background-size:4px 4px!important}' : ''
    const nextFields = regions.filter((region): region is Region & { field: Element } => !!region.field)
    const currentFields = new Set(nextFields.filter(region => !region.revealed).map(region => region.field))
    for (const field of fields) if (!currentFields.has(field)) {
      field.removeAttribute(concealedAttribute); restoreField(field)
      if (!nextFields.some(region => region.field === field)) field.removeAttribute(revealedAttribute)
    }
    fields = nextFields.map(region => region.field)
    for (const field of currentFields) {
      field.removeAttribute(revealedAttribute)
      field.setAttribute(concealedAttribute, '')
      // Conceal pending/changed glyphs without blurring an editor mid-input.
      // CSS masking remains active; only focus and native typing are retained.
      if (field.contains(document.activeElement)) restoreField(field)
      else {
        if (!inert.has(field)) inert.set(field, field.getAttribute('inert'))
        field.setAttribute('inert', '')
      }
    }
    resize.disconnect(); resize.observe(document.documentElement)
    const parents = new Set<Element>([...ranges.map(range => range.startContainer.parentElement).filter((element): element is HTMLElement => !!element), ...fields])
    for (const parent of parents) resize.observe(parent)
    draw(); schedule()
  }
  function status(next: string) {
    badge.textContent = `Rampart preview · ${next} · Hover to reveal`
  }
  function dispose() {
    disposed = true; cancelAnimationFrame(frame); resize.disconnect()
    window.removeEventListener('pointermove', trackPointer, true)
    window.removeEventListener('blur', resetPointer)
    window.removeEventListener('toggle', dialogChanged, true)
    window.removeEventListener('close', dialogChanged, true)
    document.removeEventListener('visibilitychange', resetPointer)
    resetPointer()
    for (const event of events) window.removeEventListener(event, geometryChanged, true)
    document.fonts.removeEventListener('loadingdone', geometryChanged)
    CSS.highlights.delete(name)
    for (const field of inert.keys()) restoreField(field)
    for (const field of fields) { field.removeAttribute(revealedAttribute); field.removeAttribute(concealedAttribute) }
    ink.dispose(); glyphs.clear(); glyphSources.clear(); surfaces.clear()
    inert.clear(); style.remove(); fallback.remove(); host.remove(); ranges = []; fields = []; regions = []
  }
  return { update, status, schedule, owned, dispose }
}
