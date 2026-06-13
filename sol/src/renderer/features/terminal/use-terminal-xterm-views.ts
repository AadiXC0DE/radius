import * as React from 'react'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import type { IDisposable, ITheme } from '@xterm/xterm'

import type { BrowserShellTerminalSnapshot } from '@shared/terminal/contracts'

import {
  DEFAULT_TERMINAL_COLS,
  DEFAULT_TERMINAL_ROWS,
  TERMINAL_BOTTOM_GUTTER_ROWS,
} from './terminal-constants'
import type { TerminalSize } from './terminal-types'

interface TerminalView {
  terminal: Terminal
  fitAddon: FitAddon
  inputDisposable: IDisposable
  resizeObserver: ResizeObserver
  offData: (() => void) | null
  offState: (() => void) | null
  startedSessionKey: string | null
  startToken: symbol | null
}

interface UseTerminalXtermViewsOptions {
  activeInstanceId: string
  allowHomeDirectory?: boolean
  conversationId: string
  isOpen: boolean
  onSnapshotChange?: (snapshot: BrowserShellTerminalSnapshot | null, instanceId: string) => void
  projectLabel?: string | null
  projectPath?: string | null
  scopeId: string
}

type TerminalDocumentTheme = 'light' | 'dark'

const XTERM_LIGHT_THEME: ITheme = {
  background: '#ffffff',
  black: '#24292f',
  blue: '#0969da',
  brightBlack: '#57606a',
  brightBlue: '#218bff',
  brightCyan: '#3192aa',
  brightGreen: '#1a7f37',
  brightMagenta: '#8250df',
  brightRed: '#cf222e',
  brightWhite: '#f6f8fa',
  brightYellow: '#9a6700',
  cursor: '#111827',
  cyan: '#1b7c83',
  foreground: '#24292f',
  green: '#116329',
  magenta: '#8250df',
  red: '#cf222e',
  selectionBackground: '#dbeafe',
  white: '#eaeef2',
  yellow: '#9a6700',
}

const XTERM_DARK_THEME: ITheme = {
  background: '#0a0a0a',
  black: '#1f2937',
  blue: '#60a5fa',
  brightBlack: '#6b7280',
  brightBlue: '#93c5fd',
  brightCyan: '#67e8f9',
  brightGreen: '#6ee7b7',
  brightMagenta: '#d8b4fe',
  brightRed: '#fca5a5',
  brightWhite: '#ffffff',
  brightYellow: '#fcd34d',
  cursor: '#f9fafb',
  cyan: '#22d3ee',
  foreground: '#e5e7eb',
  green: '#34d399',
  magenta: '#c084fc',
  red: '#f87171',
  selectionBackground: '#1d4ed8',
  white: '#e5e7eb',
  yellow: '#fbbf24',
}

function getXtermTheme(documentTheme: TerminalDocumentTheme): ITheme {
  return documentTheme === 'dark' ? XTERM_DARK_THEME : XTERM_LIGHT_THEME
}

function getDocumentTerminalTheme(): TerminalDocumentTheme {
  if (typeof document === 'undefined') return 'light'
  const root = document.documentElement
  return root.dataset.theme === 'dark' || root.classList.contains('dark') ? 'dark' : 'light'
}

function subscribeDocumentTerminalTheme(notify: () => void): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return () => {}
  const observer = new MutationObserver(notify)
  observer.observe(document.documentElement, {
    attributeFilter: ['class', 'data-theme'],
    attributes: true,
  })
  return () => observer.disconnect()
}

function useDocumentTerminalTheme(): TerminalDocumentTheme {
  return React.useSyncExternalStore(
    subscribeDocumentTerminalTheme,
    getDocumentTerminalTheme,
    () => 'light',
  )
}

function createXterm(documentTheme: TerminalDocumentTheme): Terminal {
  return new Terminal({
    allowProposedApi: false,
    convertEol: false,
    cursorBlink: true,
    cursorStyle: 'bar',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
    fontSize: 12,
    lineHeight: 1.35,
    rows: DEFAULT_TERMINAL_ROWS,
    scrollback: 5_000,
    tabStopWidth: 8,
    theme: getXtermTheme(documentTheme),
  })
}

export function useTerminalXtermViews({
  activeInstanceId,
  allowHomeDirectory = false,
  conversationId,
  isOpen,
  onSnapshotChange,
  projectLabel,
  projectPath,
  scopeId,
}: UseTerminalXtermViewsOptions) {
  const documentTheme = useDocumentTerminalTheme()
  const terminalViewsRef = React.useRef<Map<string, TerminalView>>(new Map())
  const snapshotsByInstanceRef = React.useRef<Map<string, BrowserShellTerminalSnapshot>>(new Map())
  const activeInstanceIdRef = React.useRef(activeInstanceId)
  const lastSizeByInstanceRef = React.useRef<Map<string, TerminalSize>>(new Map())
  const containerRefCallbacksRef = React.useRef<Map<string, (container: HTMLDivElement | null) => void>>(new Map())
  const writeErrorRef = React.useRef<(instanceId: string, message: string) => void>(() => {})
  const onSnapshotChangeRef = React.useRef(onSnapshotChange)
  const resizePtyToFitRef = React.useRef<(instanceId: string) => TerminalSize>(() => ({
    cols: DEFAULT_TERMINAL_COLS,
    rows: DEFAULT_TERMINAL_ROWS,
  }))
  const startTerminalRef = React.useRef<(instanceId: string) => void>(() => {})

  const focusTerminalInstance = React.useCallback((instanceId = activeInstanceIdRef.current) => {
    const view = terminalViewsRef.current.get(instanceId)
    if (!view) return
    view.terminal.focus()
  }, [])

  const writeTerminalData = React.useCallback((instanceId: string, data: string) => {
    const terminalId = snapshotsByInstanceRef.current.get(instanceId)?.id
    if (!terminalId) return
    void window.browserShell.terminal.write({ terminalId, data }).then((response) => {
      if (!response.success) writeErrorRef.current(instanceId, response.error)
    })
  }, [])

  React.useEffect(() => {
    activeInstanceIdRef.current = activeInstanceId
  }, [activeInstanceId])

  React.useEffect(() => {
    onSnapshotChangeRef.current = onSnapshotChange
  }, [onSnapshotChange])

  React.useEffect(() => {
    const theme = getXtermTheme(documentTheme)
    for (const view of terminalViewsRef.current.values()) {
      view.terminal.options.theme = theme
    }
  }, [documentTheme])

  const syncSnapshot = React.useCallback((
    next: BrowserShellTerminalSnapshot | null,
    instanceId = activeInstanceIdRef.current,
  ) => {
    if (next) {
      snapshotsByInstanceRef.current.set(instanceId, next)
    } else {
      snapshotsByInstanceRef.current.delete(instanceId)
    }
    onSnapshotChangeRef.current?.(next, instanceId)
  }, [])

  const writeError = React.useCallback((instanceId: string, message: string) => {
    terminalViewsRef.current.get(instanceId)?.terminal.writeln(`\r\n${message}`)
  }, [])
  writeErrorRef.current = writeError

  const resizePtyToFit = React.useCallback((instanceId = activeInstanceIdRef.current): TerminalSize => {
    const view = terminalViewsRef.current.get(instanceId)
    if (!view) return { cols: DEFAULT_TERMINAL_COLS, rows: DEFAULT_TERMINAL_ROWS }
    const { terminal, fitAddon } = view

    try {
      const proposedSize = fitAddon.proposeDimensions()
      if (!proposedSize) {
        return { cols: terminal.cols || DEFAULT_TERMINAL_COLS, rows: terminal.rows || DEFAULT_TERMINAL_ROWS }
      }
      terminal.resize(
        Math.max(20, proposedSize.cols),
        Math.max(4, proposedSize.rows - TERMINAL_BOTTOM_GUTTER_ROWS),
      )
    } catch {
      return { cols: terminal.cols || DEFAULT_TERMINAL_COLS, rows: terminal.rows || DEFAULT_TERMINAL_ROWS }
    }

    const size = {
      cols: Math.max(20, terminal.cols || DEFAULT_TERMINAL_COLS),
      rows: Math.max(4, terminal.rows || DEFAULT_TERMINAL_ROWS),
    }
    const previous = lastSizeByInstanceRef.current.get(instanceId)
    lastSizeByInstanceRef.current.set(instanceId, size)

    const terminalId = snapshotsByInstanceRef.current.get(instanceId)?.id
    if (
      terminalId
      && (!previous || previous.cols !== size.cols || previous.rows !== size.rows)
    ) {
      void window.browserShell.terminal.resize({ terminalId, ...size }).then((response) => {
        if (!response.success) writeError(instanceId, response.error)
      })
    }

    return size
  }, [writeError])
  resizePtyToFitRef.current = resizePtyToFit

  const startTerminal = React.useCallback((instanceId: string) => {
    const view = terminalViewsRef.current.get(instanceId)
    const requestedProjectPath = projectPath?.trim() || null
    const canStartTerminal = Boolean(requestedProjectPath || allowHomeDirectory)
    if (!isOpen || !canStartTerminal || !view) return

    const sessionKey = `${scopeId}:${conversationId}:${requestedProjectPath ?? 'home'}:${instanceId}`
    const snapshot = snapshotsByInstanceRef.current.get(instanceId)
    if (
      view.startedSessionKey === sessionKey
      && snapshot
      && (snapshot.state === 'running' || snapshot.state === 'starting')
    ) {
      resizePtyToFit(instanceId)
      if (activeInstanceIdRef.current === instanceId) focusTerminalInstance(instanceId)
      return
    }

    const token = Symbol(instanceId)
    view.startToken = token
    const size = resizePtyToFit(instanceId)
    view.offData?.()
    view.offData = null
    view.offState?.()
    view.offState = null
    view.startedSessionKey = null
    syncSnapshot(null, instanceId)
    view.terminal.reset()

    void window.browserShell.terminal
      .start({
        conversationId,
        scopeId,
        projectPath: requestedProjectPath,
        terminalInstanceId: instanceId,
        label: projectLabel ?? undefined,
        cols: size.cols,
        rows: size.rows,
      })
      .then((response) => {
        const currentView = terminalViewsRef.current.get(instanceId)
        if (!currentView || currentView.startToken !== token) return
        if (!response.success) {
          syncSnapshot(null, instanceId)
          writeError(instanceId, response.error)
          return
        }

        currentView.startedSessionKey = sessionKey
        syncSnapshot(response.snapshot, instanceId)
        currentView.terminal.reset()
        if (response.replayData) {
          currentView.terminal.write(response.replayData)
        }
        if (activeInstanceIdRef.current === instanceId) {
          focusTerminalInstance(instanceId)
        }

        currentView.offData?.()
        currentView.offState?.()
        currentView.offData = window.browserShell.terminal.onData(response.snapshot.id, (payload) => {
          currentView.terminal.write(payload.data)
        })
        currentView.offState = window.browserShell.terminal.onState(response.snapshot.id, (next) => {
          syncSnapshot(next, next.terminalInstanceId)
        })

        void window.browserShell.terminal.resize({
          terminalId: response.snapshot.id,
          cols: size.cols,
          rows: size.rows,
        })
      })
      .catch((err) => {
        const currentView = terminalViewsRef.current.get(instanceId)
        if (!currentView || currentView.startToken !== token) return
        syncSnapshot(null, instanceId)
        writeError(instanceId, err instanceof Error ? err.message : String(err))
      })
  }, [
    allowHomeDirectory,
    conversationId,
    focusTerminalInstance,
    isOpen,
    projectLabel,
    projectPath,
    resizePtyToFit,
    scopeId,
    syncSnapshot,
    writeError,
  ])
  startTerminalRef.current = startTerminal

  const disposeTerminalView = React.useCallback((instanceId: string) => {
    const view = terminalViewsRef.current.get(instanceId)
    if (!view) return
    view.resizeObserver.disconnect()
    view.inputDisposable.dispose()
    view.offData?.()
    view.offState?.()
    view.terminal.dispose()
    terminalViewsRef.current.delete(instanceId)
    lastSizeByInstanceRef.current.delete(instanceId)
    containerRefCallbacksRef.current.delete(instanceId)
  }, [])

  const getTerminalContainerRef = React.useCallback((instanceId: string) => {
    const cached = containerRefCallbacksRef.current.get(instanceId)
    if (cached) return cached

    const callback = (container: HTMLDivElement | null) => {
      if (!container) {
        disposeTerminalView(instanceId)
        return
      }
      if (terminalViewsRef.current.has(instanceId)) return

      const terminal = createXterm(documentTheme)
      const fitAddon = new FitAddon()
      terminal.loadAddon(fitAddon)
      terminal.open(container)
      terminal.attachCustomKeyEventHandler((event) => {
        if (event.type !== 'keydown') return true
        if (!event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return true
        if (event.key !== 'Backspace') return true
        event.preventDefault()
        writeTerminalData(instanceId, '\u0015')
        return false
      })

      const inputDisposable = terminal.onData((data) => {
        writeTerminalData(instanceId, data)
      })

      const resizeObserver = new ResizeObserver(() => {
        resizePtyToFitRef.current(instanceId)
      })
      resizeObserver.observe(container)

      terminalViewsRef.current.set(instanceId, {
        terminal,
        fitAddon,
        inputDisposable,
        resizeObserver,
        offData: null,
        offState: null,
        startedSessionKey: null,
        startToken: null,
      })
      resizePtyToFitRef.current(instanceId)
      startTerminalRef.current(instanceId)
    }

    containerRefCallbacksRef.current.set(instanceId, callback)
    return callback
  }, [disposeTerminalView, documentTheme, writeTerminalData])

  const stopTerminalInstance = React.useCallback((instanceId: string) => {
    const snapshot = snapshotsByInstanceRef.current.get(instanceId)
    if (!snapshot) return
    void window.browserShell.terminal.stop({ terminalId: snapshot.id })
    syncSnapshot(null, instanceId)
  }, [syncSnapshot])

  React.useEffect(() => {
    if (!isOpen) return
    window.setTimeout(() => {
      resizePtyToFit(activeInstanceId)
      focusTerminalInstance(activeInstanceId)
    }, 80)
  }, [activeInstanceId, focusTerminalInstance, isOpen, resizePtyToFit])

  React.useEffect(() => {
    startTerminal(activeInstanceId)
  }, [activeInstanceId, startTerminal])

  React.useEffect(() => () => {
    for (const instanceId of terminalViewsRef.current.keys()) {
      disposeTerminalView(instanceId)
    }
  }, [disposeTerminalView])

  return {
    getTerminalContainerRef,
    focusTerminalInstance,
    stopTerminalInstance,
  }
}
