import type { NativeCommandFailureEvent } from '@renderer/features/native-shell/native-command-failure'
import { withSentryRenderer } from './sentry-runtime'

export function reportNativeCommandFailure(event: NativeCommandFailureEvent): void {
  // Use the existing consent/environment gate and SDK sanitizers/deduplication.
  withSentryRenderer(sentry => sentry.captureEvent(event))
}
