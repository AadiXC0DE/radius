/**
 * BrowserShellChatErrorBanner — popover-style error banner shown above
 * the chat input when `useChatSession` reports a non-credits error.
 *
 * Mirrors the desktop's `ChatErrorBanner.tsx` shape:
 *   - Classifies via `classifyChatError` from `@inspector/chat-core`.
 *   - Auto-retries `provider_outage` errors with exponential backoff
 *     (`scheduleRetry` + `getRetryDelay`).
 *   - Wires `retryOnReconnect` for `network_error` so the retry fires
 *     once the browser regains connectivity.
 *   - Cmd/Ctrl+Enter triggers a manual retry while the banner is shown.
 *   - Suppresses `credits_exhausted` (browser-shell has no credits UX
 *     yet; matches the desktop's deferral to `CreditsExhaustedBanner`).
 *   - Provider labels resolved via `getProviderLabel` so the bundled
 *     runtime gets product copy while backend-specific provider ids can
 *     still pass through.
 *
 * Browser-shell omits the desktop's "copy request id" affordance because
 * the streaming session doesn't surface a request id in `error` today.
 */

import * as React from 'react'
import { AlertTriangle, Command, CornerDownLeft } from 'lucide-react'

import {
  classifyChatError,
  getRetryDelay,
  retryOnReconnect,
  scheduleRetry,
  type ClassifiedChatError,
} from '@inspector/chat-core'

import {
  getPropagatedProviderErrorMessage,
  getProviderLabel,
} from './chat-surface.helpers'
import { ChatStatusBanner, ChatStatusBannerAction } from './chat-status-banner'

interface BrowserShellChatErrorBannerProps {
  error: Error | null
  onRetry: () => void
  onDismiss: () => void
}

interface BetaHeadersActionState {
  error: Error | null
  pending: boolean
  failure: string | null
}

function getProviderErrorTitle(providerLabel: string | null): string {
  return providerLabel ? `${providerLabel} Error` : 'AI Provider Error'
}

function getCopy(
  classified: ClassifiedChatError,
  propagatedProviderMessage: string | null,
): { title: string; description: React.ReactNode } {
  const providerLabel = getProviderLabel(classified.provider)
  switch (classified.category) {
    case 'credits_exhausted':
      return propagatedProviderMessage
        ? {
            title: getProviderErrorTitle(providerLabel),
            description: propagatedProviderMessage,
          }
        : { title: '', description: '' }
    case 'provider_outage':
      return {
        title: getProviderErrorTitle(providerLabel),
        description: propagatedProviderMessage ?? (providerLabel
          ? `The request to ${providerLabel} failed. Retrying automatically…`
          : 'The request to the AI provider failed. Retrying automatically…'),
      }
    case 'network_error':
      return {
        title: 'Connection Lost',
        description: propagatedProviderMessage ?? 'Check your internet connection. Will retry when reconnected.',
      }
    case 'claude_code_beta_headers':
      return {
        title: 'Something went wrong',
        description: 'We couldn’t send your message. Try again to continue.',
      }
    case 'inspector_outage':
    default:
      if (propagatedProviderMessage) {
        return {
          title: getProviderErrorTitle(providerLabel),
          description: propagatedProviderMessage,
        }
      }
      return {
        title: 'Internal Error',
        description: (
          <>
            Make sure you&apos;ve properly connected to your agent, or{' '}
            <a
              href="https://discord.gg/example"
              target="_blank"
              rel="noreferrer noopener"
              className="font-medium text-neutral-700 underline underline-offset-2 hover:text-neutral-900 dark:text-neutral-300 dark:hover:text-neutral-100"
            >
              contact support
            </a>{' '}
            if this issue persists.
          </>
        ),
      }
  }
}

export function BrowserShellChatErrorBanner({
  error,
  onRetry,
  onDismiss,
}: BrowserShellChatErrorBannerProps) {
  const cleanupRef = React.useRef<(() => void) | null>(null)
  const onRetryRef = React.useRef(onRetry)
  const errorRef = React.useRef(error)
  const actionInFlightErrorRef = React.useRef<Error | null>(null)
  const [betaHeadersActionState, setBetaHeadersActionState] = React.useState<BetaHeadersActionState>({
    error: null,
    pending: false,
    failure: null,
  })

  React.useLayoutEffect(() => {
    onRetryRef.current = onRetry
    errorRef.current = error
  }, [error, onRetry])

  const classified = React.useMemo<ClassifiedChatError | null>(() => {
    if (!error) return null
    // Codex renders this terminal condition, its reason, and Continue guidance
    // in the transcript. A generic reconnect/retry popup would contradict it
    // and could replay the original prompt through the retry shortcut.
    if (/Incomplete response returned, reason:\s*[^\s,]+/iu.test(error.message)) return null
    return classifyChatError(error)
  }, [error])

  React.useEffect(() => {
    return () => {
      cleanupRef.current?.()
      cleanupRef.current = null
    }
  }, [error])

  const attemptRef = React.useRef(0)
  const retryInFlightRef = React.useRef(false)

  const resetRetryState = React.useCallback(() => {
    cleanupRef.current?.()
    cleanupRef.current = null
    attemptRef.current = 0
    retryInFlightRef.current = false
  }, [])

  const handlePrimaryAction = React.useCallback(async () => {
    if (!error || !classified || actionInFlightErrorRef.current === error) return

    resetRetryState()
    if (classified?.category !== 'claude_code_beta_headers') {
      onRetryRef.current()
      return
    }

    actionInFlightErrorRef.current = error
    setBetaHeadersActionState({ error, pending: true, failure: null })
    try {
      await window.browserShell.updateSettingsPreferences({
        claudeCodeDisableExperimentalBetas: true,
      })
      if (errorRef.current !== error) return
      onRetryRef.current()
    } catch (actionError) {
      console.error('[chat-error-banner] Failed to turn off Claude Code beta headers', actionError)
      if (errorRef.current === error) {
        setBetaHeadersActionState({
          error,
          pending: false,
          failure: 'That didn’t work. Please try again.',
        })
      }
    } finally {
      if (actionInFlightErrorRef.current === error) {
        actionInFlightErrorRef.current = null
      }
    }
  }, [classified, error, resetRetryState])

  const handlePrimaryActionRef = React.useRef(handlePrimaryAction)

  React.useLayoutEffect(() => {
    handlePrimaryActionRef.current = handlePrimaryAction
  }, [handlePrimaryAction])

  React.useEffect(() => {
    if (!classified || !error) {
      if (!retryInFlightRef.current) {
        attemptRef.current = 0
      }
      retryInFlightRef.current = false
      return
    }

    cleanupRef.current?.()
    cleanupRef.current = null

    if (classified.category === 'network_error') {
      cleanupRef.current = retryOnReconnect(() => onRetryRef.current())
    } else if (classified.autoRetry && attemptRef.current < classified.autoRetryMaxAttempts) {
      const delay = getRetryDelay(classified.retryDelayMs, attemptRef.current)
      attemptRef.current += 1
      retryInFlightRef.current = true
      cleanupRef.current = scheduleRetry(delay, () => onRetryRef.current())
    }
  }, [classified, error])

  React.useEffect(() => {
    if (!error || !classified) return
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        void handlePrimaryActionRef.current()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [classified, error])

  const propagatedProviderMessage = getPropagatedProviderErrorMessage(error?.message)

  // Credits exhausted falls through to a future credits banner; suppress
  // here so we don't show two stacked surfaces for the same condition. Pi
  // provider failures with explicit message text still use this popup so the
  // user sees the actionable provider response.
  if (classified?.category === 'credits_exhausted' && !propagatedProviderMessage) {
    return null
  }

  const copy = classified ? getCopy(classified, propagatedProviderMessage) : null

  const handleDismiss = () => {
    resetRetryState()
    onDismiss()
  }

  const show = !!(error && classified && copy)
  const actionStateIsCurrent = betaHeadersActionState.error === error
  const isTurningOffBetaHeaders = actionStateIsCurrent && betaHeadersActionState.pending
  const betaHeadersActionError = actionStateIsCurrent ? betaHeadersActionState.failure : null

  return (
    <ChatStatusBanner
      show={show}
      bannerKey="chat-error-banner"
      onDismiss={handleDismiss}
      transitionDuration={0.15}
    >
      <div className="px-4 pb-2 pr-8 pt-3">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 text-neutral-700 dark:text-neutral-300" />
          <span className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            {copy?.title}
          </span>
        </div>

        <p className="mt-1.5 text-sm leading-snug text-neutral-500 dark:text-neutral-400">
          {betaHeadersActionError ?? copy?.description}
        </p>
      </div>

      <div className="flex items-center justify-end gap-2 px-4 pb-3 pt-1">
        <ChatStatusBannerAction
          variant="secondary"
          onClick={() => void window.browserShell.openSettings({ section: 'chat' })}
        >
          Open settings
        </ChatStatusBannerAction>
        <ChatStatusBannerAction
          onClick={() => void handlePrimaryAction()}
          disabled={isTurningOffBetaHeaders}
          className="disabled:cursor-wait disabled:opacity-70"
        >
          Try again
          <span className="ml-0.5 flex items-center gap-0.5 opacity-60">
            <Command className="h-3 w-3" />
            <CornerDownLeft className="h-3 w-3" />
          </span>
        </ChatStatusBannerAction>
      </div>
    </ChatStatusBanner>
  )
}
