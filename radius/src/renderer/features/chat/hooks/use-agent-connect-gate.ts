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
// Delivering a held send clears the composer, so the send is given up if the
// draft is edited while it waits; the banner stays so the user can still
// connect.
//
// The model picker's "Connect <provider>" button opens the same banner with
// the sign-in already running and nothing held, after giving the sign-in
// pop-up time to appear; it closes once the provider is connected.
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
  agentConnectPromptFor,
  agentConnectPromptForProvider,
  type AgentConnectionStatusMap,
  type AgentConnectPrompt,
} from '@shared/agent-auth/connect-prompt'
import type { BrowserShellAgentHarnessConnectResponse } from '@shared/agent-auth/contracts'

import type { StaleResumeGate } from './use-stale-resume-gate'

export interface AgentConnectBannerState {
  prompt: AgentConnectPrompt
  /** A message is waiting on this provider and sends once it is connected. */
  holdsMessage: boolean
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
  /** Called when connecting becomes pending, even while the banner is deferred. */
  onHold?: () => void
}

export interface AgentConnectGate<T> {
  /**
   * Evaluate a send about to dispatch. Resolves true when the send was held:
   * the caller must stop and leave the composer as it is. A send is only ever
   * held on an explicit "disconnected"; when a fresh status cannot be read,
   * the one the composer already has decides. A send that went out of date
   * while its status was read (the conversation changed, or a newer send went
   * out) is stopped, not held.
   */
  gate: (held: T, provider: string | null | undefined) => Promise<boolean>
  /**
   * Start connecting a provider without a send, as the model picker's connect
   * button does: sign-in starts immediately and the banner is debounced. A send already
   * held for this provider stays held; one held for another provider is
   * dropped, since connecting this provider cannot deliver it.
   */
  requestConnect: (provider: string) => void
  /**
   * The composer's draft changed: its text was edited, or an attachment was
   * added or removed. Delivering a held send clears the composer, so a send
   * held from an earlier draft is given up rather than wipe out what the user
   * has written since. The banner stays, without the promise to send.
   */
  draftChanged: () => void
  /**
   * Advances on every `draftChanged`. A surface that still has to wait before
   * it clears the composer for a released send reads it at release and again
   * after the wait, and drops the send if it moved.
   */
  draftVersion: () => number
  banner: AgentConnectBannerState | null
}

/**
 * Deliver a send the connect gate released, on a surface whose send path runs
 * its gates before this point. The connect gate held the send before the
 * stale-resume gate saw it, so that warning still has to run: the send goes
 * out only when the stale-resume gate does not hold it in turn.
 */
export async function deliverConnectHeldSend<T>(held: T, options: {
  staleResumeGate: Pick<StaleResumeGate<T>, 'gate'> | null | undefined
  conversationId: string
  provider: string
  /**
   * False once the surface shows another conversation or the draft changed
   * while the warning was checked; the send is then dropped, since delivering
   * it clears the composer.
   */
  isStillCurrent: () => boolean
  send: (held: T) => void
}): Promise<void> {
  const heldForWarning = options.staleResumeGate
    ? await options.staleResumeGate.gate(held, options.conversationId, options.provider)
    : false
  if (!heldForWarning && options.isStillCurrent()) options.send(held)
}

/**
 * Whether the composer still holds the draft a held send was made from.
 * Delivering a held send clears the composer, which is only right while it
 * does; once the draft has moved on, the send may still go out but must leave
 * the composer alone. `heldDraftVersion` is the gate's draft version read
 * when the send started, before any wait.
 */
export function heldSendOwnsDraft(
  heldDraftVersion: number | undefined,
  currentDraftVersion: number | undefined,
): boolean {
  return heldDraftVersion === undefined || heldDraftVersion === currentDraftVersion
}

/** A status read must not stall a send for longer than this. */
const CONNECT_CHECK_TIMEOUT_MS = 4_000

/** Give the authentication pop-up time to appear before showing its fallback. */
export const CONNECT_BANNER_DEBOUNCE_MS = 1_000

interface PendingConnect<T> {
  /** The send waiting on the provider; null when the banner was opened without one. */
  held: { value: T } | null
  prompt: AgentConnectPrompt
  /** The conversation this belongs to; nothing is delivered once it changes. */
  scopeKey: string | null
}

export function useAgentConnectGate<T>(options: UseAgentConnectGateOptions<T>): AgentConnectGate<T> {
  const optionsRef = useLatestRef(options)

  const [pending, setPendingState] = React.useState<PendingConnect<T> | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [bannerDelayed, setBannerDelayed] = React.useState(false)
  const bannerTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const clearBannerDelay = React.useCallback(() => {
    if (bannerTimerRef.current !== null) clearTimeout(bannerTimerRef.current)
    bannerTimerRef.current = null
    setBannerDelayed(false)
  }, [])
  // Mirrors `pending` so a release can never deliver the same send twice (the
  // sign-in result and the status broadcast both arrive on success).
  const pendingRef = React.useRef<PendingConnect<T> | null>(null)
  // Only the newest sign-in attempt may report back: starting a second one
  // cancels the first, whose late "not connected" must not clear `busy`.
  const connectAttemptRef = React.useRef(0)
  // Advances on every send that reaches the gate and every change to what is
  // pending, so a status read that was in flight across one can tell its
  // answer is about an older state.
  const epochRef = React.useRef(0)

  React.useEffect(() => () => {
    if (bannerTimerRef.current !== null) clearTimeout(bannerTimerRef.current)
    connectAttemptRef.current += 1
  }, [])

  const setPending = React.useCallback((next: PendingConnect<T> | null) => {
    // The same provider is still being connected: a sign-in in flight carries on.
    const sameProvider = !!next && pendingRef.current?.prompt.provider === next.prompt.provider
    pendingRef.current = next
    epochRef.current += 1
    setPendingState(next)
    // A held send needs an actionable prompt immediately. Replacing or
    // clearing the pending connection must also cancel its delayed banner.
    if (!sameProvider || next?.held) clearBannerDelay()
    if (sameProvider) return
    connectAttemptRef.current += 1
    setBusy(false)
    setError(null)
  }, [clearBannerDelay])

  const release = React.useCallback(() => {
    const current = pendingRef.current
    if (!current) return
    setPending(null)
    // `onProceed` sends into whatever conversation is open now, so a send held
    // in another one is dropped instead.
    if (current.held && current.scopeKey === (optionsRef.current.scopeKey ?? null)) {
      optionsRef.current.onProceed(current.held.value)
    }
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

  // A second Enter while the status is being read must not become a second
  // send. Scoped to the conversation, so a read left over from another one
  // cannot swallow a send made here.
  const checkingRef = React.useRef<{ scopeKey: string | null } | null>(null)
  const gate = React.useCallback(async (held: T, provider: string | null | undefined) => {
    const prompt = agentConnectPromptForProvider(provider, optionsRef.current.connectionStatus)
    if (prompt) {
      const scopeKey = optionsRef.current.scopeKey ?? null
      if (checkingRef.current?.scopeKey === scopeKey) return true
      const checking = { scopeKey }
      checkingRef.current = checking
      const epoch = ++epochRef.current
      let connected = false
      try {
        // The composer's status says disconnected; make sure that is still true.
        connected = await isConnectedNow(prompt.provider)
      } finally {
        if (checkingRef.current === checking) checkingRef.current = null
      }
      // The read took a moment. If the conversation changed meanwhile, a newer
      // send went out, or the banner was opened, dismissed or replaced, this
      // send is out of date whatever the answer: stop it, and do not hold it
      // where it could be delivered later.
      if ((optionsRef.current.scopeKey ?? null) !== scopeKey || epochRef.current !== epoch) return true
      if (!connected) {
        setPending({ held: { value: held }, prompt, scopeKey })
        optionsRef.current.onHold?.()
        return true
      }
    } else {
      // A send that needs no status read still supersedes one waiting on a read.
      epochRef.current += 1
    }
    // This send is going out; a send held before it is superseded.
    if (pendingRef.current?.held) setPending(null)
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

  const startSignIn = React.useCallback((provider: string) => {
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
        clearBannerDelay()
        setBusy(false)
        if (result.status === 'connected') release()
        else if (result.status === 'needs-settings') optionsRef.current.openSettings()
        else if (result.status === 'error') setError(result.message || 'Sign-in failed. Try again.')
      })
  }, [clearBannerDelay, optionsRef, release])

  const onConnect = React.useCallback(() => {
    const current = pendingRef.current
    if (!current) return
    if (current.prompt.action === 'settings') optionsRef.current.openSettings()
    else startSignIn(current.prompt.provider)
  }, [optionsRef, startSignIn])

  const requestConnect = React.useCallback((provider: string) => {
    const prompt = agentConnectPromptFor(provider)
    // An API-key provider has no sign-in to run; Settings is where the key goes.
    if (prompt.action === 'settings') {
      // Choosing another provider gives up a message held for a different one.
      if (pendingRef.current?.held && pendingRef.current.prompt.provider !== provider) setPending(null)
      optionsRef.current.openSettings()
      return
    }
    const sameProvider = pendingRef.current?.prompt.provider === provider
    const delayBanner = !sameProvider || bannerTimerRef.current !== null
    if (!sameProvider) {
      setPending({ held: null, prompt, scopeKey: optionsRef.current.scopeKey ?? null })
      optionsRef.current.onHold?.()
    }
    // Repeated requests restart the debounce, but an already visible prompt
    // stays visible. Only presentation waits; the sign-in call starts now.
    if (delayBanner) {
      clearBannerDelay()
      setBannerDelayed(true)
      bannerTimerRef.current = setTimeout(clearBannerDelay, CONNECT_BANNER_DEBOUNCE_MS)
    }
    startSignIn(provider)
  }, [clearBannerDelay, optionsRef, setPending, startSignIn])

  const draftVersionRef = React.useRef(0)
  const draftVersion = React.useCallback(() => draftVersionRef.current, [])
  const draftChanged = React.useCallback(() => {
    draftVersionRef.current += 1
    // A status read still out belongs to the draft as it was.
    epochRef.current += 1
    const current = pendingRef.current
    if (current?.held) setPending({ ...current, held: null })
  }, [setPending])

  const onDismiss = React.useCallback(() => setPending(null), [setPending])

  const banner = React.useMemo<AgentConnectBannerState | null>(() => (
    pending && !bannerDelayed
      ? { prompt: pending.prompt, holdsMessage: !!pending.held, busy, error, onConnect, onDismiss }
      : null
  ), [bannerDelayed, busy, error, onConnect, onDismiss, pending])

  return { gate, requestConnect, draftChanged, draftVersion, banner }
}
