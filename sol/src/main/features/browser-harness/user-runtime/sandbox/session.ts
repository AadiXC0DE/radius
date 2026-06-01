import { createContext, type Context } from 'node:vm'

import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { BROWSER_RUN_SESSION_TTL_MS } from '../constants.ts'
import { getBrowserHarnessWorkspaceKey } from '../../workspace/workspace.ts'

import { createBrowserRunWebPrimitives } from './web-primitives.ts'

export type BrowserRunSession = {
  sandbox: Record<string, unknown>
  vmContext: Context
  lastUsedAt: number
  cellCount: number
}

const browserRunSessions = new Map<string, BrowserRunSession>()

export function browserRunSessionKey(context: SolAgentHostBrowserHarnessContext | undefined): string {
  return getBrowserHarnessWorkspaceKey(context)
}

export function getBrowserRunSession(context: SolAgentHostBrowserHarnessContext | undefined): BrowserRunSession {
  const now = Date.now()
  for (const [key, session] of browserRunSessions) {
    if (now - session.lastUsedAt > BROWSER_RUN_SESSION_TTL_MS) {
      browserRunSessions.delete(key)
    }
  }

  const key = browserRunSessionKey(context)
  const existing = browserRunSessions.get(key)
  if (existing) {
    existing.lastUsedAt = now
    return existing
  }

  const sandbox: Record<string, unknown> = {
    ...createBrowserRunWebPrimitives(),
  }
  const session: BrowserRunSession = {
    sandbox,
    vmContext: createContext(sandbox),
    lastUsedAt: now,
    cellCount: 0,
  }
  browserRunSessions.set(key, session)
  return session
}

export function createBrowserRunTimers(maxDelayMs: number): {
  sandboxTimers: Pick<typeof globalThis, 'setTimeout' | 'clearTimeout'>
  sleep: (delayMs?: number) => Promise<void>
  cleanup: () => void
} {
  const activeTimers = new Set<NodeJS.Timeout>()
  const clampDelay = (delayMs: unknown): number => (
    Math.max(0, Math.min(Number(delayMs) || 0, maxDelayMs))
  )

  const safeSetTimeout: typeof globalThis.setTimeout = ((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
    const timeout = setTimeout(() => {
      activeTimers.delete(timeout)
      if (typeof handler === 'function') {
        handler(...args)
      }
    }, clampDelay(delay))
    activeTimers.add(timeout)
    return timeout
  }) as unknown as typeof globalThis.setTimeout

  const safeClearTimeout: typeof globalThis.clearTimeout = ((timeout?: ReturnType<typeof setTimeout>) => {
    if (timeout) activeTimers.delete(timeout)
    clearTimeout(timeout)
  }) as typeof globalThis.clearTimeout

  return {
    sandboxTimers: {
      setTimeout: safeSetTimeout,
      clearTimeout: safeClearTimeout,
    },
    sleep: (delayMs = 0) => new Promise((resolve) => {
      safeSetTimeout(resolve, clampDelay(delayMs))
    }),
    cleanup: () => {
      for (const timeout of activeTimers) {
        clearTimeout(timeout)
      }
      activeTimers.clear()
    },
  }
}
