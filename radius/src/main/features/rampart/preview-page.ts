import { createRampartMaskLayer } from './preview-mask'

// Serialized into a dedicated isolated world, with its mask factory supplied
// explicitly. Original text nodes stay untouched, including their identity.
export function createRampartPreview(layer = createRampartMaskLayer()) {
  type Span = { start: number; end: number }
  type Entry = { node: Text; start: number; end: number }
  type Chunk = { start: number; end: number; spans?: Span[]; failed?: boolean }
  type Group = { text: string; entries: Entry[]; chunks: Chunk[]; field?: Element; spans?: Span[]; revealed: Set<string>; keys: Map<string, object> }
  type Work = { block: Element; group: Group; chunk: Chunk }
  type Snapshot = { revision: number; texts: string[] }
  let groups = new Map<Element, Group>(), pending: Work[] = []
  let revision = 0, stopped = false, overflow = false
  const timings = { collectMs: 0, paintMs: 0, collections: 0, paints: 0 }
  let waiting: { resolve(snapshot: Snapshot | null): void; reject(error: unknown): void } | undefined
  let poll: ReturnType<typeof setTimeout> | undefined
  function wake() {
    if (!waiting) return
    const request = waiting; waiting = undefined; clearTimeout(poll)
    try { request.resolve(stopped ? null : read()) } catch (error) { request.reject(error) }
  }
  // These are request budgets, not document-size limits. Large paragraphs use
  // overlapping chunks; the model also windows tokens within each chunk.
  const chunkSize = 6000, overlap = 512, batchSize = 24, batchCharacters = 12000
  const ignored = 'script,style,noscript,template,textarea,input,select'
  // Only displayed text values enter the local classifier. Never read password,
  // hidden, file, or other non-text input values; placeholders are public UI.
  const fieldsSelector = 'input:not([type]),input[type=text],input[type=search],input[type=email],input[type=tel],input[type=url],input[type=number],textarea,select'
  const blocks = 'p,div,li,td,th,h1,h2,h3,h4,h5,h6,section,header,footer,label,button,main,article,body'
  let visibilityDirty = false, visibilityFrame: number | undefined
  let fieldValues = new Map<Element, string>()
  function fieldText(field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) {
    return field.tagName === 'SELECT' ? Array.from((field as HTMLSelectElement).selectedOptions, option => option.label).join('\n') : field.value
  }
  function valuesChanged() {
    return [...fieldValues].some(([field, value]) => field.isConnected && field.matches(fieldsSelector) && fieldText(field as HTMLInputElement) !== value)
  }
  const observer = new MutationObserver(changes => changed(changes))
  const observe = () => observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
  function ownChange(change: () => void) {
    observer.disconnect()
    try { change() } finally { if (!stopped) observe() }
  }
  function paint() {
    const started = performance.now()
    const ranges: Range[] = []
    const regions: { key: object; ranges: Range[]; field?: Element; pending?: boolean; revealed?: boolean; reveal?: (visible?: boolean) => boolean | void }[] = []
    let count = 0, unchecked = 0, revealed = 0, failed = 0
    for (const [block, group] of groups) {
      const spans = group.field && group.spans?.length ? [{ start: 0, end: group.text.length }] : group.spans ?? [{ start: 0, end: group.text.length }]
      if (!group.spans) unchecked++
      if (group.chunks.some(chunk => chunk.failed)) failed++
      for (const span of spans) {
        const id = `${span.start}:${span.end}`
        const visible = group.revealed.has(id)
        if (visible) revealed++
        else if (group.spans) count++
        const covered: Range[] = []
        for (const entry of group.entries) {
          const start = Math.max(entry.start, span.start), end = Math.min(entry.end, span.end)
          if (end <= start) continue
          const range = document.createRange()
          range.setStart(entry.node, start - entry.start); range.setEnd(entry.node, end - entry.start)
          covered.push(range); if (!visible) ranges.push(range)
        }
        let key = group.keys.get(id)
        if (!key) { key = {}; group.keys.set(id, key) }
        // An unchecked whole-block span is temporary. Do not start a reading
        // interval that the model's narrower result would immediately discard.
        regions.push({ key, ranges: covered, field: group.field, pending: !group.spans, revealed: visible, reveal: overflow || !group.spans ? undefined : (show = true) => {
          changed(observer.takeRecords())
          if (visibilityDirty || valuesChanged()) collect()
          const current = groups.get(block)
          if (stopped || !current || current.text !== group.text) return false
          if (show) current.revealed.add(id); else current.revealed.delete(id)
          paint()
          return true
        } })
      }
    }
    ownChange(() => {
      layer.update(ranges, overflow, regions)
      layer.status(overflow ? 'Page exceeds scan limits; text covered' : failed ? 'Check unavailable; unchecked text covered' :
        unchecked ? `Checking text… ${groups.size - unchecked}/${groups.size} blocks · ${count} details covered` : `${count} details covered${revealed ? ` · ${revealed} revealed` : ''}`)
    })
    timings.paintMs += performance.now() - started; timings.paints++
  }
  function collect(refreshLayer = false) {
    const started = performance.now()
    visibilityDirty = false
    if (visibilityFrame !== undefined) document.defaultView?.cancelAnimationFrame(visibilityFrame)
    visibilityFrame = undefined
    const next = new Map<Element, Group>()
    const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_TEXT)
    const displayed = new Map<Element, boolean>()
    const styles = new Map<Element, CSSStyleDeclaration | undefined>()
    const style = (element: Element) => {
      if (!styles.has(element)) styles.set(element, document.defaultView?.getComputedStyle(element))
      return styles.get(element)
    }
    function hasDisplay(element: Element): boolean {
      const cached = displayed.get(element)
      if (cached !== undefined) return cached
      const css = style(element)
      const value = css?.display !== 'none' && css?.contentVisibility !== 'hidden' &&
        (!element.parentElement || hasDisplay(element.parentElement))
      displayed.set(element, value)
      return value
    }
    let node: Node | null, visited = 0, units = 0
    const wasOverflow = overflow
    fieldValues = new Map()
    overflow = false
    while ((node = walker.nextNode())) {
      // Emergency renderer guard, independent of the much smaller IPC budgets.
      if (++visited > 100000) { overflow = true; break }
      const textNode = node as Text, parent = textNode.parentElement
      if (!parent || !textNode.data || layer.owned(textNode) || parent.closest(ignored) ||
          !hasDisplay(parent) || /^(hidden|collapse)$/.test(style(parent)?.visibility ?? '')) continue
      const block = parent.closest(blocks) ?? parent
      let group = next.get(block)
      if (!group) { group = { text: '', entries: [], chunks: [], revealed: new Set(), keys: new Map() }; next.set(block, group) }
      const start = group.text.length
      group.text += textNode.data
      group.entries.push({ node: textNode, start, end: group.text.length })
      units += textNode.data.length
      if (units > 2000000) { overflow = true; break }
    }
    if (!overflow) for (const field of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(fieldsSelector)) {
      if (layer.owned(field) || !hasDisplay(field) || /^(hidden|collapse)$/.test(style(field)?.visibility ?? '')) continue
      const text = fieldText(field)
      fieldValues.set(field, text)
      if (!text.trim()) continue
      next.set(field, { text, field, entries: [], chunks: [], revealed: new Set(), keys: new Map() })
      units += text.length
      if (units > 2000000) { overflow = true; break }
    }
    let same = !overflow && !wasOverflow
    for (const [block, group] of next) {
      const leading = group.text.search(/\S/)
      if (leading < 0) { next.delete(block); continue }
      // Strip document indentation only at block boundaries; preserve inline
      // whitespace and the original UTF-16 offsets into each untouched node.
      group.text = group.text.trim()
      group.entries = group.entries.map(entry => ({ ...entry, start: entry.start - leading, end: entry.end - leading }))
        .filter(entry => entry.end > 0 && entry.start < group.text.length)
      const previous = groups.get(block)
      if (previous?.text === group.text && previous.field === group.field) {
        if (previous.entries.length !== group.entries.length || previous.entries.some((entry, index) =>
          entry.node !== group.entries[index].node || entry.start !== group.entries[index].start || entry.end !== group.entries[index].end)) same = false
        previous.entries = group.entries
        next.set(block, previous)
      } else {
        same = false
        for (let start = 0; start < group.text.length;) {
          let end = Math.min(start + chunkSize, group.text.length)
          // Avoid splitting a surrogate pair, including at the overlap boundary.
          if (end < group.text.length && /[\uD800-\uDBFF]/.test(group.text[end - 1])) end--
          group.chunks.push({ start, end })
          if (end === group.text.length) break
          start = end - overlap
          if (/[\uDC00-\uDFFF]/.test(group.text[start])) start--
        }
      }
    }
    same &&= next.size === groups.size
    groups = next
    timings.collectMs += performance.now() - started; timings.collections++
    if (same && !refreshLayer) layer.schedule()
    else paint()
    if (!same && waiting) queueMicrotask(wake)
  }
  function changed(changes: MutationRecord[]) {
    const external = changes.filter(change => !layer.owned(change.target))
    if (stopped || !external.length) return
    if (external.some(change => change.type !== 'attributes' || change.attributeName === 'contenteditable' || change.attributeName === 'type')) {
      collect(true)
      return
    }
    // CSS may use arbitrary attributes, including aria/data selectors. Retain
    // those checks, but coalesce separate mutation deliveries before paint.
    // Geometry-only animations never invalidate the model's group identities.
    visibilityDirty = true
    layer.schedule()
    if (visibilityFrame === undefined && document.defaultView?.requestAnimationFrame) {
      visibilityFrame = document.defaultView.requestAnimationFrame(() => { if (!stopped && visibilityDirty) collect() })
    }
  }
  function read(): Snapshot | null {
    changed(observer.takeRecords())
    // Programmatic .value assignments do not emit input or DOM mutations.
    // Reconcile them at the idle polling boundary as well as on input/change.
    if (visibilityDirty || valuesChanged()) collect()
    if (stopped || pending.length) return null
    if (overflow) throw Error('This page is too large for the experimental preview.')
    const candidates = [...groups].filter(([, group]) => group.chunks.some(chunk => !chunk.spans && !chunk.failed))
    const height = document.defaultView?.innerHeight ?? 0
    const visible = new Map(candidates.map(([block]) => {
      const rect = block.getBoundingClientRect()
      return [block, rect.height > 0 && rect.bottom > 0 && rect.top < height]
    }))
    candidates.sort(([a], [b]) => Number(visible.get(b)) - Number(visible.get(a)))
    let units = 0
    for (const [block, group] of candidates) {
      for (const chunk of group.chunks) {
        if (chunk.spans || chunk.failed) continue
        const length = chunk.end - chunk.start
        if (pending.length >= batchSize || units + length > batchCharacters) break
        pending.push({ block, group, chunk }); units += length
      }
      if (pending.length >= batchSize || units >= batchCharacters) break
    }
    return pending.length ? { revision: ++revision, texts: pending.map(({ group, chunk }) => group.text.slice(chunk.start, chunk.end)) } : null
  }
  async function next(): Promise<Snapshot | null> {
    const snapshot = read()
    if (snapshot || stopped) return snapshot
    if (waiting) throw Error('A scan is already waiting')
    // DOM/input events wake the awaiting utility request immediately. Polling
    // remains only for property-only .value writes, which emit no DOM event.
    return new Promise((resolve, reject) => { waiting = { resolve, reject }; poll = setTimeout(wake, 250) })
  }
  function current(work: Work) { return !overflow && groups.get(work.block) === work.group }
  function apply(version: number, results: { spans: Span[] }[]) {
    changed(observer.takeRecords())
    if (visibilityDirty || valuesChanged()) collect()
    if (stopped || version !== revision || !pending.length) return false
    if (!Array.isArray(results) || results.length !== pending.length) throw Error('Incomplete model result.')
    for (let index = 0; index < results.length; index++) {
      let previousEnd = 0
      if (!Array.isArray(results[index]?.spans)) throw Error('Missing model spans.')
      for (const span of results[index].spans) {
        if (!Number.isInteger(span.start) || !Number.isInteger(span.end) || span.start < previousEnd ||
            span.end <= span.start || span.end > pending[index].chunk.end - pending[index].chunk.start) throw Error('Invalid model spans.')
        previousEnd = span.end
      }
    }
    let applied = false
    pending.forEach((work, index) => {
      if (!current(work)) return
      applied = true
      work.chunk.spans = results[index].spans.map(span => ({ start: span.start + work.chunk.start, end: span.end + work.chunk.start }))
      if (!work.group.chunks.every(chunk => chunk.spans)) return
      const spans = work.group.chunks.flatMap(chunk => chunk.spans ?? []).sort((a, b) => a.start - b.start || b.end - a.end)
      const merged: Span[] = []
      for (const span of spans) {
        const tail = merged.at(-1)
        if (tail && span.start <= tail.end) tail.end = Math.max(tail.end, span.end)
        else merged.push({ ...span })
      }
      work.group.spans = merged
    })
    pending = []; paint(); return applied
  }
  function fail(version?: number) {
    changed(observer.takeRecords())
    if (visibilityDirty || valuesChanged()) collect()
    if (stopped || (version !== undefined && version !== revision)) return
    for (const work of pending) if (current(work)) work.chunk.failed = true
    pending = []; paint()
  }
  // Media queries can reveal text without a DOM mutation.
  function resized() { if (!stopped) collect() }
  function inputChanged() { if (!stopped) collect() }
  function dispose() { stopped = true; wake(); clearTimeout(poll); observer.disconnect(); if (visibilityFrame !== undefined) document.defaultView?.cancelAnimationFrame(visibilityFrame); document.defaultView?.removeEventListener('resize', resized); document.removeEventListener('input', inputChanged, true); document.removeEventListener('change', inputChanged, true); layer.dispose(); groups.clear(); fieldValues.clear(); pending = [] }
  try { collect(true); observe(); document.defaultView?.addEventListener('resize', resized); document.addEventListener('input', inputChanged, true); document.addEventListener('change', inputChanged, true) } catch (error) { dispose(); throw error }
  return { read, next, apply, fail, dispose, diagnostics: () => ({ ...timings, groups: groups.size }) }
}
