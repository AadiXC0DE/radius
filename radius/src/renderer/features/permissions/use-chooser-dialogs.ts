import * as React from 'react'

import type { BrowserShellBrowserSurface } from '@shared/browser-surfaces/contracts'
import type {
  BrowserShellChooserCertificate,
  BrowserShellChooserDialogRequest,
  BrowserShellChooserDialogResponse,
  BrowserShellChooserKind,
} from '@shared/choosers/contracts'
import {
  permissionSiteTrace,
  summarizePromptPayload,
} from '../../shared/permission-site-trace'

interface PromptRequestEvent {
  id: string
  kind: string
  origin: string
  framePath?: string[]
  payload: unknown
  defaultAction?: 'accept' | 'deny' | 'dismiss'
  timeoutMs?: number
  respond?: (response: unknown) => Promise<void>
}

interface PromptCancelEvent {
  id: string
  kind?: string
  reason?: string
}

type PromptEventTarget = {
  addEventListener?: (type: string, listener: (event: unknown) => void) => void
  removeEventListener?: (type: string, listener: (event: unknown) => void) => void
}

type PromptHost = PromptEventTarget & {
  readonly url?: string
  prompts?: PromptEventTarget & {
    onRequest?: (handler: (event: PromptRequestEvent) => void) => () => void
  }
}

interface ChooserSession {
  prompt: PromptRequestEvent
  request: BrowserShellChooserDialogRequest
  cancelled: boolean
}

// Only the TLS client certificate chooser reaches the embedder. USB / HID /
// Serial / Bluetooth device requests inside a ContentView open Chromium's
// native device chooser dialog in the Electron fork, so no `chooser-usb` /
// `chooser-hid` / `chooser-serial` / `chooser-bluetooth` prompt is ever
// emitted.
const PROMPT_TO_CHOOSER_KIND: Record<string, BrowserShellChooserKind> = {
  'chooser-client-certificate': 'client-certificate',
}

const CHOOSER_BROWSER_SURFACE_TYPES = new Set([
  'client-certificate-chooser',
])

const BROWSER_SURFACE_FOCUS_MODES = new Set([
  'dialog',
  'panel',
  'popover',
  'side-panel',
])

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function browserSurfaceFromPayload(payload: Record<string, unknown>): BrowserShellBrowserSurface | undefined {
  const surface = asRecord(payload.browserSurface)
  const type = stringValue(surface.type)
  if (!CHOOSER_BROWSER_SURFACE_TYPES.has(type)) return undefined

  const browserSurface: BrowserShellBrowserSurface = {
    type: type as BrowserShellBrowserSurface['type'],
  }
  const url = stringValue(surface.url)
  const permissionKind = stringValue(surface.permissionKind)
  const anchorHint = stringValue(surface.anchorHint)
  const focusMode = stringValue(surface.focusMode)
  const ownerTabId = numberValue(surface.ownerTabId)
  const ownerWindowId = numberValue(surface.ownerWindowId)
  const defaultWidth = numberValue(surface.defaultWidth)
  const defaultHeight = numberValue(surface.defaultHeight)
  const minWidth = numberValue(surface.minWidth)
  const minHeight = numberValue(surface.minHeight)
  const maxWidth = numberValue(surface.maxWidth)
  const maxHeight = numberValue(surface.maxHeight)

  if (url) browserSurface.url = url
  if (permissionKind) browserSurface.permissionKind = permissionKind
  if (anchorHint === 'chooser-chip') browserSurface.anchorHint = anchorHint
  if (BROWSER_SURFACE_FOCUS_MODES.has(focusMode)) {
    browserSurface.focusMode = focusMode as BrowserShellBrowserSurface['focusMode']
  }
  if (ownerTabId !== undefined) browserSurface.ownerTabId = ownerTabId
  if (ownerWindowId !== undefined) browserSurface.ownerWindowId = ownerWindowId
  if (defaultWidth !== undefined) browserSurface.defaultWidth = defaultWidth
  if (defaultHeight !== undefined) browserSurface.defaultHeight = defaultHeight
  if (minWidth !== undefined) browserSurface.minWidth = minWidth
  if (minHeight !== undefined) browserSurface.minHeight = minHeight
  if (maxWidth !== undefined) browserSurface.maxWidth = maxWidth
  if (maxHeight !== undefined) browserSurface.maxHeight = maxHeight
  if (typeof surface.closeOnBlur === 'boolean') {
    browserSurface.closeOnBlur = surface.closeOnBlur
  }
  if (typeof surface.closeOnEscape === 'boolean') {
    browserSurface.closeOnEscape = surface.closeOnEscape
  }
  return browserSurface
}

function certificatesFromPayload(payload: Record<string, unknown>): BrowserShellChooserCertificate[] {
  const rawCertificates = Array.isArray(payload.certificates) ? payload.certificates : []
  return rawCertificates
    .map((entry): BrowserShellChooserCertificate | null => {
      const certificate = asRecord(entry)
      const certIndex = numberValue(certificate.certIndex)
      if (certIndex === undefined) return null
      return {
        certIndex,
        subject: stringValue(certificate.subject),
        issuer: stringValue(certificate.issuer),
        validNotBefore: stringValue(certificate.validNotBefore),
        validNotAfter: stringValue(certificate.validNotAfter),
        serialNumber: stringValue(certificate.serialNumber),
        fingerprintSha256: stringValue(certificate.fingerprintSha256),
      }
    })
    .filter((certificate): certificate is BrowserShellChooserCertificate => certificate !== null)
}

function requestFromPrompt(prompt: PromptRequestEvent): BrowserShellChooserDialogRequest | null {
  const kind = PROMPT_TO_CHOOSER_KIND[String(prompt.kind || '')]
  if (!kind) return null
  const payload = asRecord(prompt.payload)
  return {
    promptId: String(prompt.id || ''),
    kind,
    origin: stringValue(payload.origin) || String(prompt.origin || ''),
    browserSurface: browserSurfaceFromPayload(payload),
    certificates: certificatesFromPayload(payload),
    host: stringValue(payload.host),
    port: numberValue(payload.port),
  }
}

function eventDetail<T>(event: Event | T): T {
  const maybeCustomEvent = event as CustomEvent<T>
  return (maybeCustomEvent.detail ?? event) as T
}

function chooserPromptResponse(
  response: BrowserShellChooserDialogResponse,
): { certIndex: number | null } {
  return {
    certIndex: response.action === 'select-certificate' ? response.certIndex : null,
  }
}

export function useChooserDialogs(cv: PromptHost | null): void {
  React.useEffect(() => {
    if (!cv) return
    const promptTarget = cv.prompts
    const fallbackTarget = cv
    const target = promptTarget?.addEventListener ? promptTarget : fallbackTarget
    if (!target?.addEventListener || !target.removeEventListener) {
      permissionSiteTrace('radius.renderer.chooser-hook', 'prompt API unavailable on mount', {
        cvUrl: cv.url,
        hasPromptsNamespace: Boolean(promptTarget),
      })
      return
    }

    const sessions = new Map<string, ChooserSession>()
    const queue: string[] = []
    let activeId: string | null = null
    let disposed = false

    const removeFromQueue = (promptId: string): void => {
      const index = queue.indexOf(promptId)
      if (index >= 0) queue.splice(index, 1)
    }

    const presentNext = (): void => {
      if (disposed || activeId) return
      const showChooserDialog = window.browserShell?.showChooserDialog
      if (typeof showChooserDialog !== 'function') {
        while (queue.length > 0) {
          const nextId = queue.shift()
          if (!nextId) continue
          const session = sessions.get(nextId)
          if (!session || session.cancelled) continue
          permissionSiteTrace('radius.renderer.chooser-hook', 'chooser dialog API unavailable; cancelling prompt', {
            promptId: nextId,
            kind: session.request.kind,
            origin: session.request.origin,
          })
          sessions.delete(nextId)
          void session.prompt.respond?.(chooserPromptResponse({ action: 'cancel' }))
        }
        return
      }

      while (queue.length > 0) {
        const nextId = queue.shift()
        if (!nextId) continue
        const session = sessions.get(nextId)
        if (!session || session.cancelled) continue

        activeId = nextId
        permissionSiteTrace('radius.renderer.chooser-hook', 'show chooser dialog', {
          promptId: nextId,
          kind: session.request.kind,
          origin: session.request.origin,
          certificateCount: session.request.certificates?.length ?? 0,
        })

        void showChooserDialog(session.request)
          .then((response) => {
            if (session.cancelled || disposed) return
            permissionSiteTrace('radius.renderer.chooser-hook', 'chooser dialog resolved', {
              promptId: nextId,
              kind: session.request.kind,
              action: response.action,
            })
            return session.prompt.respond?.(chooserPromptResponse(response))
          })
          .catch((error) => {
            if (!session.cancelled && !disposed) {
              permissionSiteTrace('radius.renderer.chooser-hook', 'chooser dialog failed', {
                promptId: nextId,
                kind: session.request.kind,
                error: error instanceof Error ? error.message : String(error),
              })
              void session.prompt.respond?.(chooserPromptResponse({ action: 'cancel' }))
            }
          })
          .finally(() => {
            sessions.delete(nextId)
            if (activeId === nextId) activeId = null
            presentNext()
          })
        return
      }
    }

    const handleRequest = (event: unknown): void => {
      const prompt = eventDetail<PromptRequestEvent>(event as Event | PromptRequestEvent)
      const request = requestFromPrompt(prompt)
      if (!request) return
      const promptId = request.promptId || String(prompt.id || '')
      if (!promptId) {
        void prompt.respond?.(chooserPromptResponse({ action: 'cancel' }))
        return
      }

      permissionSiteTrace('radius.renderer.chooser-hook', 'chooser prompt observed', {
        promptId,
        rawKind: prompt.kind,
        kind: request.kind,
        origin: request.origin,
        defaultAction: prompt.defaultAction,
        timeoutMs: prompt.timeoutMs,
        payload: summarizePromptPayload(prompt.payload),
      })

      if (typeof window.browserShell?.showChooserDialog !== 'function') {
        permissionSiteTrace('radius.renderer.chooser-hook', 'chooser prompt cancelled before queue: dialog API unavailable', {
          promptId,
          rawKind: prompt.kind,
          kind: request.kind,
          origin: request.origin,
        })
        void prompt.respond?.(chooserPromptResponse({ action: 'cancel' }))
        return
      }

      const session: ChooserSession = {
        prompt,
        request: {
          ...request,
          promptId,
        },
        cancelled: false,
      }
      sessions.set(promptId, session)
      queue.push(promptId)
      presentNext()
    }

    const handleCancel = (event: unknown): void => {
      const cancel = eventDetail<PromptCancelEvent>(event as Event | PromptCancelEvent)
      const promptId = String(cancel.id || '')
      const session = sessions.get(promptId)
      if (!session) return
      session.cancelled = true
      sessions.delete(promptId)
      removeFromQueue(promptId)
      permissionSiteTrace('radius.renderer.chooser-hook', 'chooser prompt cancelled', {
        promptId,
        rawKind: cancel.kind,
        kind: session.request.kind,
        reason: cancel.reason,
        active: activeId === promptId,
      })
      if (activeId === promptId) {
        activeId = null
        void window.browserShell?.hideChooserDialog?.(promptId)
        presentNext()
      }
    }

    permissionSiteTrace('radius.renderer.chooser-hook', 'subscribing to chooser prompts', {
      cvUrl: cv.url,
      hasPromptsNamespace: Boolean(promptTarget),
      usingPromptsNamespace: target === promptTarget,
    })

    if (target === promptTarget) {
      target.addEventListener('request', handleRequest)
      target.addEventListener('cancel', handleCancel)
    } else {
      target.addEventListener('prompt-request', handleRequest)
      target.addEventListener('prompt-cancelled', handleCancel)
    }

    return () => {
      disposed = true
      if (target === promptTarget) {
        target.removeEventListener?.('request', handleRequest)
        target.removeEventListener?.('cancel', handleCancel)
      } else {
        target.removeEventListener?.('prompt-request', handleRequest)
        target.removeEventListener?.('prompt-cancelled', handleCancel)
      }

      for (const [promptId, session] of sessions) {
        session.cancelled = true
        void window.browserShell?.hideChooserDialog?.(promptId)
        void session.prompt.respond?.(chooserPromptResponse({ action: 'cancel' }))
      }
      sessions.clear()
      queue.length = 0
      activeId = null
      permissionSiteTrace('radius.renderer.chooser-hook', 'unsubscribed from chooser prompts', {
        cvUrl: cv.url,
      })
    }
  }, [cv])
}
