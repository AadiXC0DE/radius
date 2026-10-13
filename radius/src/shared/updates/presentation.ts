import type { BrowserShellUpdateState, BrowserShellUpdateStatus } from './contracts'

export interface BrowserUpdatePresentation {
  visible: boolean
  busy: boolean
  label: 'Update' | 'Restart'
  tooltip: string
}

const VISIBLE_UPDATE_STATUSES = new Set<BrowserShellUpdateStatus>([
  'update-available', 'forced-update-required', 'downloading',
  'downloaded', 'ready-to-install', 'installing',
])

function isActionableUpdateButtonState(state: BrowserShellUpdateState): boolean {
  return state.updateChecksEnabled
    && state.channel === state.requestedChannel
    && VISIBLE_UPDATE_STATUSES.has(state.status)
    && Boolean(state.canDownload || state.canInstall
      || state.status === 'downloading' || state.status === 'installing')
}

export function isDevUpdateButtonPreview(state: BrowserShellUpdateState): boolean {
  return state.dev?.forceUpdateButtonVisible === true && !isActionableUpdateButtonState(state)
}

export function shouldShowUpdateButton(state: BrowserShellUpdateState | null): state is BrowserShellUpdateState {
  return state !== null && (state.dev?.forceUpdateButtonVisible === true || isActionableUpdateButtonState(state))
}

export function getButtonLabel(state: BrowserShellUpdateState): BrowserUpdatePresentation['label'] {
  return state.status === 'downloaded' || state.status === 'ready-to-install' ? 'Restart' : 'Update'
}

export function getTooltipTitle(state: BrowserShellUpdateState): string {
  if (isDevUpdateButtonPreview(state)) return 'Update button preview'
  if (state.status === 'downloaded' || state.status === 'ready-to-install') return 'Restart to install update'
  if (state.status === 'downloading') {
    return typeof state.progress === 'number' && Number.isFinite(state.progress)
      ? `Downloading update ${Math.round(Math.max(0, Math.min(100, state.progress)))}%`
      : 'Downloading update'
  }
  if (state.status === 'installing') return 'Installing update'
  return state.version ? `Update to ${state.version}` : 'Update available'
}

export function resolveBrowserUpdatePresentation(
  state: BrowserShellUpdateState | null,
  actionPending = false,
): BrowserUpdatePresentation {
  return {
    visible: shouldShowUpdateButton(state),
    busy: actionPending || state?.status === 'downloading' || state?.status === 'installing',
    label: state ? getButtonLabel(state) : 'Update',
    tooltip: state ? getTooltipTitle(state) : 'Update available',
  }
}
