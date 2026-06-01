export function getAutomaticResubmitAction({ hasAlreadyReverted, skipConfirmation, defaultAction, isActiveTurnInFlight = false, }) {
    if (isActiveTurnInFlight) {
        return 'continueAndRevert';
    }
    if (hasAlreadyReverted) {
        return 'continueWithoutRevert';
    }
    if (!skipConfirmation) {
        return null;
    }
    return defaultAction === 'cancel' ? 'continueAndRevert' : defaultAction;
}
