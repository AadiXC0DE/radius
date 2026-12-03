import type {
  NativeBrowserShellCommandResult,
  NativeBrowserShellIntent,
  NativeBrowserShellState,
} from '@shared/native-shell/contracts'

const KNOWN_REJECTION_REASONS: Readonly<Record<string, string>> = {
  'The permission prompt is no longer available.': 'prompt-unavailable',
  'The permission prompt could not be opened.': 'prompt-open-failed',
  'The active tab no longer exists.': 'tab-missing',
  'The dragged tab no longer exists.': 'dragged-tab-missing',
  'The drop target no longer exists.': 'drop-target-missing',
  'The drop target group no longer exists.': 'drop-target-group-missing',
  'The tab move was not committed.': 'move-not-committed',
  'The dragged tab group no longer exists.': 'dragged-group-missing',
  'The site control target has changed.': 'site-control-changed',
  'The site is no longer active.': 'site-not-active',
  'The native site menu is not available.': 'site-menu-unavailable',
  'The bookmark item no longer exists.': 'bookmark-missing',
  'The bookmark command could not be completed.': 'bookmark-command-failed',
}

/** Map fixed renderer rejection strings to bounded codes; never leak arbitrary text. */
export function classifyNativeCommandRejection(message: string | null | undefined): string {
  if (!message) return 'none'
  return KNOWN_REJECTION_REASONS[message] ?? 'other'
}

/** Expected UI click-vs-dismiss races that should not create Sentry error issues. */
export function isExpectedNativeCommandRejection(
  intent: NativeBrowserShellIntent,
  result: NativeBrowserShellCommandResult,
): boolean {
  return intent.action === 'open-permission-prompt'
    && result.status === 'rejected'
    && classifyNativeCommandRejection(result.message) === 'prompt-unavailable'
}

// Deliberately exclude message/error, tab/group IDs, URLs, titles, and intent
// payloads. Rejection text can contain user data or internal filesystem paths.
export function nativeCommandFailureEvent(
  intent: NativeBrowserShellIntent,
  result: NativeBrowserShellCommandResult,
  currentState?: Pick<NativeBrowserShellState, 'revision' | 'nativeRevision' | 'nativeLayoutRevision'>,
) {
  const rejectionReason = classifyNativeCommandRejection(result.message)
  const revisionStale = currentState
    ? intent.sourceNativeRevision !== currentState.nativeRevision
      || intent.sourceNativeLayoutRevision !== currentState.nativeLayoutRevision
    : undefined
  return {
    message: 'Native browser command failed',
    level: 'error' as const,
    fingerprint: ['radius-native-command-failure', intent.action, result.status],
    tags: {
      component: 'native-shell',
      action: intent.action,
      status: result.status,
      ...(rejectionReason !== 'none' ? { rejectionReason } : {}),
      ...(revisionStale !== undefined ? { revisionStale: String(revisionStale) } : {}),
    },
    contexts: { nativeCommand: {
      sourceRevision: intent.sourceRevision,
      sourceNativeRevision: intent.sourceNativeRevision,
      sourceNativeLayoutRevision: intent.sourceNativeLayoutRevision,
      ...(currentState ? {
        currentRevision: currentState.revision,
        currentNativeRevision: currentState.nativeRevision,
        currentNativeLayoutRevision: currentState.nativeLayoutRevision,
        revisionStale,
      } : {}),
      rejectionReason,
    } },
  }
}

export type NativeCommandFailureEvent = ReturnType<typeof nativeCommandFailureEvent>
