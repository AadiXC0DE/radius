import type { NativeBrowserShellCommandResult, NativeBrowserShellIntent } from '@shared/native-shell/contracts'

// Deliberately exclude message/error, tab/group IDs, URLs, titles, and intent
// payloads. Rejection text can contain user data or internal filesystem paths.
export function nativeCommandFailureEvent(
  intent: NativeBrowserShellIntent,
  result: NativeBrowserShellCommandResult,
) {
  return {
    message: 'Native browser command failed',
    level: 'error' as const,
    fingerprint: ['radius-native-command-failure', intent.action, result.status],
    tags: { component: 'native-shell', action: intent.action, status: result.status },
    contexts: { nativeCommand: {
      sourceRevision: intent.sourceRevision,
      sourceNativeRevision: intent.sourceNativeRevision,
      sourceNativeLayoutRevision: intent.sourceNativeLayoutRevision,
    } },
  }
}

export type NativeCommandFailureEvent = ReturnType<typeof nativeCommandFailureEvent>
