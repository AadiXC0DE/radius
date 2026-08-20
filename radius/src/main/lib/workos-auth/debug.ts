import { AsyncLocalStorage } from 'node:async_hooks'

import { app } from 'electron'

export type WorkOSAuthDebugContext = {
  attemptId?: string
  provider?: string
  surface?: 'general' | 'nux' | 'settings' | 'callback' | 'unknown'
}

const AUTH_LOG_PREFIX = '[browser-shell:workos-auth]'
const debugContextStorage = new AsyncLocalStorage<WorkOSAuthDebugContext>()

function authDebugEnabled(): boolean {
  if (process.env.RADIUS_WORKOS_AUTH_DEBUG === '0') return false
  return !app.isPackaged || process.env.RADIUS_WORKOS_AUTH_DEBUG === '1'
}

export function getWorkOSAuthDebugContext(): WorkOSAuthDebugContext {
  return debugContextStorage.getStore() ?? {}
}

export function runWithWorkOSAuthDebugContext<T>(
  context: WorkOSAuthDebugContext,
  operation: () => T,
): T {
  return debugContextStorage.run(context, operation)
}

export function workOSAuthDebug(
  event: string,
  detail: Record<string, unknown> = {},
  explicitContext: WorkOSAuthDebugContext = {},
): void {
  if (!authDebugEnabled()) return
  const context = {
    ...getWorkOSAuthDebugContext(),
    ...explicitContext,
  }
  const payload = {
    event,
    at: new Date().toISOString(),
    uptimeMs: Math.round(process.uptime() * 1000),
    pid: process.pid,
    attemptId: context.attemptId,
    provider: context.provider,
    surface: context.surface,
    ...detail,
  }
  try {
    console.info(AUTH_LOG_PREFIX, JSON.stringify(payload))
  } catch {
    console.info(AUTH_LOG_PREFIX, event, context, detail)
  }
}
