import type { ResubmitAction } from './ConfirmResubmitDialog'

interface AutomaticResubmitActionOptions {
  hasAlreadyReverted: boolean
  skipConfirmation: boolean
  defaultAction: ResubmitAction
  isActiveTurnInFlight?: boolean
}

export function getAutomaticResubmitAction({
  hasAlreadyReverted,
  skipConfirmation,
  defaultAction,
  isActiveTurnInFlight = false,
}: AutomaticResubmitActionOptions): Exclude<ResubmitAction, 'cancel'> | null {
  if (isActiveTurnInFlight) {
    return 'continueAndRevert'
  }

  if (hasAlreadyReverted) {
    return 'continueWithoutRevert'
  }

  if (!skipConfirmation) {
    return null
  }

  return defaultAction === 'cancel' ? 'continueAndRevert' : defaultAction
}
