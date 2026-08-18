// Browser-shell glue between `cv.prompts` and the macOS NSPopover.
//
// On every `cv.prompts` `request` event for a graduated permission kind
// the hook:
//
//   1. Captures the typed payload (host, kind, respond) into local state
//      so the address-bar permission indicator becomes visible.
//   2. Waits for the indicator to register its on-screen rect via
//      `registerAnchor` — the rect is the anchor for NSPopover.
//   3. Fires `window.browserShell.showPermissionPopover(...)` with the rect.
//      The IPC promise resolves to the user's button click ('allow' /
//      'not-now' / 'dismiss').
//   4. Translates the decision into a `cv.prompts` `respond()` call:
//        - 'allow'    → respond({decision: 'grant'})
//        - 'not-now'  → respond({decision: 'ask-again-later'})  // Chrome's "Ignore"
//        - 'dismiss'  → respond({decision: 'deny'})             // popover closed without
//                                                                  a button (clicked out
//                                                                  or programmatic)
//      then clears the pending state so the indicator hides.
//
// Why subscribe to `cv.prompts` directly instead of `cv.permissions`:
// `cv.permissions` lazy-initializes via a getter that returns undefined
// until `getWebContentsId() > 0` (i.e. until the contentview emits its
// `ready` event). The React `useEffect` in this hook runs at cv-element
// MOUNT time — before the cv is ready — so reading `cv.permissions` then
// returns undefined and we'd bail out forever (the effect doesn't re-run
// when the cv becomes ready). `cv.prompts` is available the moment the
// element constructor runs, so subscribing there is timing-safe.
//
// Browser-shell uses the geolocation path as the template for every
// browser-important permission kind. Durable site decisions are checked
// before showing UI and recorded after explicit button clicks.
//
// See CONTENTVIEW-EMBEDDER-PROMPTS.md §2 for the upstream contract.

import * as React from 'react'

import {
  PERMISSION_POPOVER_KINDS,
  type PermissionPromptBrowserSurface,
  type PermissionPopoverKind,
} from '@shared/permissions/contracts'
import {
  permissionSiteTrace,
  summarizePromptPayload,
} from '../../shared/permission-site-trace'
import {
  recordBenchmarkDuration,
  recordBenchmarkEvent,
} from '@renderer/features/tabs/lib/benchmark-diagnostics'

type PermissionDecision = 'grant' | 'deny' | 'ask-again-later'

interface PermissionPromptResponse {
  decision: PermissionDecision
  persist?: boolean
}

interface PromptRequestEvent {
  id: string
  kind: string
  origin: string
  framePath: string[]
  payload: unknown
  defaultAction: 'accept' | 'deny' | 'dismiss'
  timeoutMs: number
  respond: (response: unknown) => Promise<void>
}

interface PermissionPayload {
  permissionKind?: string
  requestingOrigin?: string
  embeddingOrigin?: string
  requestedAt?: number
  browserSurface?: unknown
}

export interface PendingPermissionPrompt {
  id: string
  /** Catalog kind without the `permission-` prefix. Drives icon + copy. */
  kind: PermissionPopoverKind
  /** Display hostname rendered in the popover label. */
  host: string
  /** Origin used for per-site permission persistence. */
  requestingOrigin: string
  /** Hostable browser chrome descriptor emitted by contentview. */
  browserSurface?: PermissionPromptBrowserSurface
}

export interface PermissionPromptsApi {
  /**
   * The currently-visible permission request, or null when nothing is
   * pending. The address bar uses this to decide whether to render the
   * indicator icon.
   */
  pending: PendingPermissionPrompt | null
  /**
   * Address-bar-side callback invoked when the indicator icon mounts
   * with a measured DOMRect (in window-content coordinates, top-left
   * origin). The hook uses the rect as the NSPopover anchor and fires
   * the IPC. Pass `null` when the icon unmounts so the hook tears down
   * any in-flight popover (defensive — the icon shouldn't unmount while
   * pending, but a tab navigation cancel could race).
   */
  registerAnchor: (rect: DOMRect | null) => void
}

type PromptHost = {
  readonly url?: string
  addEventListener?: (type: string, listener: (e: PromptRequestEvent) => void) => void
  removeEventListener?: (type: string, listener: (e: PromptRequestEvent) => void) => void
  contentSettings?: {
    get: (type: string, url: string) => Promise<string>
    set: (type: string, pattern: string, value: string) => Promise<void>
  }
  prompts?: {
    addEventListener?: (type: string, listener: (e: PromptRequestEvent) => void) => void
    removeEventListener?: (type: string, listener: (e: PromptRequestEvent) => void) => void
    onRequest?: (handler: (e: PromptRequestEvent) => void) => () => void
    respond?: (id: string, response?: unknown) => Promise<void>
  }
}

const SUPPORTED_KINDS: ReadonlySet<PermissionPopoverKind> = new Set(
  PERMISSION_POPOVER_KINDS,
)

const LOG_PREFIX = '[browser-shell:permissions]'
const SITE_PERMISSION_STORAGE_KEY = 'browser-shell:site-permission-decisions:v1'

const DEFAULT_PERMISSION_PROMPT_SURFACE = {
  type: 'permission-prompt',
  anchorHint: 'permission-chip',
  defaultWidth: 320,
  defaultHeight: 180,
  minWidth: 260,
  minHeight: 120,
  maxWidth: 440,
  maxHeight: 320,
  focusMode: 'popover',
  closeOnBlur: true,
  closeOnEscape: true,
} satisfies Omit<PermissionPromptBrowserSurface, 'permissionKind'>

// Only call into `cv.contentSettings` for categories this fork documents as
// site-settings backed. Unknown strings cross a native boundary, so niche
// PromptRequest kinds fall back to the browser-shell store below.
const CONTENT_SETTING_TYPES: Partial<Record<PermissionPopoverKind, string>> = {
  geolocation: 'geolocation',
  notifications: 'notifications',
  camera: 'media-stream-camera',
  microphone: 'media-stream-mic',
  'midi-sysex': 'midi-sysex',
  'clipboard-read': 'clipboard-read-write',
  'persistent-storage': 'persistent-storage',
  'background-sync': 'background-sync',
  'background-fetch': 'background-fetch',
  'idle-detection': 'idle-detection',
  'wake-lock-screen': 'wake-lock-screen',
  'storage-access': 'storage-access',
  'window-management': 'window-management',
  'local-fonts': 'local-fonts',
  'automatic-fullscreen': 'automatic-fullscreen',
  'keyboard-lock': 'keyboard-lock',
  sensors: 'sensors',
}

type StoredSitePermissionDecision = {
  decision: PermissionDecision
  persist: boolean
  updatedAt: number
}

type StoredSitePermissionMap = Record<string, StoredSitePermissionDecision>

function hostFromOrigin(origin: string): string {
  if (!origin) return ''
  try {
    return new URL(origin).host
  } catch {
    return origin
  }
}

function normalizedOrigin(value: string): string {
  if (!value) return ''
  try {
    const url = new URL(value)
    return url.origin
  } catch {
    return ''
  }
}

function sitePatternFromOrigin(origin: string): string {
  try {
    const url = new URL(origin)
    return url.hostname ? `[*.]${url.hostname}` : origin
  } catch {
    return origin
  }
}

function storageKeyFor(origin: string, kind: PermissionPopoverKind): string {
  return `${origin} ${kind}`
}

function readStoredPermissionMap(): StoredSitePermissionMap {
  if (typeof window === 'undefined') return {}
  try {
    const value = window.localStorage.getItem(SITE_PERMISSION_STORAGE_KEY)
    if (!value) return {}
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object'
      ? (parsed as StoredSitePermissionMap)
      : {}
  } catch {
    return {}
  }
}

function writeStoredPermission(
  origin: string,
  kind: PermissionPopoverKind,
  decision: StoredSitePermissionDecision,
): void {
  if (typeof window === 'undefined' || !origin) return
  try {
    const next = readStoredPermissionMap()
    next[storageKeyFor(origin, kind)] = decision
    window.localStorage.setItem(SITE_PERMISSION_STORAGE_KEY, JSON.stringify(next))
  } catch (error) {
    console.warn(`${LOG_PREFIX} failed to persist site permission`, error)
  }
}

function readStoredPermission(
  origin: string,
  kind: PermissionPopoverKind,
): StoredSitePermissionDecision | null {
  if (!origin) return null
  return readStoredPermissionMap()[storageKeyFor(origin, kind)] ?? null
}

async function readContentSettingDecision(
  cv: PromptHost | null,
  origin: string,
  kind: PermissionPopoverKind,
): Promise<PermissionPromptResponse | null> {
  const type = CONTENT_SETTING_TYPES[kind]
  if (!type || !origin || !cv?.contentSettings) return null
  try {
    const value = await cv.contentSettings.get(type, origin)
    if (value === 'allow') return { decision: 'grant', persist: true }
    if (value === 'block') return { decision: 'deny', persist: true }
    return null
  } catch {
    return null
  }
}

async function readSitePermissionDecision(
  cv: PromptHost | null,
  origin: string,
  kind: PermissionPopoverKind,
): Promise<PermissionPromptResponse | null> {
  const contentSettingDecision = await readContentSettingDecision(cv, origin, kind)
  if (contentSettingDecision) return contentSettingDecision

  const stored = readStoredPermission(origin, kind)
  return stored ? { decision: stored.decision, persist: stored.persist } : null
}

async function storeSitePermissionDecision(
  cv: PromptHost | null,
  origin: string,
  kind: PermissionPopoverKind,
  response: PermissionPromptResponse,
): Promise<void> {
  if (!origin) return

  if (response.decision === 'grant') {
    const type = CONTENT_SETTING_TYPES[kind]
    if (type && cv?.contentSettings) {
      try {
        await cv.contentSettings.set(type, sitePatternFromOrigin(origin), 'allow')
      } catch (error) {
        console.warn(`${LOG_PREFIX} content setting persist failed`, error)
      }
    }
    writeStoredPermission(origin, kind, {
      decision: 'grant',
      persist: true,
      updatedAt: Date.now(),
    })
    return
  }

  if (response.decision === 'ask-again-later') {
    writeStoredPermission(origin, kind, {
      decision: 'ask-again-later',
      persist: false,
      updatedAt: Date.now(),
    })
  }
}

function responseFromPopover(
  decision: 'allow' | 'not-now' | 'dismiss',
): PermissionPromptResponse {
  if (decision === 'allow') return { decision: 'grant', persist: true }
  if (decision === 'not-now') return { decision: 'ask-again-later', persist: false }
  return { decision: 'deny' }
}

function promptResponseForKind(
  kind: PermissionPopoverKind,
  response: PermissionPromptResponse,
): unknown {
  if (kind === 'protocol-handler') {
    return { accept: response.decision === 'grant' }
  }
  return response
}

function extractKind(eventKind: string): PermissionPopoverKind | null {
  if (!eventKind.startsWith('permission-')) return null
  const kind = eventKind.slice('permission-'.length) as PermissionPopoverKind
  return SUPPORTED_KINDS.has(kind) ? kind : null
}

function numberFromUnknown(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function integerFromUnknown(value: unknown): number | undefined {
  const number = numberFromUnknown(value)
  return number === undefined ? undefined : Math.floor(number)
}

function finiteNumberOrDefault(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function dimensionOrDefault(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const number = finiteNumberOrDefault(value, fallback)
  return Math.max(minimum, Math.min(maximum, Math.round(number)))
}

function normalizePermissionBrowserSurface(
  rawSurface: unknown,
  kind: PermissionPopoverKind,
): PermissionPromptBrowserSurface {
  const record = rawSurface && typeof rawSurface === 'object'
    ? rawSurface as Record<string, unknown>
    : {}

  const minWidth = dimensionOrDefault(
    record.minWidth,
    DEFAULT_PERMISSION_PROMPT_SURFACE.minWidth,
    DEFAULT_PERMISSION_PROMPT_SURFACE.minWidth,
    DEFAULT_PERMISSION_PROMPT_SURFACE.maxWidth,
  )
  const minHeight = dimensionOrDefault(
    record.minHeight,
    DEFAULT_PERMISSION_PROMPT_SURFACE.minHeight,
    DEFAULT_PERMISSION_PROMPT_SURFACE.minHeight,
    DEFAULT_PERMISSION_PROMPT_SURFACE.maxHeight,
  )
  const maxWidth = dimensionOrDefault(
    record.maxWidth,
    DEFAULT_PERMISSION_PROMPT_SURFACE.maxWidth,
    minWidth,
    DEFAULT_PERMISSION_PROMPT_SURFACE.maxWidth,
  )
  const maxHeight = dimensionOrDefault(
    record.maxHeight,
    DEFAULT_PERMISSION_PROMPT_SURFACE.maxHeight,
    minHeight,
    DEFAULT_PERMISSION_PROMPT_SURFACE.maxHeight,
  )

  return {
    type: 'permission-prompt',
    permissionKind: kind,
    ...(integerFromUnknown(record.ownerTabId) !== undefined
      ? { ownerTabId: integerFromUnknown(record.ownerTabId) }
      : {}),
    ...(integerFromUnknown(record.ownerWindowId) !== undefined
      ? { ownerWindowId: integerFromUnknown(record.ownerWindowId) }
      : {}),
    anchorHint: 'permission-chip',
    defaultWidth: dimensionOrDefault(
      record.defaultWidth,
      DEFAULT_PERMISSION_PROMPT_SURFACE.defaultWidth,
      minWidth,
      maxWidth,
    ),
    defaultHeight: dimensionOrDefault(
      record.defaultHeight,
      DEFAULT_PERMISSION_PROMPT_SURFACE.defaultHeight,
      minHeight,
      maxHeight,
    ),
    minWidth,
    minHeight,
    maxWidth,
    maxHeight,
    focusMode: 'popover',
    closeOnBlur: record.closeOnBlur !== false,
    closeOnEscape: record.closeOnEscape !== false,
  }
}

export function usePermissionPrompts(
  cv: PromptHost | null,
): PermissionPromptsApi {
  const [pending, setPending] = React.useState<PendingPermissionPrompt | null>(null)
  const cvRef = React.useRef<PromptHost | null>(cv)
  const pendingRef = React.useRef<PendingPermissionPrompt | null>(pending)
  cvRef.current = cv
  pendingRef.current = pending

  // The current event's `respond` is captured in a ref so the popover
  // resolution callback can fire it without dragging the closure into
  // every re-render.
  const activeRespondRef = React.useRef<
    ((response: PermissionPromptResponse) => Promise<void>) | null
  >(null)
  const activeAnchorRef = React.useRef<DOMRect | null>(null)
  const activePromptInFlightRef = React.useRef(false)
  const activePromptIdRef = React.useRef<string | null>(null)
  const activePromptKindRef = React.useRef<PermissionPopoverKind | null>(null)
  const activePromptOriginRef = React.useRef<string>('')
  const activePromptStartedAtMsRef = React.useRef<number | null>(null)

  const dismissActivePopover = React.useCallback(() => {
    permissionSiteTrace('radius.renderer.permission-hook', 'hide permission popover requested', {
      promptId: activePromptIdRef.current,
      pendingKind: pendingRef.current?.kind,
    })
    void window.browserShell.hidePermissionPopover().catch((error) => {
      console.warn(`${LOG_PREFIX} popover dismiss failed`, error)
      permissionSiteTrace('radius.renderer.permission-hook', 'hide permission popover failed', {
        promptId: activePromptIdRef.current,
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }, [])

  const finishPrompt = React.useCallback((
    response: PermissionPromptResponse,
    promptId?: string,
  ) => {
    if (promptId && activePromptIdRef.current !== promptId) return
    const respond = activeRespondRef.current
    const promptStartedAtMs = activePromptStartedAtMsRef.current
    if (promptStartedAtMs !== null) {
      recordBenchmarkDuration('permissionPrompt.resolved', promptStartedAtMs, {
        decision: response.decision,
        kind: activePromptKindRef.current,
        origin: activePromptOriginRef.current,
        persist: response.persist === true,
        promptId: promptId ?? activePromptIdRef.current,
      })
    }
    permissionSiteTrace('radius.renderer.permission-hook', 'finish prompt', {
      promptId: promptId ?? activePromptIdRef.current,
      response,
      hadRespond: Boolean(respond),
    })
    activeRespondRef.current = null
    activeAnchorRef.current = null
    activePromptInFlightRef.current = false
    activePromptIdRef.current = null
    activePromptKindRef.current = null
    activePromptOriginRef.current = ''
    activePromptStartedAtMsRef.current = null
    setPending(null)
    if (respond) {
      console.debug(`${LOG_PREFIX} respond:`, response)
      // The cv.prompts listener has a 30s default-action timeout; if
      // respond throws (e.g. cv navigated away mid-prompt) the upstream
      // request still resolves to deny via that path. Swallow the error
      // here so a stale respond doesn't crash the renderer.
      void respond(response).catch((error) => {
        console.warn(`${LOG_PREFIX} respond failed`, error)
        permissionSiteTrace('radius.renderer.permission-hook', 'prompt respond failed', {
          promptId,
          response,
          error: error instanceof Error ? error.message : String(error),
        })
      })
    }
  }, [])

  const maybeShowPopover = React.useCallback(async () => {
    if (activePromptInFlightRef.current) return
    const pendingPrompt = pendingRef.current
    if (!pendingPrompt) return
    if (!activeAnchorRef.current) return

    activePromptInFlightRef.current = true
    const anchorRect = activeAnchorRef.current
    const promptHost = cvRef.current
    const promptStartedAtMs = activePromptStartedAtMsRef.current
    if (promptStartedAtMs !== null) {
      recordBenchmarkDuration('permissionPrompt.requestToPopover', promptStartedAtMs, {
        kind: pendingPrompt.kind,
        origin: pendingPrompt.requestingOrigin,
        promptId: pendingPrompt.id,
      })
    }
    const payload = {
      host: pendingPrompt.host,
      kind: pendingPrompt.kind,
      anchorRect: {
        x: Math.round(anchorRect.left),
        y: Math.round(anchorRect.top),
        width: Math.round(anchorRect.width),
        height: Math.round(anchorRect.height),
      },
      browserSurface: pendingPrompt.browserSurface,
    }
    console.debug(`${LOG_PREFIX} showing popover`, payload)
    permissionSiteTrace('radius.renderer.permission-hook', 'show permission popover', {
      promptId: pendingPrompt.id,
      kind: pendingPrompt.kind,
      host: pendingPrompt.host,
      requestingOrigin: pendingPrompt.requestingOrigin,
      anchorRect: payload.anchorRect,
      browserSurface: payload.browserSurface,
    })
    try {
      const decision = await window.browserShell.showPermissionPopover(payload)
      console.debug(`${LOG_PREFIX} popover resolved`, decision)
      permissionSiteTrace('radius.renderer.permission-hook', 'permission popover resolved', {
        promptId: pendingPrompt.id,
        kind: pendingPrompt.kind,
        decision,
      })
      const response = responseFromPopover(decision)
      if (pendingPrompt.kind !== 'protocol-handler') {
        await storeSitePermissionDecision(
          promptHost,
          pendingPrompt.requestingOrigin,
          pendingPrompt.kind,
          response,
        )
      }
      finishPrompt(response, pendingPrompt.id)
    } catch (error) {
      console.error(`${LOG_PREFIX} popover failed`, error)
      permissionSiteTrace('radius.renderer.permission-hook', 'permission popover failed', {
        promptId: pendingPrompt.id,
        kind: pendingPrompt.kind,
        error: error instanceof Error ? error.message : String(error),
      })
      finishPrompt({ decision: 'deny' }, pendingPrompt.id)
    }
  }, [finishPrompt])

  // Subscribe to cv.prompts.request — available immediately on cv mount
  // (no `ready`-event timing race like cv.permissions has). Filter by
  // `kind.startsWith('permission-')` for graduated kinds; respond with
  // the catalog `{decision}` shape (cv.permissions typed sugar maps
  // 'allow'/'not-now'/'dismiss' → 'grant'/'ask-again-later'/'deny';
  // we replicate that mapping here against the raw unified channel).
  React.useEffect(() => {
    if (!cv) return
    const prompts = cv.prompts
    if (
      !prompts &&
      (typeof cv.addEventListener !== 'function' || typeof cv.removeEventListener !== 'function')
    ) {
      console.warn(`${LOG_PREFIX} prompt API not available on mount`)
      permissionSiteTrace('radius.renderer.permission-hook', 'prompt API unavailable on mount', {
        cvUrl: cv.url,
        hasPromptsNamespace: Boolean(prompts),
      })
      return
    }

    console.debug(`${LOG_PREFIX} subscribing to prompt requests`)
    permissionSiteTrace('radius.renderer.permission-hook', 'subscribing to prompt requests', {
      cvUrl: cv.url,
      hasPromptsNamespace: Boolean(prompts),
      hasOnRequest: typeof prompts?.onRequest === 'function',
      hasPromptEventTarget: typeof prompts?.addEventListener === 'function',
      hasCvPromptEventTarget: typeof cv.addEventListener === 'function',
    })

    const handler = (event: PromptRequestEvent) => {
      const observedAtMs = window.performance.now()
      const rawKind = String(event?.kind || '')
      if (!rawKind.startsWith('permission-')) return
      const kind = extractKind(rawKind)
      permissionSiteTrace('radius.renderer.permission-hook', 'permission prompt observed', {
        id: event.id,
        rawKind,
        supported: Boolean(kind),
        supportedKinds: PERMISSION_POPOVER_KINDS,
        origin: event.origin,
        defaultAction: event.defaultAction,
        timeoutMs: event.timeoutMs,
        payload: summarizePromptPayload(event.payload),
      })
      if (!kind) {
        permissionSiteTrace('radius.renderer.permission-hook', 'dropping unsupported permission prompt', {
          id: event.id,
          rawKind,
          supportedKinds: PERMISSION_POPOVER_KINDS,
        })
        return
      }
      console.debug(`${LOG_PREFIX} prompt-request received`, {
        id: event.id,
        kind: event.kind,
        origin: event.origin,
        payload: event.payload,
      })

      // If a previous prompt is still pending, treat the new one as the
      // active prompt (the old one auto-resolves via its 30s timeout).
      // Embedders that want true queuing should buffer here.
      if (activeRespondRef.current) {
        permissionSiteTrace('radius.renderer.permission-hook', 'replacing active prompt with deny', {
          previousPromptId: activePromptIdRef.current,
          nextPromptId: event.id,
          nextKind: kind,
        })
        dismissActivePopover()
        void activeRespondRef.current({ decision: 'deny' }).catch(() => {})
        activeRespondRef.current = null
      }
      activePromptIdRef.current = String(event.id || '')
      activeRespondRef.current = (response: PermissionPromptResponse) => {
        const promptResponse = promptResponseForKind(kind, response)
        if (typeof event.respond === 'function') {
          return event.respond(promptResponse)
        }
        if (typeof prompts?.respond === 'function') {
          return prompts.respond(String(event.id || ''), promptResponse)
        }
        return Promise.resolve()
      }
      activePromptInFlightRef.current = false

      const payload = (event.payload && typeof event.payload === 'object'
        ? (event.payload as PermissionPayload)
        : {}) as PermissionPayload
      const requestingOrigin =
        normalizedOrigin(String(payload.requestingOrigin || '')) ||
        normalizedOrigin(String(event.origin || '')) ||
        normalizedOrigin(String(cv.url || ''))
      const prompt: PendingPermissionPrompt = {
        id: String(event.id || ''),
        kind,
        host:
          hostFromOrigin(String(payload.requestingOrigin || '')) ||
          hostFromOrigin(String(event.origin || '')) ||
          hostFromOrigin(String(cv.url || '')),
        requestingOrigin,
        browserSurface: normalizePermissionBrowserSurface(
          payload.browserSurface,
          kind,
        ),
      }
      activePromptKindRef.current = kind
      activePromptOriginRef.current = prompt.requestingOrigin
      activePromptStartedAtMsRef.current = observedAtMs
      recordBenchmarkEvent('permissionPrompt.requested', {
        defaultAction: event.defaultAction,
        kind,
        origin: prompt.requestingOrigin,
        promptId: prompt.id,
        timeoutMs: event.timeoutMs,
      })

      if (kind === 'display-capture') {
        // The screen/window/tab picker is the user-consent surface for
        // getDisplayMedia(). Grant only this transient permission gate so the
        // native picker can open; cancellation there still rejects the page.
        permissionSiteTrace('radius.renderer.permission-hook', 'auto-granting display-capture gate', {
          promptId: prompt.id,
          requestingOrigin: prompt.requestingOrigin,
        })
        finishPrompt({ decision: 'grant', persist: false }, prompt.id)
        return
      }

      void (async () => {
        const storedDecision = await readSitePermissionDecision(
          cv,
          prompt.requestingOrigin,
          kind,
        )
        if (activePromptIdRef.current !== prompt.id) return
        if (storedDecision) {
          permissionSiteTrace('radius.renderer.permission-hook', 'responding from stored permission decision', {
            promptId: prompt.id,
            kind,
            requestingOrigin: prompt.requestingOrigin,
            storedDecision,
          })
          finishPrompt(storedDecision, prompt.id)
          return
        }
        permissionSiteTrace('radius.renderer.permission-hook', 'pending permission prompt set', {
          promptId: prompt.id,
          kind,
          requestingOrigin: prompt.requestingOrigin,
          host: prompt.host,
          browserSurface: prompt.browserSurface,
        })
        recordBenchmarkDuration('permissionPrompt.requestToPending', observedAtMs, {
          kind,
          origin: prompt.requestingOrigin,
          promptId: prompt.id,
        })
        setPending(prompt)
      })()
    }

    let unsubscribe: (() => void) | null = null
    if (typeof prompts?.onRequest === 'function') {
      unsubscribe = prompts.onRequest(handler)
    } else if (
      typeof prompts?.addEventListener === 'function' &&
      typeof prompts.removeEventListener === 'function'
    ) {
      prompts.addEventListener('request', handler)
      unsubscribe = () => prompts.removeEventListener?.('request', handler)
    } else if (
      typeof cv.addEventListener === 'function' &&
      typeof cv.removeEventListener === 'function'
    ) {
      cv.addEventListener('prompt-request', handler)
      unsubscribe = () => cv.removeEventListener?.('prompt-request', handler)
    }

    return () => {
      permissionSiteTrace('radius.renderer.permission-hook', 'unsubscribing from prompt requests', {
        cvUrl: cv.url,
        activePromptId: activePromptIdRef.current,
        hasActiveRespond: Boolean(activeRespondRef.current),
      })
      unsubscribe?.()
      // Resolve any in-flight prompt as deny on cv teardown so the upstream
      // Chromium callback doesn't wait the full 30s.
      if (activeRespondRef.current) {
        permissionSiteTrace('radius.renderer.permission-hook', 'denying active prompt during teardown', {
          promptId: activePromptIdRef.current,
          pendingKind: pendingRef.current?.kind,
        })
        dismissActivePopover()
        void activeRespondRef.current({ decision: 'deny' }).catch(() => {})
        activeRespondRef.current = null
      }
      activeAnchorRef.current = null
      activePromptInFlightRef.current = false
      activePromptIdRef.current = null
      setPending(null)
    }
  }, [cv, dismissActivePopover, finishPrompt])

  // Whenever both `pending` AND the indicator's anchor rect are available,
  // fire the popover. The address bar's effect calls registerAnchor in a
  // layout effect after mount, so this fires deterministically on the
  // same paint cycle.
  React.useEffect(() => {
    void maybeShowPopover()
  }, [maybeShowPopover, pending])

  const registerAnchor = React.useCallback((rect: DOMRect | null) => {
    activeAnchorRef.current = rect
    permissionSiteTrace('radius.renderer.permission-hook', 'permission anchor updated', {
      promptId: activePromptIdRef.current,
      hasRect: Boolean(rect),
      rect: rect
        ? {
          x: Math.round(rect.left),
          y: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        }
        : undefined,
    })
    if (!rect && activePromptInFlightRef.current && activeRespondRef.current) {
      dismissActivePopover()
      finishPrompt({ decision: 'deny' }, activePromptIdRef.current ?? undefined)
      return
    }
    if (rect) {
      void maybeShowPopover()
    }
  }, [dismissActivePopover, finishPrompt, maybeShowPopover])

  return { pending, registerAnchor }
}
