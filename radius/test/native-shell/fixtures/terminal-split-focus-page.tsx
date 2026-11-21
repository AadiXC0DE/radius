import React from 'react'
import { createRoot } from 'react-dom/client'
import { type Terminal } from '@inspector/ghostty-terminal'
import { loadTerminalEngine } from '../../../src/renderer/features/terminal/terminal-engine'
import { getGhosttyTheme } from '../../../src/renderer/features/terminal/terminal-presentation'
import {
  acquireRetainedTerminalView, disposeRetainedTerminalView, setRetainedTerminalTheme, openRetainedTerminalView,
} from '../../../src/renderer/features/terminal/terminal-view-retention'
import { useTerminalPageFocus } from '../../../src/renderer/features/terminal/use-terminal-page-focus'
import { useConsumeTerminalFocusIntent, useTerminalFocusIntent } from '../../../src/renderer/features/terminal/use-terminal-focus-intent'

declare global {
  interface Window {
    terminalProbe: { ready: boolean; data: string; focus: () => void; checkRetention?: () => Record<string, unknown> }
  }
}

window.terminalProbe = { ready: false, data: '', focus() {} }

/** Real Ghostty + production input hooks, with a data sink instead of a user PTY. */
function TerminalPageProbe() {
  const container = React.useRef<HTMLDivElement>(null)
  const terminal = React.useRef<Terminal | null>(null)
  const intent = useTerminalFocusIntent()
  React.useLayoutEffect(() => {
    const retained = acquireRetainedTerminalView('fixture:shared::dock')
    const view = retained.terminal
    container.current!.appendChild(retained.host)
    openRetainedTerminalView(retained, () => {})
    view.resize(50, 15)
    terminal.current = view
    const data = view.onData(value => { window.terminalProbe.data += value })
    window.terminalProbe.checkRetention = () => {
      view.reset()
      view.write('SELECT_ME')
      view.select(0, 0, 9)
      const selection = view.getSelection()
      // Exercise copy routing without changing the user's system clipboard.
      const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
      let copiedText = ''
      Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{
        writeText: async (text: string) => { copiedText = text },
      }})
      try {
        view.textarea!.dispatchEvent(new KeyboardEvent('keydown', {bubbles:true, cancelable:true, metaKey:true, key:'c', code:'KeyC'}))
      } finally {
        if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor)
        else Reflect.deleteProperty(navigator, 'clipboard')
      }
      const copyPreserved = copiedText === 'SELECT_ME'
      retained.host.remove()
      view.write('\r\nbackground output')
      const reacquired = acquireRetainedTerminalView('fixture:shared::dock')
      container.current!.appendChild(reacquired.host)
      const sameView = reacquired === retained && reacquired.terminal === view
      const selectionSurvived = view.getSelection() === selection && selection === 'SELECT_ME'
      const core = view.wasmTerm
      setRetainedTerminalTheme('dark')
      const expectedBackground = getGhosttyTheme('dark').background
      view.wasmTerm!.update()
      const background = view.wasmTerm!.getColors().background
      const themePreservedState = view.wasmTerm === core && view.getSelection() === selection
        && [background.r, background.g, background.b].every((channel, index) =>
          channel === Number.parseInt(expectedBackground.slice(1 + index * 2, 3 + index * 2), 16))
      view.write(Array.from({ length: 150 }, (_, i) => `\r\nline ${i}`).join(''))
      view.scrollToTop()
      const beforeScroll = view.buffer.active.viewportY
      retained.host.remove()
      view.write('\r\nstill streaming while detached')
      container.current!.appendChild(retained.host)
      const scrollPreserved = view.buffer.active.viewportY === beforeScroll
      for (let i = 0; i < 10; i++) view.reset()
      view.write('\x1b[?2004h')
      window.terminalProbe.data = ''
      const clipboard = new DataTransfer()
      clipboard.setData('text/plain', 'pasted\ntext')
      view.textarea!.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }))
      const pasted = window.terminalProbe.data
      window.terminalProbe.data = ''
      view.textarea!.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
      view.textarea!.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '日本語' }))
      const composed = window.terminalProbe.data
      window.terminalProbe.data = ''
      view.write('\x1b[?1000h\x1b[?1006h')
      const canvas = retained.host.querySelector('canvas')!
      const bounds = canvas.getBoundingClientRect()
      canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true,
        button: 0, buttons: 1, clientX: bounds.left + 5, clientY: bounds.top + 5 }))
      canvas.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true,
        button: 0, buttons: 0, clientX: bounds.left + 5, clientY: bounds.top + 5 }))
      const mouse = window.terminalProbe.data
      view.reset()
      view.write('Ghostty visible canvas')
      const dimensions = view.renderer!.getMetrics()
      const canvasScaled = canvas.width === Math.floor(dimensions.width * view.cols * devicePixelRatio)
      const transient = acquireRetainedTerminalView('fixture:disposable::dock')
      container.current!.appendChild(transient.host)
      transient.terminal.open(transient.screen)
      disposeRetainedTerminalView(transient.retainKey)
      const afterDisposeWheel = new WheelEvent('wheel', {bubbles:true, cancelable:true, deltaY:100})
      const afterDisposeInput = new InputEvent('beforeinput', {bubbles:true, cancelable:true, inputType:'insertText', data:'x'})
      transient.host.dispatchEvent(afterDisposeWheel)
      transient.host.dispatchEvent(afterDisposeInput)
      const disposedWithoutHandlers = !afterDisposeWheel.defaultPrevented && !afterDisposeInput.defaultPrevented
        && transient.terminal.wasmTerm === undefined
      window.terminalProbe.data = ''
      return { sameView, selectionSurvived, copyPreserved, themePreservedState, scrollPreserved, pasted, composed, mouse,
        canvasScaled, disposedWithoutHandlers, engine: retained.host.dataset.terminalEngine, noXterm: !document.querySelector('.xterm') }
    }
    window.terminalProbe.ready = true
    return () => { data.dispose(); disposeRetainedTerminalView(retained.retainKey); terminal.current = null }
  }, [])
  useTerminalPageFocus({ enabled: true, requestFocus: intent.requestTerminalFocus, cancelFocus: intent.cancelTerminalFocus })
  const focus = React.useCallback(() => {
    terminal.current?.focus()
    return document.activeElement === terminal.current?.textarea
  }, [])
  useConsumeTerminalFocusIntent({ focus, ready: true, focusRequestId: intent.terminalFocusRequestId })
  React.useLayoutEffect(() => { window.terminalProbe.focus = intent.requestTerminalFocus }, [intent.requestTerminalFocus])
  return <div ref={container} onFocusCapture={event => {
    if (!(event.target as Element).closest('[data-terminal-controls]')) intent.requestTerminalFocus()
  }} />
}

void loadTerminalEngine().then(() => createRoot(document.getElementById('root')!).render(<TerminalPageProbe />))
