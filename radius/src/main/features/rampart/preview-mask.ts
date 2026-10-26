// Serialized into the preview's isolated world. No runtime imports here.
export function createRampartMaskLayer() {
  const name = `radius-rampart-${Math.random().toString(36).slice(2)}`
  if (!globalThis.CSS?.highlights || typeof Highlight !== 'function') throw Error('Text masking unavailable')
  const highlight = new Highlight()
  highlight.priority = 2147483647
  CSS.highlights.set(name, highlight)
  const style = document.createElement('style')
  const fallback = document.createElement('style')
  const host = document.createElement('div')
  host.dataset.radiusRampart = name
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483646!important;pointer-events:none!important;display:block!important;visibility:visible!important;'
  const shadow = host.attachShadow({ mode: 'open' })
  // The glass is decorative. Glyphs are suppressed by the highlight, not blur.
  // The shimmer is a continuous 2.8s effect, not an interaction transition.
  shadow.innerHTML = `<style>
    :host { color-scheme:light dark;--glass-top:#f4f7fb;--glass-mid:#d8e2ee;--glass-bottom:#e9eff7 }
    svg { position:absolute;inset:0;width:100%;height:100%;overflow:hidden;pointer-events:none;forced-color-adjust:none }
    .sheen { animation:shimmer 2.8s linear infinite;transform-box:fill-box;opacity:.3 }
    @keyframes shimmer { from { transform:translateX(-100%) } to { transform:translateX(100%) } }
    @media(prefers-reduced-motion:reduce) { .sheen { animation:none;opacity:0 } }
    [role=status] { position:absolute;bottom:16px;right:16px;max-width:330px;padding:9px 13px;border:1px solid #ffffff70;border-radius:12px;background:#eef2f7f2;color:#36445a;box-shadow:0 2px 12px #10182814;font:12px/1.45 system-ui;-webkit-text-fill-color:currentColor }
    @media(prefers-color-scheme:dark) { :host { --glass-top:#4e5a70;--glass-mid:#303b50;--glass-bottom:#404d64 } [role=status] { background:#253044f5;color:#e6edf8;border-color:#ffffff26 } }
  </style><svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="glass" x1="0" y1="0" x2="1" y2="1"><stop style="stop-color:var(--glass-top)"/><stop offset=".5" style="stop-color:var(--glass-mid)"/><stop offset="1" style="stop-color:var(--glass-bottom)"/></linearGradient>
      <linearGradient id="light"><stop stop-color="white" stop-opacity="0"/><stop offset=".5" stop-color="white" stop-opacity=".8"/><stop offset="1" stop-color="white" stop-opacity="0"/></linearGradient>
      <clipPath id="clip"><path/></clipPath>
    </defs>
    <path class="glass" fill="url(#glass)" fill-opacity=".88" stroke="#ffffffaa" stroke-width="1"/>
    <g clip-path="url(#clip)"><rect class="sheen" width="100%" height="100%" fill="url(#light)"/></g>
  </svg><div role="status" aria-live="polite"></div>`
  function requiredElement(selector: string) {
    const element = shadow.querySelector(selector)
    if (!element) { CSS.highlights.delete(name); throw Error('Mask surface unavailable') }
    return element
  }
  const path = requiredElement('.glass')
  const clip = requiredElement('clipPath path')
  const badge = requiredElement('[role=status]')
  const fieldsSelector = 'input:not([type=button]):not([type=submit]):not([type=reset]):not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable]'
  style.textContent = `::highlight(${name}){color:transparent!important;-webkit-text-fill-color:transparent!important;-webkit-text-stroke-width:0!important;text-shadow:none!important;text-decoration:none!important}
    ::selection{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important}
    :is(${fieldsSelector}),[contenteditable] *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;caret-color:transparent!important;background-color:#dfe6ef!important}
    :is(${fieldsSelector})::placeholder{color:transparent!important;-webkit-text-fill-color:transparent!important}
    ::view-transition{display:none!important}`
  document.documentElement.append(style, fallback, host)
  let ranges: Range[] = [], fields: Element[] = [], frame = 0, disposed = false, needsDraw = true, wasMoving = false
  const inert = new Map<Element, string | null>()
  const resize = new ResizeObserver(() => schedule())
  const owned = (node: Node) => node === style || node === fallback || node === host || host.contains(node)
  const rect = (left: number, top: number, right: number, bottom: number) => {
    const width = right - left, height = bottom - top
    if (width < .5 || height < .5) return ''
    const radius = Math.min(4, width / 2, height / 2)
    return `M${left + radius},${top}H${right - radius}Q${right},${top} ${right},${top + radius}V${bottom - radius}Q${right},${bottom} ${right - radius},${bottom}H${left + radius}Q${left},${bottom} ${left},${bottom - radius}V${top + radius}Q${left},${top} ${left + radius},${top}Z`
  }
  function draw() {
    if (disposed) return
    const bounds = new Map<Element, { left: number; top: number; right: number; bottom: number } | null>()
    function visibleBounds(parent: Element) {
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
    function cover(parent: Element, rectangles: DOMRectList | DOMRect[]) {
      const limit = visibleBounds(parent)
      if (!limit) return
      for (const r of Array.from(rectangles)) {
        const left = Math.max(limit.left, r.left), top = Math.max(limit.top, r.top)
        const right = Math.min(limit.right, r.right), bottom = Math.min(limit.bottom, r.bottom)
        if (right <= left || bottom <= top) continue
        const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
        if (hit && !parent.contains(hit) && !hit.contains(parent)) continue
        shapes.push(rect(left, top, right, bottom))
      }
    }
    for (const range of ranges) {
      const parent = range.startContainer.parentElement
      if (parent?.isConnected) cover(parent, range.getClientRects())
    }
    for (const field of fields) if (field.isConnected) cover(field, [field.getBoundingClientRect()])
    const d = shapes.join('')
    if (path.getAttribute('d') !== d) { path.setAttribute('d', d); clip.setAttribute('d', d) }
  }
  function tick() {
    if (disposed) return
    // Web Animations can start without a DOM mutation or animationstart event.
    // Poll animation state, but only read range geometry when something moves.
    // Ignore our own shadow-root shimmer so idle pages need no geometry reads.
    const moving = document.getAnimations().some(animation => animation.playState === 'running' &&
      (animation.effect as KeyframeEffect | null)?.target?.getRootNode() === document)
    if (needsDraw || moving || wasMoving) { needsDraw = false; draw() }
    wasMoving = moving
    frame = requestAnimationFrame(tick)
  }
  function schedule() {
    if (disposed) return
    needsDraw = true
    if (!frame) frame = requestAnimationFrame(tick)
  }
  const events = ['scroll', 'resize', 'load', 'animationstart', 'transitionrun']
  for (const event of events) window.addEventListener(event, schedule, true)
  document.fonts.addEventListener('loadingdone', schedule)
  function update(next: Range[], overflow: boolean) {
    ranges = next; highlight.clear()
    for (const range of ranges) highlight.add(range)
    // On a scan-limit failure, retain the page's boxes and backgrounds. The
    // broader frost also covers text beyond the bounded traversal.
    fallback.textContent = overflow ? 'body,body *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;background-image:linear-gradient(115deg,#edf1f7,#dce4ee)!important}' : ''
    fields = Array.from(document.querySelectorAll(fieldsSelector))
    const currentFields = new Set(fields)
    for (const field of fields) {
      if (!inert.has(field)) inert.set(field, field.getAttribute('inert'))
      field.setAttribute('inert', '')
    }
    for (const [field, previous] of inert) {
      if (currentFields.has(field)) continue
      if (field.getAttribute('inert') === '') { if (previous === null) field.removeAttribute('inert'); else field.setAttribute('inert', previous) }
      inert.delete(field)
    }
    resize.disconnect(); resize.observe(document.documentElement)
    const parents = new Set<Element>([...ranges.map(range => range.startContainer.parentElement).filter((element): element is HTMLElement => !!element), ...fields])
    for (const parent of parents) resize.observe(parent)
    draw(); schedule()
  }
  function status(message: string) { badge.textContent = `Rampart preview · ${message} · Toggle shortcut to restore` }
  function dispose() {
    disposed = true; cancelAnimationFrame(frame); resize.disconnect()
    for (const event of events) window.removeEventListener(event, schedule, true)
    document.fonts.removeEventListener('loadingdone', schedule)
    CSS.highlights.delete(name)
    for (const [field, previous] of inert) {
      if (field.getAttribute('inert') !== '') continue
      if (previous === null) field.removeAttribute('inert'); else field.setAttribute('inert', previous)
    }
    inert.clear(); style.remove(); fallback.remove(); host.remove(); ranges = []; fields = []
  }
  return { update, status, schedule, owned, dispose }
}
