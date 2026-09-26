import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react'

import type { BrowserShortcutId } from '@shared/shortcuts/contracts'
import {
  rendererBrowserShortcutRegistry,
  type BrowserShortcutHandler,
  type RendererBrowserShortcutRegistry,
} from './renderer-browser-shortcut-registry'
import { ensureWindowRendererBrowserShortcutTransport } from './renderer-browser-shortcut-transport'

export {
  BROWSER_SHORTCUT_UNHANDLED_EVENT,
  type BrowserShortcutUnhandledEventDetail,
} from './renderer-browser-shortcut-transport'

type HandlersMap = Partial<Record<BrowserShortcutId, BrowserShortcutHandler>>

const ShortcutRegistryContext = createContext<RendererBrowserShortcutRegistry | null>(null)

interface BrowserShortcutsProviderProps {
  /** App-level fallbacks. Feature and native application services take precedence. */
  handlers?: HandlersMap
  children: React.ReactNode
}

/**
 * Temporary React registration adapter.
 *
 * The window-lifetime IPC and website-keybinding transport is owned by
 * RendererBrowserShortcutTransport and starts before the host React root.
 * This provider only contributes handlers that still live in React.
 */
export function BrowserShortcutsProvider({
  handlers,
  children,
}: BrowserShortcutsProviderProps) {
  const declarativeOwner = useMemo(() => ({}), [])

  useEffect(() => {
    // Internal Chromium-backed pages also use this adapter but do not run the
    // host native-shell bootstrap. Starting the singleton is idempotent and
    // does not make React its lifecycle owner.
    ensureWindowRendererBrowserShortcutTransport()
  }, [])

  useEffect(() => {
    const releases: Array<() => void> = []
    for (const id of Object.keys(handlers ?? {}) as BrowserShortcutId[]) {
      const handler = handlers?.[id]
      if (!handler) continue
      releases.push(rendererBrowserShortcutRegistry.register(
        id,
        declarativeOwner,
        handler,
        'declarative',
      ))
    }
    return () => {
      for (const release of releases) release()
    }
  }, [declarativeOwner, handlers])

  return (
    <ShortcutRegistryContext.Provider value={rendererBrowserShortcutRegistry}>
      {children}
    </ShortcutRegistryContext.Provider>
  )
}

export function useShortcutRegistry(): RendererBrowserShortcutRegistry {
  return useContext(ShortcutRegistryContext) ?? rendererBrowserShortcutRegistry
}

/**
 * Register a React-owned compatibility handler with the window registry.
 * Native application services have higher priority and can supersede it
 * without depending on React mount order.
 */
export function useBrowserShortcut(
  id: BrowserShortcutId,
  handler: BrowserShortcutHandler,
): void {
  const compatibilityRegistry = useContext(ShortcutRegistryContext)
  const handlerRef = useRef(handler)
  handlerRef.current = handler
  const owner = useMemo(() => ({}), [])
  const wrapped = useCallback(() => handlerRef.current(), [])

  useEffect(() => {
    if (!compatibilityRegistry) return
    return compatibilityRegistry.register(id, owner, wrapped, 'feature')
  }, [compatibilityRegistry, id, owner, wrapped])
}

export function useRunBrowserShortcut(): (id: BrowserShortcutId) => void {
  const registry = useShortcutRegistry()
  return useCallback((id: BrowserShortcutId) => {
    registry.get(id)?.()
  }, [registry])
}
