import { usePageInputFocus } from '@renderer/internal-pages/shared/use-page-input-focus'

/** Native guest focus can arrive before React subscribes to terminal:focus.
 * Recover it on mount and on real page activation, never from a timer or a
 * background terminal becoming ready. Blur cancels an unconsumed request. */
export function useTerminalPageFocus({
  enabled,
  requestFocus,
  cancelFocus,
}: {
  enabled: boolean
  requestFocus: () => void
  cancelFocus: () => void
}): void {
  usePageInputFocus({ enabled, focusDefault: requestFocus, cancelPendingFocus: cancelFocus })
}
