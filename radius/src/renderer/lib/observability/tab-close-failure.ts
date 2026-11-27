import {
  nativeTabCloseFailureAttachment,
  nativeTabCloseFailureEvent,
  type NativeTabCloseFailure,
} from '@renderer/features/native-shell/native-tab-close-failure'
import { withSentryRenderer } from './sentry-runtime'

export function reportNativeTabCloseFailure(failure: NativeTabCloseFailure): void {
  // No client throttling: each native acknowledgement that confirms the failure
  // gets an event, including cancellations and duplicate/overlapping closes.
  withSentryRenderer((sentry) => sentry.captureEvent(nativeTabCloseFailureEvent(failure), {
    attachments: [nativeTabCloseFailureAttachment(failure)],
  }))
}
