import { FitAddon, Terminal } from '@inspector/ghostty-terminal'
import { loadTerminalEngine } from './terminal-engine'
import { TERMINAL_BOTTOM_GUTTER_ROWS } from './terminal-constants'
import { createTerminalPresentationOptions, type TerminalDocumentTheme } from './terminal-presentation'

// A fixed tutorial transcript, never a command, URL, user path or shell output.
export const PASSIVE_NUX_TERMINAL_PROMPT = '\x1b[32mradius\x1b[0m % '

export function passiveNuxTerminalAppearance(document: Document): TerminalDocumentTheme {
  return document.documentElement.dataset.radiusTheme === 'dark' ? 'dark' : 'light'
}

/** Real parser + canvas renderer, deliberately independent of session/IPC hooks.
 * The native host owns navigation and input denial. No application events,
 * preferences, retained-session registry or terminal service are installed here.
 */
export async function mountPassiveNuxTerminal(container: HTMLElement, appearance: TerminalDocumentTheme) {
  const document = container.ownerDocument
  const state = (value: 'loading' | 'ready' | 'error') => {
    document.documentElement.dataset.nuxTerminalState = value
    document.documentElement.dataset.radiusTerminalReady = String(value === 'ready')
    document.title = value === 'ready' ? 'RadiusTerminalReady' : value === 'error' ? 'RadiusTerminalFailed' : 'RadiusTerminalLoading'
  }
  state('loading')
  let terminal: Terminal | undefined
  let observer: ResizeObserver | undefined
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    observer?.disconnect()
    terminal?.dispose()
    container.replaceChildren()
  }
  try {
    const engine = await loadTerminalEngine()
    terminal = new Terminal({
      ...createTerminalPresentationOptions(appearance),
      ghostty: engine.ghostty,
      disableStdin: true,
      // A passive snapshot must not blink or acquire keyboard focus.
      cursorBlink: false,
    })
    const view = terminal
    const fitAddon = new FitAddon()
    view.loadAddon(fitAddon)
    container.style.backgroundColor = view.options.theme.background ?? ''
    document.body.style.backgroundColor = container.style.backgroundColor
    container.setAttribute('inert', '')
    container.style.pointerEvents = 'none'
    view.open(container)
    container.setAttribute('contenteditable', 'false')
    container.tabIndex = -1
    container.setAttribute('role', 'img')
    container.setAttribute('aria-label', 'Radius project terminal. No shell is running.')
    if (view.textarea) {
      view.textarea.disabled = true
      view.textarea.tabIndex = -1
      view.textarea.setAttribute('aria-hidden', 'true')
    }
    const draw = () => {
      if (!view.renderer || !view.wasmTerm) throw new Error('Terminal canvas unavailable')
      // Use the production canvas renderer directly: readiness means a real
      // completed draw, including when a native host has not revealed the page.
      view.renderer.render(view.wasmTerm, true, 0, view, 0)
      state('ready')
    }
    const fit = () => {
      if (disposed) return
      const size = fitAddon.proposeDimensions()
      if (!size) return
      view.resize(Math.max(20, size.cols), Math.max(4, size.rows - TERMINAL_BOTTOM_GUTTER_ROWS))
      container.dataset.terminalColumns = String(view.cols)
      container.dataset.terminalRows = String(view.rows)
      draw()
    }
    view.write(PASSIVE_NUX_TERMINAL_PROMPT)
    fit()
    observer = new ResizeObserver(fit)
    observer.observe(container)
    container.dataset.terminalEngine = engine.evidence.engine
    container.dataset.terminalRenderer = engine.evidence.renderer
    container.dataset.terminalEngineSelfTest = String(engine.evidence.selfTestPassed)
    container.dataset.terminalAppearance = appearance
    return { terminal: view, fit, dispose }
  } catch (error) {
    dispose()
    container.textContent = 'Terminal preview unavailable.'
    container.setAttribute('role', 'status')
    state('error')
    throw error
  }
}
