/**
 * Page-side probe that tells whether an agent keypress did anything.
 *
 * CDP's Input.dispatchKeyEvent returns nothing about the key's fate, so a
 * shortcut the page ignores looks exactly like one it acted on. The probe is
 * installed in the isolated world right before the press and read right after:
 * the keydown's `defaultPrevented` says whether a page handler claimed the key
 * (event objects are shared between worlds), and the rest records whether the
 * press changed anything a person would notice: the DOM, focus, selection, a
 * field's value, scroll position, the URL, or the clipboard.
 *
 * Keydown at the top window only covers the top document. When focus sits in
 * an iframe the probe never sees the event and reports `inFrame`, which the
 * caller treats as "cannot tell" rather than "no effect".
 */

export type KeyEffectChange =
  | 'dom'
  | 'focus'
  | 'selection'
  | 'value'
  | 'scroll'
  | 'url'
  | 'clipboard'
  | 'input'
  | 'navigation'

export type KeyEffectReading = {
  sawKeydown: boolean
  handled: boolean
  inFrame: boolean
  changes: KeyEffectChange[]
}

const PROBE_KEY = '__radiusKeyEffectProbe'

/**
 * Installs the probe (replacing any earlier one). `key` is the DOM key being
 * pressed: only that keydown is recorded, so a page-generated or stray key
 * event cannot stand in for the agent's.
 */
export function installKeyEffectProbeSource(key: string): string {
  return `(() => {
  const g = globalThis
  const previous = g[${JSON.stringify(PROBE_KEY)}]
  if (previous && typeof previous.dispose === 'function') previous.dispose()
  const snapshot = () => {
    const active = document.activeElement
    const selection = document.getSelection ? document.getSelection() : null
    let value = null
    try { if (active && 'value' in active) value = String(active.value) } catch {}
    let fieldSelection = null
    try { if (active && typeof active.selectionStart === 'number') fieldSelection = active.selectionStart + ':' + active.selectionEnd } catch {}
    return {
      url: location.href,
      active,
      value,
      fieldSelection,
      anchorNode: selection ? selection.anchorNode : null,
      anchorOffset: selection ? selection.anchorOffset : 0,
      focusNode: selection ? selection.focusNode : null,
      focusOffset: selection ? selection.focusOffset : 0,
      scrollX: window.scrollX,
      scrollY: window.scrollY,
    }
  }
  const state = { before: snapshot(), keydown: null, mutations: 0, clipboard: false, input: false, scroll: false, unloading: false }
  const expectedKey = ${JSON.stringify(key)}.toLowerCase()
  const onKeydown = (event) => { if (!state.keydown && String(event.key).toLowerCase() === expectedKey) state.keydown = event }
  const onClipboard = () => { state.clipboard = true }
  const onInput = () => { state.input = true }
  const onScroll = () => { state.scroll = true }
  const onUnload = () => { state.unloading = true }
  const observer = new MutationObserver((records) => { state.mutations += records.length })
  observer.observe(document.documentElement || document, { subtree: true, childList: true, attributes: true, characterData: true })
  window.addEventListener('keydown', onKeydown, true)
  for (const type of ['copy', 'cut', 'paste']) document.addEventListener(type, onClipboard, true)
  document.addEventListener('beforeinput', onInput, true)
  document.addEventListener('input', onInput, true)
  document.addEventListener('scroll', onScroll, true)
  window.addEventListener('beforeunload', onUnload, true)
  window.addEventListener('pagehide', onUnload, true)
  const read = () => {
    const after = snapshot()
    const before = state.before
    const changes = []
    if (state.mutations > 0) changes.push('dom')
    if (after.active !== before.active) changes.push('focus')
    if (after.anchorNode !== before.anchorNode || after.anchorOffset !== before.anchorOffset || after.focusNode !== before.focusNode || after.focusOffset !== before.focusOffset || after.fieldSelection !== before.fieldSelection) changes.push('selection')
    if (after.value !== before.value) changes.push('value')
    if (state.scroll || after.scrollX !== before.scrollX || after.scrollY !== before.scrollY) changes.push('scroll')
    if (after.url !== before.url) changes.push('url')
    if (state.clipboard) changes.push('clipboard')
    if (state.input) changes.push('input')
    if (state.unloading) changes.push('navigation')
    const isFrame = (node) => !!node && (node.tagName === 'IFRAME' || node.tagName === 'FRAME')
    return {
      sawKeydown: !!state.keydown,
      handled: !!state.keydown && state.keydown.defaultPrevented === true,
      inFrame: !state.keydown && (isFrame(before.active) || isFrame(after.active)),
      changes,
    }
  }
  const dispose = () => {
    observer.disconnect()
    window.removeEventListener('keydown', onKeydown, true)
    for (const type of ['copy', 'cut', 'paste']) document.removeEventListener(type, onClipboard, true)
    document.removeEventListener('beforeinput', onInput, true)
    document.removeEventListener('input', onInput, true)
    document.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('beforeunload', onUnload, true)
    window.removeEventListener('pagehide', onUnload, true)
    if (g[${JSON.stringify(PROBE_KEY)}] === probe) delete g[${JSON.stringify(PROBE_KEY)}]
  }
  const probe = { read, dispose }
  g[${JSON.stringify(PROBE_KEY)}] = probe
  return true
})()`
}

/** Reads the probe; `dispose` removes it. Returns null when no probe is installed (the document was replaced). */
export function readKeyEffectProbeSource(dispose: boolean): string {
  return `(() => {
  const probe = globalThis[${JSON.stringify(PROBE_KEY)}]
  if (!probe) return null
  const reading = probe.read()
  ${dispose ? 'probe.dispose()' : ''}
  return reading
})()`
}

export function parseKeyEffectReading(value: unknown): KeyEffectReading | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const changes = Array.isArray(record.changes)
    ? record.changes.filter((change): change is KeyEffectChange => typeof change === 'string')
    : []
  return {
    sawKeydown: record.sawKeydown === true,
    handled: record.handled === true,
    inFrame: record.inFrame === true,
    changes,
  }
}
