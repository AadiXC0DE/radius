import React from 'react'
import { createRoot } from 'react-dom/client'
import { Terminal } from '@xterm/xterm'
import { useTerminalPageFocus } from '../../../src/renderer/features/terminal/use-terminal-page-focus'
import { useConsumeTerminalFocusIntent, useTerminalFocusIntent } from '../../../src/renderer/features/terminal/use-terminal-focus-intent'

declare global {
  interface Window {
    terminalProbe: { ready: boolean; data: string; focus: () => void }
  }
}

window.terminalProbe = { ready: false, data: '', focus() {} }

/** Real xterm + production input hooks, with a data sink instead of a user PTY. */
function TerminalPageProbe() {
  const container = React.useRef<HTMLDivElement>(null)
  const terminal = React.useRef<Terminal | null>(null)
  const intent = useTerminalFocusIntent()
  React.useLayoutEffect(() => {
    const view = new Terminal({ cols: 50, rows: 15 })
    view.open(container.current!)
    terminal.current = view
    const data = view.onData(value => { window.terminalProbe.data += value })
    window.terminalProbe.ready = true
    return () => { data.dispose(); view.dispose(); terminal.current = null }
  }, [])
  useTerminalPageFocus({ enabled: true, requestFocus: intent.requestTerminalFocus, cancelFocus: intent.cancelTerminalFocus })
  const focus = React.useCallback(() => {
    terminal.current?.focus()
    return document.activeElement === terminal.current?.textarea
  }, [])
  useConsumeTerminalFocusIntent({ focus, ready: true, focusRequestId: intent.terminalFocusRequestId })
  React.useLayoutEffect(() => { window.terminalProbe.focus = intent.requestTerminalFocus }, [intent.requestTerminalFocus])
  return <div ref={container} onFocusCapture={intent.requestTerminalFocus} />
}

createRoot(document.getElementById('root')!).render(<TerminalPageProbe />)
