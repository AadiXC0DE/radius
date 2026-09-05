import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react'

import type {
  BrowserShortcutId,
  BrowserShortcutTriggerEvent,
} from '@shared/shortcuts/contracts'
import { recordBenchmarkSample } from '@renderer/features/tabs/lib/benchmark-diagnostics'
import {
  ensureKeybindingsSubscription,
  findWebsiteShortcutEntry,
  WEBSITE_KEYBINDING_EVENT,
  type WebsiteKeybindingEventDetail,
} from '@renderer/lib/shortcuts/keybindings-state'
import {
  logShortcutDebug,
  shouldLogShortcutAcceleratorDebug,
  shouldLogShortcutDebug,
} from '@renderer/lib/shortcuts/shortcut-debug'

// One-shop registry for renderer-side shortcut handlers.
//
// Why a single listener instead of N hooks?
//   The previous `useBrowserShortcut` attached its own `ipcRenderer.on`
//   per call site. Every shortcut press fanned out to every listener
//   (each filtering by id), so dispatch was O(N) in the number of
//   registered shortcuts and the IPC listener was re-attached every
//   time the dependency changed. With ~20 shortcuts this scales fine
//   in absolute terms but it's not the architecture you want long-
//   term, and it makes "where is this shortcut handled?" harder to
//   answer.
//
//   The provider owns ONE IPC listener for the lifetime of the React
//   tree and dispatches via an O(1) map lookup into a mutable refs
//   container. Features still co-locate their handlers via
//   `useBrowserShortcut(id, fn)` — the hook just wires into the ref.

type Handler = () => void
type HandlersMap = Partial<Record<BrowserShortcutId, Handler>>

export const BROWSER_SHORTCUT_UNHANDLED_EVENT = 'browser-shell:shortcut:unhandled'
export type BrowserShortcutUnhandledEventDetail = BrowserShortcutTriggerEvent

interface ShortcutRegistry {
  /** Latest declarative handlers passed to the provider as `handlers`. */
  declarative: React.MutableRefObject<HandlersMap>
  /** Imperatively-registered handlers from `useBrowserShortcut`. */
  imperative: React.MutableRefObject<HandlersMap>
}

const ShortcutRegistryContext = createContext<ShortcutRegistry | null>(null)
const RADIUS_FIRST_WEBSITE_FALLBACK_DELAY_MS = 50
const RECENT_MAIN_SHORTCUT_DEDUP_MS = 250

interface BrowserShortcutsProviderProps {
  /**
   * Map of shortcut id → handler. Re-rendered freely; the provider
   * keeps a ref to the latest map so the IPC listener never has to
   * re-attach.
   */
  handlers?: HandlersMap
  children: React.ReactNode
}

export function BrowserShortcutsProvider({
  handlers,
  children,
}: BrowserShortcutsProviderProps) {
  const declarativeRef = useRef<HandlersMap>(handlers ?? {})
  declarativeRef.current = handlers ?? {}
  const imperativeRef = useRef<HandlersMap>({})
  const recentMainShortcutAtRef = useRef<Partial<Record<BrowserShortcutId, number>>>({})

  const registry = useMemo<ShortcutRegistry>(
    () => ({ declarative: declarativeRef, imperative: imperativeRef }),
    [],
  )

  useEffect(() => {
    ensureKeybindingsSubscription()
  }, [])

  useEffect(() => {
    const unsubscribe = window.browserShell.onBrowserShortcut((event) => {
      // Imperative handlers (from `useBrowserShortcut`) win because
      // features that explicitly register a handler in-component are
      // typically more specific than the app-level declarative map
      // (e.g. tabs context owns `tabs.new`; if App.tsx ever passed a
      // top-level fallback, it should still defer to the feature).
      const handler =
        imperativeRef.current[event.id] ?? declarativeRef.current[event.id]
      if (shouldLogShortcutDebug(event.id)) {
        logShortcutDebug('provider.shortcut.received', {
          id: event.id,
          hasImperative: Boolean(imperativeRef.current[event.id]),
          hasDeclarative: Boolean(declarativeRef.current[event.id]),
          hasHandler: Boolean(handler),
        })
      }
      if (!handler) {
        window.dispatchEvent(new CustomEvent<BrowserShortcutUnhandledEventDetail>(
          BROWSER_SHORTCUT_UNHANDLED_EVENT,
          { detail: event },
        ))
        return
      }
      try {
        if (shouldLogShortcutDebug(event.id)) {
          logShortcutDebug('provider.shortcut.invoke', { id: event.id })
        }
        recentMainShortcutAtRef.current[event.id] = window.performance.now()
        if (event.id === 'sidebar.toggle') {
          recordBenchmarkSample('sidebarToggle.shortcutDelivery', Math.max(
            0,
            Date.now() - (event.dispatchedAtEpochMs ?? Date.now()),
          ), { route: 'main' })
        }
        handler()
        if (shouldLogShortcutDebug(event.id)) {
          logShortcutDebug('provider.shortcut.done', { id: event.id })
        }
      } catch (error) {
        if (shouldLogShortcutDebug(event.id)) {
          logShortcutDebug('provider.shortcut.error', {
            id: event.id,
            error: error instanceof Error ? error.message : String(error),
          })
        }
        console.error(
          `[browser-shortcuts] handler for "${event.id}" threw`,
          error,
        )
      }
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<WebsiteKeybindingEventDetail>).detail
      if (!detail?.accelerator) return
      const entry = findWebsiteShortcutEntry(detail.accelerator)
      if (shouldLogShortcutDebug(entry?.id) || shouldLogShortcutAcceleratorDebug(detail.accelerator)) {
        logShortcutDebug('provider.website-keybinding', {
          accelerator: detail.accelerator,
          defaultPrevented: detail.defaultPrevented,
          entryId: entry?.id ?? null,
          conflictPolicy: entry?.conflictPolicy ?? null,
        })
      }
      if (!entry) return
      const action =
        imperativeRef.current[entry.id] ?? declarativeRef.current[entry.id]
      if (!action) return

      const invokeWebsiteAction = (stage: string) => {
        try {
          if (shouldLogShortcutDebug(entry.id)) {
            logShortcutDebug(stage, { id: entry.id, accelerator: detail.accelerator })
          }
          action()
        } catch (error) {
          if (shouldLogShortcutDebug(entry.id)) {
            logShortcutDebug('provider.website-keybinding.error', {
              id: entry.id,
              accelerator: detail.accelerator,
              error: error instanceof Error ? error.message : String(error),
            })
          }
          console.error(
            `[browser-shortcuts] website keybinding handler for "${entry.id}" threw`,
            error,
          )
        }
      }

      if (entry.conflictPolicy === 'radius-first') {
        const receivedAtMs = window.performance.now()
        window.setTimeout(() => {
          const recentAt = recentMainShortcutAtRef.current[entry.id] ?? -Infinity
          const elapsedMs = window.performance.now() - recentAt
          if (elapsedMs >= 0 && elapsedMs < RECENT_MAIN_SHORTCUT_DEDUP_MS) {
            if (shouldLogShortcutDebug(entry.id)) {
              logShortcutDebug('provider.website-keybinding.skip-recent-main', {
                id: entry.id,
                accelerator: detail.accelerator,
                elapsedMs: Math.round(elapsedMs),
              })
            }
            return
          }
          if (entry.id === 'sidebar.toggle') {
            recordBenchmarkSample(
              'sidebarToggle.shortcutDelivery',
              window.performance.now() - receivedAtMs,
              { route: 'website-fallback' },
            )
          }
          invokeWebsiteAction('provider.website-keybinding.radius-first-fallback')
        }, RADIUS_FIRST_WEBSITE_FALLBACK_DELAY_MS)
        return
      }

      if (detail.defaultPrevented && entry.conflictPolicy === 'website-first') {
        return
      }

      if (detail.defaultPrevented && entry.conflictPolicy === 'prompt-after-website') {
        const shouldUseRadius = window.confirm(
          `This website used ${entry.display ?? 'this shortcut'} before Radius could run ${entry.label}.\n\nOK: Use Radius First from now on.\nCancel: Use Website First from now on.`,
        )
        void window.browserShell.setKeybindingConflictPolicy(
          entry.id,
          shouldUseRadius ? 'radius-first' : 'website-first',
        )
        if (!shouldUseRadius) return
      }

      invokeWebsiteAction('provider.website-keybinding.invoke')
    }
    window.addEventListener(WEBSITE_KEYBINDING_EVENT, handler)
    return () => {
      window.removeEventListener(WEBSITE_KEYBINDING_EVENT, handler)
    }
  }, [])

  return (
    <ShortcutRegistryContext.Provider value={registry}>
      {children}
    </ShortcutRegistryContext.Provider>
  )
}

export function useShortcutRegistry(): ShortcutRegistry {
  const registry = useContext(ShortcutRegistryContext)
  if (!registry) {
    throw new Error(
      'useShortcutRegistry must be used inside <BrowserShortcutsProvider>',
    )
  }
  return registry
}

/**
 * Subscribe a handler to a typed browser-action shortcut from the
 * feature that owns the action. Wires into the nearest provider's
 * imperative ref — no IPC listener is attached per call site.
 *
 * Re-renders update the latest handler ref so the closure can read
 * fresh props/state without re-mounting the subscription.
 */
export function useBrowserShortcut(
  id: BrowserShortcutId,
  handler: Handler,
): void {
  const registry = useShortcutRegistry()
  const handlerRef = useRef(handler)
  handlerRef.current = handler

  // Stable wrapper so the slot in the imperative map is the same
  // function reference for the lifetime of the subscription. This
  // matters when two components register the same id by accident:
  // unmounting one shouldn't blow away the other.
  const wrapped = useCallback(() => handlerRef.current(), [])

  useEffect(() => {
    const map = registry.imperative.current
    const existing = map[id]
    if (existing && existing !== wrapped) {
      console.warn(
        `[browser-shortcuts] "${id}" already has a handler — overwriting. ` +
          'Two components are racing to own the same shortcut.',
      )
    }
    map[id] = wrapped
    return () => {
      // Only clear if the slot is still the one we installed. Avoids
      // a teardown clobbering a successor that registered between
      // re-renders.
      if (map[id] === wrapped) delete map[id]
    }
  }, [id, registry, wrapped])
}

export function useRunBrowserShortcut(): (id: BrowserShortcutId) => void {
  const registry = useShortcutRegistry()

  return useCallback((id: BrowserShortcutId) => {
    const handler =
      registry.imperative.current[id] ?? registry.declarative.current[id]
    handler?.()
  }, [registry])
}
