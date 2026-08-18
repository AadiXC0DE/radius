import { withSentryMain } from './sentry-runtime'
import {
  describeWebContentsForSentry,
  isRadiusOwnedWebContents,
  type RadiusWebContentsLike,
} from './sentry-webcontents'

type RenderProcessGoneDetails = {
  exitCode?: number
  reason?: string
}

type HostWindowEventKind = 'breadcrumb' | 'exception' | 'message'

type HostWindowEvent = {
  webContents: RadiusWebContentsLike
  kind: HostWindowEventKind
  category: string
  message: string
  level: 'info' | 'warning' | 'error'
  extra?: Record<string, unknown>
  tags?: Record<string, string>
  // Only relevant when `kind === 'exception'`. For breadcrumb/message kinds
  // the error is ignored.
  error?: Error
}

// Centralised gate + emit for any host-window-level Sentry event. Every
// host-window helper funnels through here so the ownership filter and
// extras shape stay consistent. Caller-supplied metadata wins over the
// describe-snapshot when keys collide (we surface caller intent first,
// then back-fill with `webContents.getURL`/`getType`).
export function captureHostWindowEvent(event: HostWindowEvent): void {
  if (!isRadiusOwnedWebContents(event.webContents, { ownedHostWindow: true })) return
  withSentryMain((Sentry) => {
    const extra: Record<string, unknown> = {
      ...describeWebContentsForSentry(event.webContents),
      ...event.extra,
    }
    Sentry.addBreadcrumb({
      category: event.category,
      data: extra,
      level: event.level,
      message: event.message,
    })

    if (event.kind === 'breadcrumb') return

    if (event.kind === 'exception' && event.error) {
      Sentry.captureException(event.error, {
        extra,
        tags: { component: event.category, event: event.message, ...event.tags },
      })
      return
    }

    Sentry.captureMessage(event.message, {
      extra,
      level: event.level,
      tags: { component: event.category, event: event.message, ...event.tags },
    })
  })
}

export function captureHostWindowRenderProcessGone(
  webContents: RadiusWebContentsLike,
  details: RenderProcessGoneDetails,
  metadata: Record<string, unknown>,
): void {
  captureHostWindowEvent({
    webContents,
    kind: 'exception',
    category: 'browser-window',
    message: 'render-process-gone',
    level: 'error',
    extra: { ...metadata, ...details },
    error: new Error(`Radius Browser render process gone: ${details.reason ?? 'unknown'}`),
  })
}

export function captureHostWindowLoadFailure(
  webContents: RadiusWebContentsLike,
  metadata: Record<string, unknown>,
): void {
  captureHostWindowEvent({
    webContents,
    kind: 'message',
    category: 'browser-window',
    message: 'did-fail-load',
    level: 'error',
    extra: metadata,
  })
}

export function addHostWindowClosedBreadcrumb(
  webContents: RadiusWebContentsLike,
  metadata: Record<string, unknown>,
): void {
  captureHostWindowEvent({
    webContents,
    kind: 'breadcrumb',
    category: 'browser-window',
    message: 'window-closed',
    level: 'info',
    extra: metadata,
  })
}

export function captureMainException(error: unknown, context: Record<string, unknown>): void {
  withSentryMain((Sentry) => {
    Sentry.captureException(error, {
      extra: context,
      tags: { component: 'main' },
    })
  })
}
