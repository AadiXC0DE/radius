import { app, BrowserWindow, globalShortcut } from 'electron'
import { recordMainFocusDebug } from '@main/lib/focus-debug-log'
import {
  BROWSER_SHORTCUT_TRIGGER_CHANNEL,
  getShortcut,
  isShortcutEnabledOnPlatform,
  type BrowserShortcutId,
  type BrowserShortcutSnapshotEntry,
  type BrowserShortcutTriggerEvent,
} from '@shared/shortcuts/contracts'
import {
  findHostBrowserShellWindow,
  getFocusedBrowserShellWindow,
} from '@main/lib/browser-shell-windows'
import {
  getActiveNativeBrowserSurfaceForWindow,
  getActiveNativeBrowserSurfaceOwnerWindow,
  isNativeBrowserSurfaceKeyboardScopeActive,
  type ActiveNativeBrowserSurface,
} from '@main/features/browser-surfaces/native-surface-coordinator'
import { applyNativeSurfaceShortcutPolicy } from '@main/features/browser-surfaces/native-surface-shortcut-policy'
import { logShortcutDebug, shouldLogShortcutDebug } from '@main/lib/shortcut-debug'
import {
  SIDEBAR_DRAG_DEBUG_MARKER_CHANNEL,
  type SidebarDragDebugMarkerEvent,
} from '@shared/tabs/sidebar-drag-debug'
import {
  clearShortcutRegistrationStatuses,
  getEffectiveShortcutEntries,
  onKeybindingsChanged,
  setShortcutRegistrationStatus,
} from '@main/lib/keybindings/keybindings-store'

// Browser-action shortcuts (new tab, reload, navigation, profile
// switching, ...) that need to fire even when an embedded
// compositor-native <contentview> has focus. Renderer keydown
// listeners and `before-input-event` cannot see those keys, so we
// register every entry from `BROWSER_SHORTCUTS` with `globalShortcut`
// while a browser-shell window is focused.
//
// On fire we branch on the entry's `target`:
//   - `'renderer'` — send a typed IPC message to the focused host
//     renderer; the renderer's `<BrowserShortcutsProvider>` looks up
//     the matching handler in O(1).
//   - `'main'` — call the registered main-process callback directly.
//     Used for window-level actions that do not need renderer state.
//
// Mirrors the shape of the existing `Ctrl+Tab` registration in
// `tab-switcher.ts`. The tab switcher stays separate because it has
// commit/cancel semantics on Control key-up; everything else is a
// simple fire-and-forget action and lives in the registry.

export type BrowserShortcutMainHandlers = Partial<
  Record<BrowserShortcutId, (options: BrowserShortcutDispatchOptions) => void>
>

export interface BrowserShortcutDispatchOptions {
  allowVisibleFallback?: boolean
  source?: 'keyboard' | 'menu'
  targetWindow?: BrowserWindow
}

interface ShortcutRegistrationAttemptStatus {
  registered: boolean
  unavailable?: boolean
  error?: string
}

export interface ExtensionCommandShortcut {
  accelerator: string
  extensionId: string
  extensionName?: string
  commandName: string
  profilePartition?: string
  tabId?: number
}

export interface ExtensionCommandShortcutProvider {
  list: () => ExtensionCommandShortcut[]
  execute: (shortcut: ExtensionCommandShortcut) => void
}
let installed = false
let mainHandlersRef: BrowserShortcutMainHandlers = {}
let extensionCommandShortcutProvider: ExtensionCommandShortcutProvider | null = null
let unsubscribeKeybindingsChanged: (() => void) | null = null
const registeredAccelerators = new Map<string, BrowserShortcutId>()
const registeredExtensionAccelerators = new Set<string>()
const CHAT_PANEL_ESCAPE_ACCELERATOR = 'Esc'
const TERMINAL_TOGGLE_MAC_ALIAS_ACCELERATOR = 'Command+J'
const SIDEBAR_DRAG_DEBUG_MARKER_ACCELERATOR = 'CommandOrControl+A'
let chatPanelEscapeShortcutActive = false
let chatPanelEscapeShortcutRegistered = false
let terminalToggleMacAliasRegistered = false
let sidebarDragDebugMarkerShortcutRegistered = false
// Electron throws a synchronous `TypeError` when an accelerator string
// cannot be converted (e.g. a Chrome `commands` token like `Alt+Period`
// that slipped through translation, or a malformed custom keybinding).
// These wrappers keep one bad accelerator from escaping as an uncaught
// exception on hot paths like the `browser-window-focus` listener and
// taking down the whole main process.
function safeIsRegistered(accelerator: string): boolean {
  try {
    return globalShortcut.isRegistered(accelerator)
  } catch (error) {
    console.error(
      `[browser-shortcuts] isRegistered("${accelerator}") threw`,
      error,
    )
    return false
  }
}

function safeUnregister(accelerator: string): void {
  try {
    if (globalShortcut.isRegistered(accelerator)) {
      globalShortcut.unregister(accelerator)
    }
  } catch (error) {
    console.error(
      `[browser-shortcuts] unregister("${accelerator}") threw`,
      error,
    )
  }
}

function getBrowserShortcutKeyboardScopeWindow(): BrowserWindow | null {
  return getFocusedBrowserShellWindow() ??
    (isNativeBrowserSurfaceKeyboardScopeActive()
      ? getActiveNativeBrowserSurfaceOwnerWindow()
      : null)
}

function getActiveShortcutSurface(): ActiveNativeBrowserSurface | null {
  const owner = getBrowserShortcutKeyboardScopeWindow()
  return owner ? getActiveNativeBrowserSurfaceForWindow(owner.id) : null
}

function dispatchShortcut(
  id: BrowserShortcutId,
  options: BrowserShortcutDispatchOptions = {},
): void {
  const shortcut = getShortcut(id)
  const platformEnabled = shortcut ? isShortcutEnabledOnPlatform(shortcut) : false
  if (shortcut) recordMainFocusDebug('shortcut.dispatch', { id, source: options.source ?? 'menu', platformEnabled })
  if (shouldLogShortcutDebug(id)) {
    logShortcutDebug('dispatchShortcut.enter', {
      id,
      shortcutFound: Boolean(shortcut),
      platformEnabled,
      target: shortcut?.target ?? 'renderer',
    })
  }
  if (!shortcut || !platformEnabled) return
  if (shortcut.target === 'main') {
    const activeSurface = getActiveShortcutSurface()
    if (!applyNativeSurfaceShortcutPolicy(id, activeSurface, options)) {
      return
    }
    const handler = mainHandlersRef[id]
    if (shouldLogShortcutDebug(id)) {
      logShortcutDebug('dispatchShortcut.main', { id, hasHandler: Boolean(handler) })
    }
    if (handler) {
      try {
        handler(options)
      } catch (error) {
        console.error(
          `[browser-shortcuts] main handler for "${id}" threw`,
          error,
        )
      }
    }
    return
  }
  // Default: route to the renderer.
  dispatchBrowserShortcut(shortcut.id, options)
}

export function dispatchBrowserShortcut(
  id: BrowserShortcutId,
  options: BrowserShortcutDispatchOptions = {},
): void {
  const target = options.allowVisibleFallback
    ? findHostBrowserShellWindow()
    : options.targetWindow && !options.targetWindow.isDestroyed()
      ? options.targetWindow
      : getBrowserShortcutKeyboardScopeWindow()
  const activeSurface = target
    ? getActiveNativeBrowserSurfaceForWindow(target.id)
    : null
  if (!applyNativeSurfaceShortcutPolicy(id, activeSurface, options)) {
    return
  }
  if (shouldLogShortcutDebug(id)) {
    logShortcutDebug('dispatchBrowserShortcut.target', {
      id,
      windowId: target?.id ?? null,
      webContentsId: target?.webContents.id ?? null,
      destroyed: target?.isDestroyed() ?? null,
    })
  }
  if (!target) return
  const payload: BrowserShortcutTriggerEvent = { id }
  target.webContents.send(BROWSER_SHORTCUT_TRIGGER_CHANNEL, payload)
}

/**
 * Run the right action for a shortcut id without going through
 * `globalShortcut`. Used by the application menu so a menu pick fires
 * exactly the same code path as the keyboard accelerator.
 */
export function runBrowserShortcut(
  id: BrowserShortcutId,
  options: { source?: BrowserShortcutDispatchOptions['source'] } = {},
): void {
  dispatchShortcut(id, {
    allowVisibleFallback: true,
    source: options.source ?? 'menu',
  })
}

function unregisterAll(): void {
  unsubscribeKeybindingsChanged?.()
  unsubscribeKeybindingsChanged = null
  unregisterChatPanelEscapeShortcut()
  unregisterTerminalToggleMacAliasShortcut()
  unregisterSidebarDragDebugMarkerShortcut()
  unregisterExtensionCommandShortcuts()
  for (const accelerator of registeredAccelerators.keys()) {
    safeUnregister(accelerator)
  }
  registeredAccelerators.clear()
  clearShortcutRegistrationStatuses()
}

function sidebarDragDebugMarkerEnabled(): boolean {
  return !app.isPackaged && process.env.RADIUS_SIDEBAR_DRAG_DEBUG_MARKER === '1'
}

function unregisterSidebarDragDebugMarkerShortcut(): void {
  if (!sidebarDragDebugMarkerShortcutRegistered) return
  safeUnregister(SIDEBAR_DRAG_DEBUG_MARKER_ACCELERATOR)
  sidebarDragDebugMarkerShortcutRegistered = false
}

function updateSidebarDragDebugMarkerShortcutRegistration(): void {
  const target = getFocusedBrowserShellWindow()
  if (!sidebarDragDebugMarkerEnabled() || !target) {
    unregisterSidebarDragDebugMarkerShortcut()
    return
  }
  if (sidebarDragDebugMarkerShortcutRegistered) return
  if (safeIsRegistered(SIDEBAR_DRAG_DEBUG_MARKER_ACCELERATOR)) return
  const registered = globalShortcut.register(SIDEBAR_DRAG_DEBUG_MARKER_ACCELERATOR, () => {
    const focusedTarget = getFocusedBrowserShellWindow()
    if (!focusedTarget || focusedTarget.isDestroyed()) return
    const payload: SidebarDragDebugMarkerEvent = {
      mainReceivedMonotonicNs: process.hrtime.bigint().toString(),
      mainReceivedWallUnixMs: Date.now(),
      source: 'global-shortcut',
    }
    focusedTarget.webContents.send(SIDEBAR_DRAG_DEBUG_MARKER_CHANNEL, payload)
  })
  sidebarDragDebugMarkerShortcutRegistered = registered
}

function isFocusedBrowserShellWindow(): boolean {
  return Boolean(getBrowserShortcutKeyboardScopeWindow())
}

function getRegistrationAccelerators(
  entry: BrowserShortcutSnapshotEntry,
): string[] {
  if (!entry.accelerator) return []
  const accelerators = [entry.accelerator]
  const shortcut = getShortcut(entry.id)
  if (
    shortcut?.alternateAccelerators?.length &&
    entry.accelerator === entry.defaultAccelerator
  ) {
    accelerators.push(...shortcut.alternateAccelerators)
  }

  const seen = new Set<string>()
  return accelerators.filter((accelerator) => {
    if (seen.has(accelerator)) return false
    seen.add(accelerator)
    return true
  })
}

function noteShortcutRegistrationStatus(
  statuses: Map<BrowserShortcutId, ShortcutRegistrationAttemptStatus>,
  id: BrowserShortcutId,
  status: ShortcutRegistrationAttemptStatus,
): void {
  const current = statuses.get(id)
  if (current?.registered) return
  statuses.set(id, status.registered ? { registered: true } : status)
}

function unregisterChatPanelEscapeShortcut(): void {
  if (!chatPanelEscapeShortcutRegistered) return
  safeUnregister(CHAT_PANEL_ESCAPE_ACCELERATOR)
  chatPanelEscapeShortcutRegistered = false
}

function updateChatPanelEscapeShortcutRegistration(): void {
  if (!chatPanelEscapeShortcutActive || !getFocusedBrowserShellWindow()) {
    unregisterChatPanelEscapeShortcut()
    return
  }
  if (chatPanelEscapeShortcutRegistered) return
  if (safeIsRegistered(CHAT_PANEL_ESCAPE_ACCELERATOR)) return
  const registered = globalShortcut.register(CHAT_PANEL_ESCAPE_ACCELERATOR, () => {
    dispatchBrowserShortcut('chat.close-side-panel')
  })
  chatPanelEscapeShortcutRegistered = registered
}

function unregisterTerminalToggleMacAliasShortcut(): void {
  if (!terminalToggleMacAliasRegistered) return
  safeUnregister(TERMINAL_TOGGLE_MAC_ALIAS_ACCELERATOR)
  terminalToggleMacAliasRegistered = false
}

function unregisterExtensionCommandShortcuts(): void {
  for (const accelerator of registeredExtensionAccelerators) {
    safeUnregister(accelerator)
  }
  registeredExtensionAccelerators.clear()
}

function updateRegistration(): void {
  // Gate registration on browser-shell focus so we don't capture
  // (e.g.) Cmd+T inside another app's window when ours is in the
  // background.
  const focusedIsBrowserShell = isFocusedBrowserShellWindow()
  const actualFocusedBrowserShellWindow = getFocusedBrowserShellWindow()
  const nativeSurfaceOwner = getActiveNativeBrowserSurfaceOwnerWindow()
  const nativeSurfaceScopeActive = isNativeBrowserSurfaceKeyboardScopeActive()
  const focusedWindow = BrowserWindow.getFocusedWindow()
  const effectiveEntries = getEffectiveShortcutEntries()
  const desired = new Map<string, BrowserShortcutId>()
  for (const entry of effectiveEntries) {
    const accelerators = getRegistrationAccelerators(entry)
    if (accelerators.length === 0) {
      setShortcutRegistrationStatus(entry.id, { registered: false })
      continue
    }
    if (entry.register === 'never-global' || entry.conflictPolicy !== 'radius-first') {
      setShortcutRegistrationStatus(entry.id, { registered: false })
      continue
    }
    for (const accelerator of accelerators) {
      desired.set(accelerator, entry.id)
    }
  }
  const shouldRegisterTerminalToggleMacAlias =
    process.platform === 'darwin' &&
    Boolean(desired.get('Control+`') === 'terminal.toggle') &&
    !desired.has(TERMINAL_TOGGLE_MAC_ALIAS_ACCELERATOR)
  logShortcutDebug('registration.snapshot', {
    focusedIsBrowserShell,
    focusedWindowId: focusedWindow?.id ?? null,
    nativeSurfaceOwnerWindowId: nativeSurfaceOwner?.id ?? null,
    nativeSurfaceScopeActive,
    zoomEntries: effectiveEntries
      .filter((entry) => shouldLogShortcutDebug(entry.id))
      .map((entry) => ({
        id: entry.id,
        accelerator: entry.accelerator,
        conflictPolicy: entry.conflictPolicy,
        register: entry.register ?? 'always',
        registration: entry.registration ?? null,
      })),
    registeredZoomAccelerators: [...registeredAccelerators.entries()]
      .filter(([, id]) => shouldLogShortcutDebug(id))
      .map(([accelerator, id]) => ({ accelerator, id })),
  })
  for (const [accelerator, id] of [...registeredAccelerators.entries()]) {
    if (!focusedIsBrowserShell || desired.get(accelerator) !== id) {
      safeUnregister(accelerator)
      registeredAccelerators.delete(accelerator)
      setShortcutRegistrationStatus(id, { registered: false })
    }
  }
  if (!focusedIsBrowserShell || !shouldRegisterTerminalToggleMacAlias) {
    unregisterTerminalToggleMacAliasShortcut()
  }

  unregisterExtensionCommandShortcuts()
  updateChatPanelEscapeShortcutRegistration()
  updateSidebarDragDebugMarkerShortcutRegistration()
  if (!focusedIsBrowserShell) return
  const registrationStatuses = new Map<
    BrowserShortcutId,
    ShortcutRegistrationAttemptStatus
  >()
  for (const [accelerator, id] of desired.entries()) {
    if (registeredAccelerators.get(accelerator) === id) {
      noteShortcutRegistrationStatus(registrationStatuses, id, { registered: true })
      continue
    }
    if (safeIsRegistered(accelerator)) {
      if (shouldLogShortcutDebug(id)) {
        logShortcutDebug('registration.unavailable', { id, accelerator })
      }
      noteShortcutRegistrationStatus(registrationStatuses, id, {
        registered: false,
        unavailable: true,
        error: 'Shortcut is already registered by another app or system service.',
      })
      continue
    }
    try {
      if (shouldLogShortcutDebug(id)) {
        logShortcutDebug('registration.attempt', { id, accelerator })
      }
      const registered = globalShortcut.register(accelerator, () => {
        if (shouldLogShortcutDebug(id)) {
          logShortcutDebug('globalShortcut.fire', { id, accelerator })
        }
        dispatchShortcut(id)
      })
      if (shouldLogShortcutDebug(id)) {
        logShortcutDebug('registration.result', { id, accelerator, registered })
      }
      if (registered) {
        registeredAccelerators.set(accelerator, id)
        noteShortcutRegistrationStatus(registrationStatuses, id, { registered: true })
      } else {
        noteShortcutRegistrationStatus(registrationStatuses, id, {
          registered: false,
          unavailable: true,
          error: 'Electron could not register this shortcut.',
        })
      }
    } catch (error) {
      noteShortcutRegistrationStatus(registrationStatuses, id, {
        registered: false,
        unavailable: true,
        error: error instanceof Error ? error.message : String(error),
      })
      console.error(
        `[browser-shortcuts] failed to register accelerator "${accelerator}" for "${id}"`,
        error,
      )
    }
  }
  for (const [id, status] of registrationStatuses.entries()) {
    setShortcutRegistrationStatus(id, status)
  }
  if (shouldRegisterTerminalToggleMacAlias && !terminalToggleMacAliasRegistered) {
    const registered = globalShortcut.register(TERMINAL_TOGGLE_MAC_ALIAS_ACCELERATOR, () => {
      dispatchShortcut('terminal.toggle')
    })
    terminalToggleMacAliasRegistered = registered
  }
  if (!extensionCommandShortcutProvider || !actualFocusedBrowserShellWindow) return
  for (const shortcut of extensionCommandShortcutProvider.list()) {
    if (!shortcut.accelerator || safeIsRegistered(shortcut.accelerator)) {
      continue
    }
    try {
      const registered = globalShortcut.register(shortcut.accelerator, () => {
        extensionCommandShortcutProvider?.execute(shortcut)
      })
      if (registered) {
        registeredExtensionAccelerators.add(shortcut.accelerator)
      }
    } catch (error) {
      console.error(
        `[browser-shortcuts] failed to register extension accelerator "${shortcut.accelerator}" for "${shortcut.extensionId}:${shortcut.commandName}"`,
        error,
      )
    }
  }
}

export function refreshBrowserShortcuts(): void {
  updateRegistration()
}

export function setChatPanelEscapeShortcutActive(active: boolean): void {
  chatPanelEscapeShortcutActive = active
  updateChatPanelEscapeShortcutRegistration()
}

export interface RegisterBrowserShortcutsOptions {
  /**
   * Handlers for every shortcut whose `target` is `'main'`. Missing
   * entries are no-ops (the shortcut is still registered with
   * `globalShortcut`, but pressing it does nothing — useful while a
   * feature is being wired up).
   */
  mainHandlers: BrowserShortcutMainHandlers
}

export function registerBrowserShortcuts(
  options: RegisterBrowserShortcutsOptions,
): void {
  mainHandlersRef = options.mainHandlers
  if (installed) {
    updateRegistration()
    return
  }
  installed = true

  app.on('browser-window-focus', updateRegistration)
  app.on('browser-window-blur', updateRegistration)
  app.on('will-quit', unregisterAll)
  unsubscribeKeybindingsChanged = onKeybindingsChanged(updateRegistration)

  // Run once in case a window is already focused (e.g. tests /
  // auto-launch).
  updateRegistration()
}

export function configureExtensionCommandShortcuts(
  provider: ExtensionCommandShortcutProvider | null,
): void {
  extensionCommandShortcutProvider = provider
  updateRegistration()
}

export function refreshBrowserShortcutRegistration(): void {
  updateRegistration()
}
