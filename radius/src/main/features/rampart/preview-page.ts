// Serialized into a dedicated isolated world. Keep every runtime dependency
// inside this function; the site receives no Electron or model bridge.
export function createRampartPreview() {
  type Span = { start: number; end: number }
  type Record = { node: Text; original: string; applied: string }
  type Entry = { node: Text; text: string; group: number; start: number; end: number }
  const originalRecords = new Map<Text, Record>()
  let revision = 0, dirty = true, stopped = false
  let entries: Entry[] = [], texts: string[] = []
  const style = document.createElement('style')
  const badge = document.createElement('div')
  const id = `radius-rampart-${Math.random().toString(36).slice(2)}`
  badge.id = id
  badge.setAttribute('role', 'status')
  badge.style.cssText = 'all:initial!important;position:fixed!important;top:12px!important;right:12px!important;z-index:2147483647!important;visibility:visible!important;display:block!important;max-width:400px!important;padding:12px 16px!important;background:#173e35!important;color:#fff!important;border-radius:12px!important;font:13px/1.5 system-ui!important;box-shadow:0 3px 16px #0004!important;pointer-events:none!important;'
  document.documentElement.append(style, badge)
  // This is an explicit visual preview, not a hostile-page/capture boundary.
  // Fields are masked without reading or changing their values.
  const masks = 'input:not([type=button]):not([type=submit]):not([type=checkbox]):not([type=radio]),textarea,[contenteditable]{-webkit-text-security:disc!important}select{visibility:hidden!important;pointer-events:none!important}::view-transition{display:none!important}'
  const observer = new MutationObserver(changes => {
    if (changes.every(change => badge.contains(change.target) || style.contains(change.target))) return
    revision++; dirty = true
    hide('Page changed — checking new text…')
  })
  // Hidden text is classified too, so style/class animation does not change the
  // covered text. Editable scope does; observe that attribute explicitly.
  const observe = () => observer.observe(document, { subtree: true, childList: true, characterData: true, attributeFilter: ['contenteditable'] })
  function ownChange(change: () => void) {
    const pending = observer.takeRecords()
    if (pending.length) { revision++; dirty = true }
    observer.disconnect()
    try { change() } finally { if (!stopped) observe() }
  }
  function hide(message: string) {
    ownChange(() => {
      style.textContent = `${masks}html *{visibility:hidden!important}#${id}{visibility:visible!important}`
      badge.textContent = `Rampart preview · ${message} Toggle the shortcut to restore.`
    })
  }
  function restoreText() {
    for (const record of originalRecords.values()) {
      if (record.node.data === record.applied) record.node.data = record.original
    }
    originalRecords.clear()
  }
  function read(): { revision: number; texts: string[] } | null {
    if (stopped || !dirty) return null
    let result: { revision: number; texts: string[] } | null = null
    ownChange(() => {
      restoreText()
      entries = []; texts = []
      const groups = new Map<Element, number>()
      const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_TEXT)
      let node: Node | null, units = 0
      while ((node = walker.nextNode())) {
        const textNode = node as Text
        const parent = textNode.parentElement
        if (!parent || !textNode.data || badge.contains(textNode) || style.contains(textNode) ||
            parent.closest('script,style,noscript,template,textarea,input,select,[contenteditable]')) continue
        const block = parent.closest('p,div,li,td,th,h1,h2,h3,h4,h5,h6,section,header,footer,label,button,main,article,body') ?? parent
        let group = groups.get(block)
        if (group === undefined) { group = texts.length; groups.set(block, group); texts.push('') }
        const start = texts[group].length
        texts[group] += textNode.data
        entries.push({ node: textNode, text: textNode.data, group, start, end: texts[group].length })
        units += textNode.data.length
        if (entries.length > 2000 || texts[group].length > 8000 || units > 32000) {
          throw Error('This page is too large for the experimental preview.')
        }
      }
      // Inline whitespace is part of a name/address's context. Only discard
      // entire whitespace-only blocks before applying the model block budget,
      // not spaces between styled text nodes.
      const indexes = new Map<number, number>(), nonempty: string[] = []
      texts.forEach((text, index) => {
        if (text.trim()) { indexes.set(index, nonempty.length); nonempty.push(text) }
      })
      if (nonempty.length > 150) throw Error('This page is too large for the experimental preview.')
      entries = entries.flatMap(entry => {
        const group = indexes.get(entry.group)
        return group === undefined ? [] : [{ ...entry, group }]
      })
      texts = nonempty
      dirty = false
      result = { revision, texts }
    })
    return result
  }
  function apply(version: number, results: { spans: Span[] }[]) {
    if (observer.takeRecords().length) { revision++; dirty = true; hide('Page changed — checking new text…') }
    if (stopped || dirty || version !== revision) return false
    if (!Array.isArray(results) || results.length !== texts.length) throw Error('Incomplete model result.')
    for (let index = 0; index < results.length; index++) {
      let previousEnd = 0
      if (!Array.isArray(results[index]?.spans)) throw Error('Missing model spans.')
      for (const span of results[index].spans) {
        if (!Number.isInteger(span.start) || !Number.isInteger(span.end) || span.start < previousEnd ||
            span.end <= span.start || span.end > texts[index].length) throw Error('Invalid model spans.')
        previousEnd = span.end
      }
    }
    if (entries.some(entry => !entry.node.isConnected || entry.node.data !== entry.text)) {
      revision++; dirty = true; hide('Page changed — checking new text…'); return false
    }
    ownChange(() => {
      if (dirty || version !== revision) return
      let count = 0
      for (const entry of entries) {
        const spans = results[entry.group].spans.filter(span => span.start < entry.end && span.end > entry.start)
        if (!spans.length) continue
        let masked = '', cursor = 0
        for (const span of spans) {
          const start = Math.max(0, span.start - entry.start), end = Math.min(entry.text.length, span.end - entry.start)
          const startsHere = span.start >= entry.start
          masked += entry.text.slice(cursor, start) + (startsHere ? '[Protected]' : '')
          cursor = end
          if (startsHere) count++
        }
        masked += entry.text.slice(cursor)
        originalRecords.set(entry.node, { node: entry.node, original: entry.text, applied: masked })
        entry.node.data = masked
      }
      style.textContent = masks
      badge.textContent = `Rampart preview · ${count} spans masked · Fields masked · Toggle shortcut to restore. Images and embedded content are not inspected.`
    })
    return true
  }
  function fail() { dirty = false; hide('Could not classify this page. Text remains concealed.') }
  function dispose() {
    stopped = true; observer.disconnect(); restoreText(); style.remove(); badge.remove()
    entries = []; texts = []
  }
  hide('Loading the local model…')
  return { read, apply, fail, dispose }
}
