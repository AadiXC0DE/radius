import * as React from 'react'

import type {
  BrowserShellTerminalRunProjectScriptRequest,
  BrowserShellTerminalSnapshot,
  BrowserShellTerminalStartRequest,
} from '@shared/terminal/contracts'

import {
  DEFAULT_TERMINAL_COLS,
  DEFAULT_TERMINAL_ROWS,
  TERMINAL_BOTTOM_GUTTER_ROWS,
} from './terminal-constants'
import { buildRendererTerminalSessionKey } from './terminal-session-keys'
import {
  killTerminalSession,
  registerTerminalSessionOwner,
  setTerminalSessionTerminalId,
} from './terminal-session-lifecycle'
import {
  acquireRetainedTerminalView,
  applyRetainedViewSnapshot,
  buildTerminalViewRetainKey,
  getRetainedTerminalView,
  setRetainedTerminalTheme,
  type RetainedTerminalView,
  type TerminalDocumentTheme,
} from './terminal-view-retention'
import type { TerminalSize } from './terminal-types'

interface UseTerminalXtermViewsOptions {
  activeInstanceId: string
  allowHomeDirectory?: boolean
  /**
   * Owning browser tab; pty sessions die when their last owner tab
   * closes. Omitted only outside the browser shell (the standalone
   * newtab internal page), where tab handles are not observable and
   * sessions fall back to living until app quit.
   */
  browserTabId?: number
  conversationId: string
  isOpen: boolean
  onSnapshotChange?: (snapshot: BrowserShellTerminalSnapshot | null, instanceId: string) => void
  projectLabel?: string | null
  projectPath?: string | null
  /**
   * Namespace for retained xterm views, e.g. 'dock' or `popout:<tabId>`.
   * Distinct surfaces showing the same session each keep their own
   * xterm (they can be visible simultaneously in a split), but a
   * remounting surface reclaims its own retained view.
   */
  retentionScope: string
  scopeId: string
  initialCommand?: string | null
  automationContext?: BrowserShellTerminalStartRequest['automationContext']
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

/**
 * Binds terminal containers to retained xterm views. Views (and their
 * pty subscriptions) live in `terminal-view-retention` so unmounting -
 * which happens on every browser-tab switch - only detaches the DOM
 * host. Remounting reparents the same xterm: scrollback, scroll
 * position, and selection survive, and no replay is needed for a
 * still-running session.
 */
export function useTerminalXtermViews({
  activeInstanceId,
  allowHomeDirectory = false,
  browserTabId,
  conversationId,
  isOpen,
  onSnapshotChange,
  projectLabel,
  projectPath,
  retentionScope,
  scopeId,
  initialCommand,
  automationContext,
}: UseTerminalXtermViewsOptions) {
  const documentTheme = useDocumentTerminalTheme()
  const activeInstanceIdRef = React.useRef(activeInstanceId)
  const onSnapshotChangeRef = React.useRef(onSnapshotChange)
  const mountedContainersRef = React.useRef<Map<string, HTMLDivElement>>(new Map())
  const attachedRetainKeysRef = React.useRef<Map<string, string>>(new Map())
  const containerRefCallbacksRef = React.useRef<Map<string, (container: HTMLDivElement | null) => void>>(new Map())
  const resizePtyToFitRef = React.useRef<(instanceId: string) => TerminalSize>(() => ({
    cols: DEFAULT_TERMINAL_COLS,
    rows: DEFAULT_TERMINAL_ROWS,
  }))
  const startTerminalRef = React.useRef<(instanceId: string) => void>(() => {})
  const attachInstanceRef = React.useRef<(instanceId: string, container: HTMLDivElement) => void>(() => {})

  React.useEffect(() => {
    activeInstanceIdRef.current = activeInstanceId
  }, [activeInstanceId])

  React.useEffect(() => {
    onSnapshotChangeRef.current = onSnapshotChange
  }, [onSnapshotChange])

  React.useEffect(() => {
    setRetainedTerminalTheme(documentTheme)
  }, [documentTheme])

  const sessionKeyFor = React.useCallback((instanceId: string) =>
    buildRendererTerminalSessionKey({
      scopeId,
      conversationId,
      projectPath,
      terminalInstanceId: instanceId,
    }), [conversationId, projectPath, scopeId])

  const retainKeyFor = React.useCallback((instanceId: string) =>
    buildTerminalViewRetainKey(sessionKeyFor(instanceId), retentionScope), [retentionScope, sessionKeyFor])

  /** The view this hook last attached for the instance (keys may have moved on since). */
  const attachedViewFor = React.useCallback((instanceId: string): RetainedTerminalView | null => {
    const retainKey = attachedRetainKeysRef.current.get(instanceId)
    return retainKey ? getRetainedTerminalView(retainKey) : null
  }, [])

  const focusTerminalInstance = React.useCallback((instanceId = activeInstanceIdRef.current) => {
    attachedViewFor(instanceId)?.terminal.focus()
  }, [attachedViewFor])

  /** Paste text into the instance's xterm; rides the onData → pty write path. */
  const pasteIntoTerminalInstance = React.useCallback((instanceId: string, text: string) => {
    const view = attachedViewFor(instanceId)
    if (!view) return
    view.terminal.paste(text)
    view.terminal.focus()
  }, [attachedViewFor])

  const interruptTerminalInstance = React.useCallback((instanceId = activeInstanceIdRef.current) => {
    const view = attachedViewFor(instanceId)
    const terminalId = view?.snapshot?.id
    if (!terminalId) return

    focusTerminalInstance(instanceId)
    void window.browserShell.terminal.write({ terminalId, data: '\u0003' }).then((response) => {
      if (!response.success) view.terminal.writeln(`\r\n${response.error}`)
    })
  }, [attachedViewFor, focusTerminalInstance])

  const runProjectScriptInTerminal = React.useCallback(async (
    request: Omit<BrowserShellTerminalRunProjectScriptRequest, 'terminalId'>,
    instanceId = activeInstanceIdRef.current,
  ): Promise<void> => {
    startTerminalRef.current(instanceId)
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const view = attachedViewFor(instanceId)
      const terminalId = view?.snapshot?.id
      if (terminalId && view.snapshot?.state === 'running') {
        const response = await window.browserShell.terminal.runProjectScript({
          ...request,
          terminalId,
        })
        if (!response.success) {
          view.terminal.writeln(`\r\n${response.error}`)
          throw new Error(response.error)
        }
        if (response.snapshot) applyRetainedViewSnapshot(view, response.snapshot)
        view.terminal.focus()
        return
      }
      await new Promise((resolve) => window.setTimeout(resolve, 100))
    }
    throw new Error('Terminal did not become ready in time to run the project script.')
  }, [attachedViewFor])

  const resizePtyToFit = React.useCallback((instanceId = activeInstanceIdRef.current): TerminalSize => {
    const view = attachedViewFor(instanceId)
    if (!view || !view.host.isConnected) {
      return view?.lastSize ?? { cols: DEFAULT_TERMINAL_COLS, rows: DEFAULT_TERMINAL_ROWS }
    }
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
    const previous = view.lastSize
    view.lastSize = size

    const terminalId = view.snapshot?.id
    if (
      terminalId
      && (!previous || previous.cols !== size.cols || previous.rows !== size.rows)
    ) {
      void window.browserShell.terminal.resize({ terminalId, ...size }).then((response) => {
        if (!response.success) view.terminal.writeln(`\r\n${response.error}`)
      })
    }

    return size
  }, [attachedViewFor])
  resizePtyToFitRef.current = resizePtyToFit

  const startTerminal = React.useCallback((instanceId: string) => {
    const view = attachedViewFor(instanceId)
    const requestedProjectPath = projectPath?.trim() || null
    const canStartTerminal = Boolean(requestedProjectPath || allowHomeDirectory)
    if (!isOpen || !canStartTerminal || !view) return

    const sessionKey = sessionKeyFor(instanceId)
    const hasManagedOwner = browserTabId !== undefined
    if (hasManagedOwner) {
      registerTerminalSessionOwner(sessionKey, browserTabId, {
        conversationId,
        scopeId,
        projectPath: requestedProjectPath,
        terminalInstanceId: instanceId,
      })
    }
    if (
      view.startedSessionKey === sessionKey
      && view.snapshot
      && (view.snapshot.state === 'running' || view.snapshot.state === 'starting')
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
    applyRetainedViewSnapshot(view, null)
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
        ...(initialCommand?.trim() ? { initialCommand: initialCommand.trim() } : {}),
        ...(automationContext ? { automationContext } : {}),
      })
      .then((response) => {
        if (!response.success) {
          const currentView = getRetainedTerminalView(buildTerminalViewRetainKey(sessionKey, retentionScope))
          if (!currentView || currentView.startToken !== token) return
          applyRetainedViewSnapshot(currentView, null)
          currentView.terminal.writeln(`\r\n${response.error}`)
          return
        }

        if (hasManagedOwner && !setTerminalSessionTerminalId(sessionKey, response.snapshot.id)) {
          void window.browserShell.terminal.stop({ terminalId: response.snapshot.id })
          return
        }

        const currentView = getRetainedTerminalView(buildTerminalViewRetainKey(sessionKey, retentionScope))
        if (!currentView || currentView.startToken !== token) return

        currentView.startedSessionKey = sessionKey
        applyRetainedViewSnapshot(currentView, response.snapshot)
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
          onSnapshotChangeRef.current?.(next, instanceId)
          applyRetainedViewSnapshot(currentView, next)
        })

        void window.browserShell.terminal.resize({
          terminalId: response.snapshot.id,
          cols: size.cols,
          rows: size.rows,
        })
      })
      .catch((err) => {
        const currentView = getRetainedTerminalView(buildTerminalViewRetainKey(sessionKey, retentionScope))
        if (!currentView || currentView.startToken !== token) return
        applyRetainedViewSnapshot(currentView, null)
        currentView.terminal.writeln(`\r\n${err instanceof Error ? err.message : String(err)}`)
      })
  }, [
    allowHomeDirectory,
    automationContext,
    attachedViewFor,
    browserTabId,
    conversationId,
    focusTerminalInstance,
    isOpen,
    initialCommand,
    projectLabel,
    projectPath,
    resizePtyToFit,
    retentionScope,
    scopeId,
    sessionKeyFor,
  ])
  startTerminalRef.current = startTerminal

  const detachInstance = React.useCallback((instanceId: string) => {
    const retainKey = attachedRetainKeysRef.current.get(instanceId)
    attachedRetainKeysRef.current.delete(instanceId)
    if (!retainKey) return
    const view = getRetainedTerminalView(retainKey)
    if (!view) return
    view.resizeObserver?.disconnect()
    view.resizeObserver = null
    view.onSnapshotChanged = null
    view.host.remove()
  }, [])

  const attachInstance = React.useCallback((instanceId: string, container: HTMLDivElement) => {
    const retainKey = retainKeyFor(instanceId)
    const view = acquireRetainedTerminalView(retainKey, documentTheme)
    attachedRetainKeysRef.current.set(instanceId, retainKey)
    if (view.host.parentElement !== container) {
      container.appendChild(view.host)
    }
    if (!view.opened) {
      view.terminal.open(view.host)
      view.opened = true
    }
    view.onSnapshotChanged = (snapshot) => {
      onSnapshotChangeRef.current?.(snapshot, instanceId)
    }
    onSnapshotChangeRef.current?.(view.snapshot, instanceId)
    view.resizeObserver?.disconnect()
    const resizeObserver = new ResizeObserver(() => {
      resizePtyToFitRef.current(instanceId)
    })
    resizeObserver.observe(container)
    view.resizeObserver = resizeObserver
    resizePtyToFitRef.current(instanceId)
    startTerminalRef.current(instanceId)
  }, [documentTheme, retainKeyFor])
  attachInstanceRef.current = attachInstance

  // Conversation/project changes re-key the retained views while the
  // containers stay mounted (the dock is not keyed by project): move
  // each mounted container over to the view for the new key.
  React.useEffect(() => {
    for (const [instanceId, container] of mountedContainersRef.current) {
      if (attachedRetainKeysRef.current.get(instanceId) === retainKeyFor(instanceId)) continue
      detachInstance(instanceId)
      attachInstance(instanceId, container)
    }
  }, [attachInstance, detachInstance, retainKeyFor])

  const getTerminalContainerRef = React.useCallback((instanceId: string) => {
    const cached = containerRefCallbacksRef.current.get(instanceId)
    if (cached) return cached

    const callback = (container: HTMLDivElement | null) => {
      if (!container) {
        mountedContainersRef.current.delete(instanceId)
        detachInstance(instanceId)
        return
      }
      mountedContainersRef.current.set(instanceId, container)
      attachInstanceRef.current(instanceId, container)
    }

    containerRefCallbacksRef.current.set(instanceId, callback)
    return callback
  }, [detachInstance])

  /** Explicit terminal-tab close: stop the pty and drop all retained views for it. */
  const stopTerminalInstance = React.useCallback((instanceId: string) => {
    mountedContainersRef.current.delete(instanceId)
    containerRefCallbacksRef.current.delete(instanceId)
    attachedRetainKeysRef.current.delete(instanceId)
    killTerminalSession(sessionKeyFor(instanceId))
  }, [sessionKeyFor])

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

  return {
    getTerminalContainerRef,
    focusTerminalInstance,
    interruptTerminalInstance,
    pasteIntoTerminalInstance,
    runProjectScriptInTerminal,
    stopTerminalInstance,
  }
}
