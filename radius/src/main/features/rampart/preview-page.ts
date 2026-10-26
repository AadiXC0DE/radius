import { createRampartMaskLayer } from './preview-mask'

// Serialized into a dedicated isolated world, with its mask factory supplied
// explicitly. Original text nodes stay untouched, including their identity.
export function createRampartPreview(layer = createRampartMaskLayer()) {
  type Span = { start: number; end: number }
  type Entry = { node: Text; start: number; end: number }
  type Group = { text: string; entries: Entry[]; spans?: Span[]; revealed: Set<string>; keys: Map<string, object> }
  let groups = new Map<Element, Group>(), pending: Group[] = []
  let revision = 0, dirty = true, stopped = false, overflow = false, failed = false
  const ignored = 'script,style,noscript,template,textarea,input,select,[contenteditable]'
  const blocks = 'p,div,li,td,th,h1,h2,h3,h4,h5,h6,section,header,footer,label,button,main,article,body'
  const observer = new MutationObserver(changes => changed(changes))
  const observe = () => observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
  function ownChange(change: () => void) {
    observer.disconnect()
    try { change() } finally { if (!stopped) observe() }
  }
  function paint() {
    const ranges: Range[] = []
    const regions: { key: object; ranges: Range[]; revealed?: boolean; reveal?: (visible?: boolean) => void }[] = []
    let count = 0, unchecked = 0, revealed = 0
    for (const [block, group] of groups) {
      const spans = group.spans ?? [{ start: 0, end: group.text.length }]
      if (!group.spans) unchecked++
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
        regions.push({ key, ranges: covered, revealed: visible, reveal: overflow || !group.spans ? undefined : (show = true) => {
          changed(observer.takeRecords())
          const current = groups.get(block)
          if (stopped || !current || current.text !== group.text) return
          if (show) current.revealed.add(id); else current.revealed.delete(id)
          paint()
        } })
      }
    }
    ownChange(() => {
      layer.update(ranges, overflow, regions)
      layer.status(overflow ? 'Page exceeds scan limits; text covered' : failed ? 'Check unavailable; unchecked text covered' :
        unchecked ? 'Checking text…' : `${count} details covered${revealed ? ` · ${revealed} revealed` : ''}`)
    })
  }
  function collect() {
    const next = new Map<Element, Group>()
    const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_TEXT)
    let node: Node | null, count = 0, units = 0
    overflow = false
    while ((node = walker.nextNode())) {
      const textNode = node as Text, parent = textNode.parentElement
      if (!parent || !textNode.data || layer.owned(textNode) || parent.closest(ignored)) continue
      const block = parent.closest(blocks) ?? parent
      let group = next.get(block)
      if (!group) { group = { text: '', entries: [], revealed: new Set(), keys: new Map() }; next.set(block, group) }
      const start = group.text.length
      group.text += textNode.data
      group.entries.push({ node: textNode, start, end: group.text.length })
      units += textNode.data.length; count++
      if (count > 2000 || group.text.length > 8000 || units > 32000) { overflow = true; break }
    }
    for (const [block, group] of next) {
      if (!group.text.trim()) next.delete(block)
      else {
        const previous = groups.get(block)
        if (previous?.text === group.text) {
          group.spans = previous.spans; group.revealed = previous.revealed; group.keys = previous.keys
        }
      }
    }
    if (next.size > 150) overflow = true
    if (overflow) for (const group of next.values()) delete group.spans
    groups = next
    paint()
  }
  function changed(changes: MutationRecord[]) {
    const external = changes.filter(change => !layer.owned(change.target))
    if (!external.length || stopped) return
    if (external.some(change => change.type !== 'attributes' || change.attributeName === 'contenteditable' || change.attributeName === 'type')) {
      revision++; dirty = true; failed = false; collect()
    } else layer.schedule()
  }
  function read(): { revision: number; texts: string[] } | null {
    changed(observer.takeRecords())
    if (stopped || !dirty) return null
    if (overflow) throw Error('This page is too large for the experimental preview.')
    pending = [...groups.values()].filter(group => group.spans === undefined)
    dirty = false
    return pending.length ? { revision, texts: pending.map(group => group.text) } : null
  }
  function apply(version: number, results: { spans: Span[] }[]) {
    changed(observer.takeRecords())
    if (stopped || dirty || version !== revision) return false
    if (!Array.isArray(results) || results.length !== pending.length) throw Error('Incomplete model result.')
    for (let index = 0; index < results.length; index++) {
      let previousEnd = 0
      if (!Array.isArray(results[index]?.spans)) throw Error('Missing model spans.')
      for (const span of results[index].spans) {
        if (!Number.isInteger(span.start) || !Number.isInteger(span.end) || span.start < previousEnd ||
            span.end <= span.start || span.end > pending[index].text.length) throw Error('Invalid model spans.')
        previousEnd = span.end
      }
    }
    pending.forEach((group, index) => { group.spans = results[index].spans })
    pending = []; failed = false; paint(); return true
  }
  function fail(version?: number) {
    changed(observer.takeRecords())
    // A failed request for an older revision must not consume newer work.
    if (stopped || (version !== undefined && (dirty || version !== revision))) return
    dirty = false; failed = true; paint()
  }
  function dispose() { stopped = true; observer.disconnect(); layer.dispose(); groups.clear(); pending = [] }
  try { collect(); observe() } catch (error) { dispose(); throw error }
  return { read, apply, fail, dispose }
}
