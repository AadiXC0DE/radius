// Pre-submit connect gate.
//
// A provider that is not connected cannot run a turn: the request goes out,
// the provider answers 401, and the user reads a transport error. Before a
// send is dispatched the composer asks this gate whether the selected provider
// is connected. When it is not, the send is held (composer untouched) and a
// banner above the composer offers to connect. The held send goes out by
// itself as soon as the provider reports connected, however that happened:
// the banner's own sign-in, Settings, or a login in a terminal.
//
// The status the composer holds can lag a login done outside Radius, which
// nothing broadcasts. So before holding, and whenever the window regains focus
// while a send is held, the gate asks the main process for the current status.
//
// Like the stale-resume gate, the hook is surface-agnostic: `held` is opaque,
// and callers supply the connection status, the connect call, and what "proceed" does.

import * as React from 'react'

import { useLatestRef } from '@renderer/shared/hooks/use-latest-ref'
import {
  agentConnectPromptForProvider,
  type AgentConnectionStatusMap,
  type AgentConnectPrompt,
} from '@shared/agent-auth/connect-prompt'
import type { BrowserShellAgentHarnessConnectResponse } from '@shared/agent-auth/contracts'

export interface AgentConnectBannerState {
  prompt: AgentConnectPrompt
  /** A sign-in started from this banner is in flight; connecting again restarts it. */
  busy: boolean
  error: string | null
  onConnect: () => void
  onDismiss: () => void
}

export interface UseAgentConnectGateOptions<T> {
  /** Provider id → connected, the map the model picker is built from. */
  connectionStatus: AgentConnectionStatusMap | null | undefined
  /**
   * Identifies what a held send belongs to (the conversation). A held send is
   * dropped when this changes, so it can never be delivered somewhere else.
   */
  scopeKey: string | null | undefined
  /** Start the provider's sign-in. Resolves once it is running, not when the user is done. */
  connect: (provider: string) => Promise<BrowserShellAgentHarnessConnectResponse>
  /** Re-read the provider's status now, without starting a sign-in. */
  check: (provider: string) => Promise<BrowserShellAgentHarnessConnectResponse>
  openSettings: () => void
  onProceed: (held: T) => void
  /** Called when a send is held, e.g. to clear an error left by an earlier try. */
  onHold?: () => void
}

export interface AgentConnectGate<T> {
  /**
   * Evaluate a send about to dispatch. Resolves true when the send was held:
   * the caller must stop and leave the composer as it is. A send is only ever
   * held on an explicit "disconnected"; when a fresh status cannot be read,
   * the one the composer already has decides.
   */
  gate: (held: T, provider: string | null | undefined) => Promise<boolean>
  banner: AgentConnectBannerState | null
}

/** A status read must not stall a send for longer than this. */
const CONNECT_CHECK_TIMEOUT_MS = 4_000

interface HeldConnectSend<T> {
  held: T
  prompt: AgentConnectPrompt
}

export function useAgentConnectGate<T>(options: UseAgentConnectGateOptions<T>): AgentConnectGate<T> {
  const optionsRef = useLatestRef(options)

  const [pending, setPendingState] = React.useState<HeldConnectSend<T> | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  // Mirrors `pending` so a release can never deliver the same send twice (the
  // sign-in result and the status broadcast both arrive on success).
  const pendingRef = React.useRef<HeldConnectSend<T> | null>(null)
  // Only the newest sign-in attempt may report back: starting a second one
  // cancels the first, whose late "not connected" must not clear `busy`.
  const connectAttemptRef = React.useRef(0)

  const setPending = React.useCallback((next: HeldConnectSend<T> | null) => {
    pendingRef.current = next
    connectAttemptRef.current += 1
    setPendingState(next)
    setBusy(false)
    setError(null)
  }, [])

  const release = React.useCallback(() => {
    const current = pendingRef.current
    if (!current) return
    setPending(null)
    optionsRef.current.onProceed(current.held)
  }, [optionsRef, setPending])

  const isConnectedNow = React.useCallback(async (provider: string): Promise<boolean> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const result = await Promise.race([
        optionsRef.current.check(provider),
        new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), CONNECT_CHECK_TIMEOUT_MS) }),
      ])
      return result?.status === 'connected'
    } catch {
      return false
    } finally {
      clearTimeout(timer)
    }
  }, [optionsRef])

  // A second Enter while the status is being read must not become a second send.
  const checkingRef = React.useRef(false)
  const gate = React.useCallback(async (held: T, provider: string | null | undefined) => {
    const prompt = agentConnectPromptForProvider(provider, optionsRef.current.connectionStatus)
    if (prompt) {
      if (checkingRef.current) return true
      checkingRef.current = true
      let connected = false
      try {
        // The composer's status says disconnected; make sure that is still true.
        connected = await isConnectedNow(prompt.provider)
      } finally {
        checkingRef.current = false
      }
      if (!connected) {
        setPending({ held, prompt })
        optionsRef.current.onHold?.()
        return true
      }
    }
    // This send is going out; whatever was held before it is superseded.
    if (pendingRef.current) setPending(null)
    return false
  }, [isConnectedNow, optionsRef, setPending])

  const heldProvider = pending?.prompt.provider
  const heldProviderConnected = heldProvider ? options.connectionStatus?.[heldProvider] === true : false
  React.useEffect(() => {
    if (heldProviderConnected) release()
  }, [heldProviderConnected, release])

  // Coming back to the window is when a login done elsewhere would be news.
  React.useEffect(() => {
    if (!heldProvider || typeof window === 'undefined') return undefined
    const recheck = () => {
      void isConnectedNow(heldProvider).then((connected) => {
        if (connected && pendingRef.current?.prompt.provider === heldProvider) release()
      })
    }
    window.addEventListener('focus', recheck)
    return () => window.removeEventListener('focus', recheck)
  }, [heldProvider, isConnectedNow, release])

  const scopeKey = options.scopeKey ?? null
  const scopeKeyRef = React.useRef(scopeKey)
  React.useEffect(() => {
    if (scopeKeyRef.current === scopeKey) return
    scopeKeyRef.current = scopeKey
    if (pendingRef.current) setPending(null)
  }, [scopeKey, setPending])

  const onConnect = React.useCallback(() => {
    const current = pendingRef.current
    if (!current) return
    if (current.prompt.action === 'settings') {
      optionsRef.current.openSettings()
      return
    }
    const provider = current.prompt.provider
    const attempt = ++connectAttemptRef.current
    setBusy(true)
    setError(null)
    void optionsRef.current.connect(provider)
      .catch((cause): BrowserShellAgentHarnessConnectResponse => ({
        status: 'error',
        message: cause instanceof Error ? cause.message : String(cause),
      }))
      .then((result) => {
        // Dismissed, superseded, restarted, or already released by the status
        // broadcast.
        if (connectAttemptRef.current !== attempt || pendingRef.current?.prompt.provider !== provider) return
        // `started`: the user is signing in; the status change releases the send.
        if (result.status === 'started') return
        setBusy(false)
        if (result.status === 'connected') release()
        else if (result.status === 'needs-settings') optionsRef.current.openSettings()
        else if (result.status === 'error') setError(result.message || 'Sign-in failed. Try again.')
      })
  }, [optionsRef, release])

  const onDismiss = React.useCallback(() => setPending(null), [setPending])

  const banner = React.useMemo<AgentConnectBannerState | null>(() => (
    pending ? { prompt: pending.prompt, busy, error, onConnect, onDismiss } : null
  ), [busy, error, onConnect, onDismiss, pending])

  return { gate, banner }
}
