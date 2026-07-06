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
  // Verification gate shared across the browser_run cells of one session: a red
  // decisive checkpoint in one cell must still veto a release issued from a
  // later cell, so the guard cannot be scoped to a single invocation.
  // decisivePassed tracks whether a green decisive checkpoint currently stands,
  // so the first release can be gated on verification coverage, not just redness.
  releaseGuard: { decisiveFailed: boolean; releaseDeferred: boolean; decisivePassed: boolean }
  // Turn that last touched the guard. Sessions outlive turns (they are keyed by
  // workspace), so without a per-turn reset a consumed deferral from one turn
  // would leave the gate disarmed for every later turn in the same workspace.
  guardTurnId: string | null
  // Task-constraint checklist declared by the agent (tab.constraints), marked
  // met by passing checkpoints. Turn-scoped: reset alongside the guard.
  taskConstraints: Array<{ text: string; met: boolean }>
}

const browserRunSessions = new Map<string, BrowserRunSession>()

type BrowserRunTimerHandler = string | ((...args: unknown[]) => void)

type BrowserRunSandboxTimers = {
  setTimeout: (
    handler: BrowserRunTimerHandler,
    delay?: number,
    ...args: unknown[]
  ) => ReturnType<typeof setTimeout>
  clearTimeout: (timeout?: ReturnType<typeof setTimeout>) => void
}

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
    releaseGuard: { decisiveFailed: false, releaseDeferred: false, decisivePassed: false },
    guardTurnId: null,
    taskConstraints: [],
  }
  browserRunSessions.set(key, session)
  return session
}

export function createBrowserRunTimers(maxDelayMs: number): {
  sandboxTimers: BrowserRunSandboxTimers
  sleep: (delayMs?: number) => Promise<void>
  cleanup: () => void
} {
  const activeTimers = new Set<ReturnType<typeof setTimeout>>()
  const clampDelay = (delayMs: unknown): number => (
    Math.max(0, Math.min(Number(delayMs) || 0, maxDelayMs))
  )

  const safeSetTimeout: BrowserRunSandboxTimers['setTimeout'] = (handler, delay, ...args) => {
    const timeout = setTimeout(() => {
      activeTimers.delete(timeout)
      if (typeof handler === 'function') {
        handler(...args)
      }
    }, clampDelay(delay))
    activeTimers.add(timeout)
    return timeout
  }

  const safeClearTimeout: BrowserRunSandboxTimers['clearTimeout'] = (timeout) => {
    if (timeout) activeTimers.delete(timeout)
    clearTimeout(timeout)
  }

  return {
    sandboxTimers: {
      setTimeout: safeSetTimeout,
      clearTimeout: safeClearTimeout,
    },
    sleep: (delayMs = 0) => new Promise((resolve) => {
      safeSetTimeout(() => resolve(), clampDelay(delayMs))
    }),
    cleanup: () => {
      for (const timeout of activeTimers) {
        clearTimeout(timeout)
      }
      activeTimers.clear()
    },
  }
}
