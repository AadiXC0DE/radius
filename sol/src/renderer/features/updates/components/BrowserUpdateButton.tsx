import { Download, Loader2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import Tooltip from '@renderer/components/native-tooltip'
import type {
  BrowserShellUpdateState,
  BrowserShellUpdateStatus,
} from '@shared/updates/contracts'

type BrowserUpdateButtonVariant = 'icon' | 'pill'

type BrowserUpdateButtonProps = {
  variant?: BrowserUpdateButtonVariant
}

const VISIBLE_UPDATE_STATUSES = new Set<BrowserShellUpdateStatus>([
  'update-available',
  'forced-update-required',
  'downloading',
  'downloaded',
  'ready-to-install',
  'installing',
])

function isSameRequestedChannel(state: BrowserShellUpdateState): boolean {
  return state.channel === state.requestedChannel
}

function isActionableUpdateButtonState(state: BrowserShellUpdateState): boolean {
  if (!state.updateChecksEnabled) return false
  if (!isSameRequestedChannel(state)) return false
  if (!VISIBLE_UPDATE_STATUSES.has(state.status)) return false
  return Boolean(
    state.canDownload ||
    state.canInstall ||
    state.status === 'downloading' ||
    state.status === 'installing',
  )
}

function isDevUpdateButtonPreview(state: BrowserShellUpdateState): boolean {
  return state.dev?.forceUpdateButtonVisible === true && !isActionableUpdateButtonState(state)
}

function shouldShowUpdateButton(state: BrowserShellUpdateState | null): state is BrowserShellUpdateState {
  if (!state) return false
  if (state.dev?.forceUpdateButtonVisible === true) return true
  return isActionableUpdateButtonState(state)
}

function getButtonLabel(state: BrowserShellUpdateState): string {
  if (state.status === 'downloaded' || state.status === 'ready-to-install') {
    return 'Restart'
  }
  return 'Update'
}

function getTooltipTitle(state: BrowserShellUpdateState): string {
  if (isDevUpdateButtonPreview(state)) {
    return 'Update button preview'
  }
  if (state.status === 'downloaded' || state.status === 'ready-to-install') {
    return 'Restart to install update'
  }
  if (state.status === 'downloading') {
    return state.progress !== undefined
      ? `Downloading update ${Math.round(state.progress)}%`
      : 'Downloading update'
  }
  if (state.status === 'installing') {
    return 'Installing update'
  }
  return state.version ? `Update to ${state.version}` : 'Update available'
}

export function BrowserUpdateButton({ variant = 'pill' }: BrowserUpdateButtonProps) {
  const [state, setState] = useState<BrowserShellUpdateState | null>(null)
  const [actionPending, setActionPending] = useState(false)

  useEffect(() => {
    let cancelled = false
    const updatesApi = window.browserShell.updates

    void updatesApi.getState()
      .then((nextState) => {
        if (!cancelled) {
          setState(nextState)
        }
      })
      .catch((error) => {
        console.error('[browser-update-button] Failed to read update state', error)
      })

    const unsubscribe = updatesApi.onState((nextState) => {
      setState(nextState)
    })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  const visibleState = shouldShowUpdateButton(state) ? state : null
  const busy = actionPending || visibleState?.status === 'downloading' || visibleState?.status === 'installing'
  const label = visibleState ? getButtonLabel(visibleState) : 'Update'
  const tooltipTitle = visibleState ? getTooltipTitle(visibleState) : 'Update available'
  const className = useMemo(
    () => [
      'browser-update-button',
      `browser-update-button--${variant}`,
      busy ? 'browser-update-button--busy' : '',
    ].filter(Boolean).join(' '),
    [busy, variant],
  )

  const runUpdateAction = useCallback(() => {
    if (!visibleState || busy) return
    if (isDevUpdateButtonPreview(visibleState)) {
      console.info('[browser-update-button] Dev update button preview clicked')
      return
    }

    const updatesApi = window.browserShell.updates
    const action = visibleState.canInstall ||
      visibleState.status === 'downloaded' ||
      visibleState.status === 'ready-to-install'
      ? updatesApi.install()
      : updatesApi.download()

    setActionPending(true)
    void action
      .then((result) => {
        setState(result.state)
      })
      .catch((error) => {
        console.error('[browser-update-button] Update action failed', error)
      })
      .finally(() => {
        setActionPending(false)
      })
  }, [busy, visibleState])

  if (!visibleState) return null

  return (
    <Tooltip title={tooltipTitle}>
      <div
        className={`browser-update-button-shell browser-update-button-shell--${variant}`}
      >
        <button
          type="button"
          className={className}
          aria-label={tooltipTitle}
          data-update-status={visibleState.status}
          disabled={busy}
          onClick={runUpdateAction}
        >
          {variant === 'icon' ? (
            busy ? (
              <Loader2 className="browser-update-button__icon browser-update-button__spinner" aria-hidden="true" />
            ) : (
              <Download className="browser-update-button__icon" aria-hidden="true" />
            )
          ) : (
            <span className="browser-update-button__label">{label}</span>
          )}
        </button>
      </div>
    </Tooltip>
  )
}
