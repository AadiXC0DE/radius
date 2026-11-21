import { readTerminalTextRow, searchTerminal, type Terminal, type TerminalSearchMatch } from '@inspector/ghostty-terminal'

const FONT_KEY = 'radius.terminal.font-size.v1'
const READER_KEY = 'radius.terminal.reader.v1'
function preference(key: string): string | null { try { return localStorage.getItem(key) } catch { return null } }
function save(key: string, value: string) { try { localStorage.setItem(key, value) } catch { /* Private storage may be unavailable. */ } }
export function terminalFontSize(): number {
  const size = Number(preference(FONT_KEY))
  return Number.isFinite(size) && size >= 9 && size <= 28 ? size : 12
}

/** On-demand search and accessible output controls, outside the editable canvas host. */
export function attachTerminalExperience(terminal: Terminal, host: HTMLElement, onFontChange: () => void): () => void {
  const abort = new AbortController(), { signal } = abort
  const ui = document.createElement('div')
  ui.className = 'terminal-experience'
  ui.dataset.terminalControls = 'true'
  ui.innerHTML = `<style>
    .terminal-experience{font:11px system-ui,sans-serif;flex:none;color:inherit;position:relative}
    .terminal-experience [hidden]{display:none!important}
    .terminal-experience .terminal-accessibility{position:absolute;bottom:0;left:0;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
    .terminal-experience .terminal-accessibility:focus-within{width:auto;height:auto;overflow:visible;clip-path:none;display:flex;gap:4px;padding:4px;background:var(--terminal-background,Canvas);color:var(--terminal-foreground,CanvasText);z-index:3}
    .terminal-experience [data-action="bottom"]{position:absolute;bottom:4px;right:4px;background:var(--terminal-background,Canvas);color:var(--terminal-foreground,CanvasText);z-index:1}
    .terminal-experience button,.terminal-experience input{font:inherit;color:inherit;background:transparent;border:1px solid var(--theme-border-default,#8885);border-radius:4px;padding:3px 7px}
    .terminal-experience button:focus-visible,.terminal-experience input:focus-visible{outline:2px solid var(--terminal-accent,#3b82f6);outline-offset:1px}
    .terminal-experience button:hover{background:var(--terminal-control-surface,#8882)}
    .terminal-experience .terminal-find{display:flex;align-items:center;gap:4px;padding:3px 0;flex-wrap:wrap}
    .terminal-experience .terminal-find input{width:150px;min-width:60px;flex:1}
    .terminal-experience .terminal-reader{position:absolute;bottom:100%;left:0;right:0;max-height:240px;overflow:auto;white-space:pre-wrap;background:var(--terminal-background,Canvas);color:var(--terminal-foreground,CanvasText);padding:12px;border:1px solid var(--theme-border-default,#8885);z-index:2;font:12px monospace;user-select:text}
    .terminal-experience .terminal-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
  </style>
  <div class="terminal-find" hidden role="search" aria-label="Find in terminal">
    <input type="search" aria-label="Find in terminal output" placeholder="Find in terminal…" maxlength="512" />
    <span role="status" data-search-status></span>
    <button type="button" data-action="previous" aria-label="Previous match">↑</button>
    <button type="button" data-action="next" aria-label="Next match">↓</button>
    <button type="button" data-action="case" aria-label="Match case" aria-pressed="false">Aa</button>
    <button type="button" data-action="close" aria-label="Close terminal search">×</button>
  </div>
  <div class="terminal-accessibility" role="group" aria-label="Terminal accessibility">
    <button type="button" data-action="reader" aria-expanded="false">Read output</button>
    <button type="button" data-action="announce" aria-pressed="false" aria-label="Announce terminal output">Announce</button>
  </div>
  <button type="button" data-action="bottom" hidden>↓ Latest output</button>
  <pre class="terminal-reader" hidden tabindex="0" role="region" aria-label="Terminal output text"></pre>
  <div class="terminal-sr" role="log" aria-label="Terminal output announcements" aria-live="polite" aria-relevant="additions"></div>`
  host.append(ui)
  const element = <T extends HTMLElement>(selector: string): T => {
    const found = ui.querySelector<T>(selector)
    if (!found) throw new Error(`Missing terminal control: ${selector}`)
    return found
  }
  const action = (name: string) => element<HTMLButtonElement>(`[data-action="${name}"]`)
  const find = element<HTMLDivElement>('.terminal-find')
  const input = element<HTMLInputElement>('input')
  const status = element<HTMLElement>('[data-search-status]')
  const reader = element<HTMLPreElement>('.terminal-reader')
  const log = element<HTMLDivElement>('[role="log"]')
  let matches: TerminalSearchMatch[] = [], index = -1, caseSensitive = false, unread = false
  let searching: AbortController | undefined, searchTimer: ReturnType<typeof setTimeout> | undefined
  let readerTimer: ReturnType<typeof setTimeout> | undefined, previousText = ''
  let truncated = false, announce = preference(READER_KEY) === 'true'
  action('announce').setAttribute('aria-pressed', String(announce))
  const showMatch = (next: number) => {
    index = matches.length ? (next + matches.length) % matches.length : -1
    status.textContent = index < 0 ? input.value ? 'No matches' : '' : `${index + 1} / ${matches.length}${truncated ? '+' : ''}`
    const match = matches[index]
    if (!match) return
    const row = Math.floor(match.start / terminal.cols)
    const history = terminal.getScrollbackLength()
    terminal.scrollToLine(Math.max(0, history - row))
    const firstRow = history - Math.floor(terminal.viewportY)
    terminal.select(match.start % terminal.cols, row - firstRow, match.end - match.start)
  }
  const runSearch = async () => {
    searching?.abort(); searching = new AbortController()
    const current = searching
    matches = []; index = -1
    status.textContent = input.value ? 'Searching…' : ''
    if (!input.value || !terminal.wasmTerm) return
    try {
      const result = await searchTerminal(terminal.wasmTerm, input.value, { caseSensitive, signal: current.signal })
      if (current.signal.aborted) return
      matches = result.matches; truncated = result.truncated; showMatch(0)
    } catch (error) {
      if (!current.signal.aborted) { status.textContent = 'Search unavailable'; console.error('[terminal] search failed', error) }
    }
  }
  const scheduleSearch = () => {
    searching?.abort()
    clearTimeout(searchTimer)
    if (!find.hidden) searchTimer = setTimeout(() => { void runSearch() }, 120)
  }
  const openSearch = () => { find.hidden = false; onFontChange(); input.focus(); input.select(); void runSearch() }
  const closeSearch = () => { searching?.abort(); clearTimeout(searchTimer); find.hidden = true; terminal.clearSelection(); onFontChange(); terminal.focus() }
  const zoom = (delta: number | null) => {
    const size = delta === null ? 12 : Math.max(9, Math.min(28, Number(terminal.options.fontSize ?? 12) + delta))
    terminal.options.fontSize = size; save(FONT_KEY, String(size)); onFontChange()
  }
  const updateBottom = () => {
    if (terminal.viewportY === 0) unread = false
    action('bottom').hidden = terminal.viewportY === 0
    const label = unread ? '↓ New output' : '↓ Latest output'
    if (action('bottom').textContent !== label) action('bottom').textContent = label
  }
  const updateReader = () => {
    readerTimer = undefined
    const core = terminal.wasmTerm
    if (!core || !host.isConnected || !host.checkVisibility({ visibilityProperty: true }) || (reader.hidden && !announce)) return
    const history = core.getScrollbackLength(), lines: string[] = []
    const start = Math.max(0, history - Math.floor(terminal.viewportY))
    for (let row = start; row < Math.min(start + core.rows, history + core.rows); row++) lines.push(readTerminalTextRow(core, row).text.trimEnd())
    reader.textContent = lines.join('\n')
    // Announcements follow new output even when the visual viewport is in history.
    const liveLines = start === history ? lines : Array.from({ length: core.rows }, (_, row) => readTerminalTextRow(core, history + row).text.trimEnd())
    const text = liveLines.join('\n')
    if (announce && text !== previousText && text.trim()) {
      const entry = document.createElement('div')
      const old = previousText.split('\n')
      let overlap = Math.min(old.length, liveLines.length)
      while (overlap && old.slice(-overlap).join('\n') !== liveLines.slice(0, overlap).join('\n')) overlap--
      entry.textContent = liveLines.slice(overlap).join('\n').slice(-2000)
      if (entry.textContent) log.append(entry)
      while (log.childElementCount > 20) log.firstElementChild?.remove()
    }
    previousText = text
  }
  const scheduleReader = () => { if (readerTimer === undefined && (announce || !reader.hidden)) readerTimer = setTimeout(updateReader, 250) }
  const onOutput = terminal.onOutput(() => { if (terminal.viewportY > 0) unread = true; updateBottom(); scheduleSearch(); scheduleReader() })
  const onScroll = terminal.onScroll(() => { updateBottom(); scheduleReader() })
  const onResize = terminal.onResize(() => { scheduleSearch(); scheduleReader() })
  ui.addEventListener('click', event => {
    const name = (event.target as HTMLElement).closest<HTMLElement>('[data-action]')?.dataset.action
    switch (name) {
      case 'close': closeSearch(); break
      case 'next': showMatch(index + 1); break
      case 'previous': showMatch(index - 1); break
      case 'case': caseSensitive = !caseSensitive; action('case').setAttribute('aria-pressed', String(caseSensitive)); void runSearch(); break
      case 'bottom': terminal.scrollToBottom(); terminal.focus(); break
      case 'reader': reader.hidden = !reader.hidden; action('reader').setAttribute('aria-expanded', String(!reader.hidden)); updateReader(); if (!reader.hidden) reader.focus(); break
      case 'announce': announce = !announce; save(READER_KEY, String(announce)); action('announce').setAttribute('aria-pressed', String(announce)); updateReader(); break
    }
    // Keep search highlighting from the selection manager's outside-click reset.
    if (name) event.stopPropagation()
  }, { signal })
  input.addEventListener('input', scheduleSearch, { signal })
  host.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return
    const modifier = event.metaKey || (event.ctrlKey && event.shiftKey)
    if (modifier && !event.altKey && event.key.toLowerCase() === 'f') {
      event.preventDefault(); event.stopImmediatePropagation(); openSearch(); return
    }
    if (event.target === input && event.key === 'Enter') {
      event.preventDefault(); event.stopPropagation(); showMatch(index + (event.shiftKey ? -1 : 1)); return
    }
    if (ui.contains(event.target as Node) && event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); reader.hidden = true; action('reader').setAttribute('aria-expanded', 'false'); closeSearch(); return
    }
    if (modifier && !event.altKey && ['+', '=', '-', '0'].includes(event.key) && event.target === terminal.textarea) {
      event.preventDefault(); event.stopImmediatePropagation(); zoom(event.key === '0' ? null : event.key === '-' ? -1 : 1)
    }
  }, { capture: true, signal })
  updateBottom()
  return () => { abort.abort(); searching?.abort(); clearTimeout(searchTimer); clearTimeout(readerTimer); onOutput.dispose(); onScroll.dispose(); onResize.dispose(); ui.remove() }
}
