import type { NativeSettingsAction, NativeSettingsPaneSnapshot, SettingsSectionId } from './types'

/** The canonical Radius vault is not implemented. Profile-owned imported
 * logins and an engine password-manager URL are not evidence of vault support.
 * Keep this a product capability gate, not a user preference or dev override.
 */
export function isSettingsSectionAvailable(section: SettingsSectionId): boolean {
  return section !== 'passwords'
}

/** Reject stale native actions as well as hiding their presentation. This only
 * gates Settings management entry points; password imports are independent.
 */
export function isSettingsActionAvailable(action: NativeSettingsAction): boolean {
  if (action.type === 'saved-data') return action.kind !== 'passwords'
  if (action.type === 'select-section' || action.type === 'open-electron-section') {
    return isSettingsSectionAvailable(action.section)
  }
  if (action.type === 'open-profile-url') {
    try {
      const url = new URL(action.url)
      if (url.protocol === 'radius:' || url.protocol === 'chrome:') {
        return url.hostname !== 'password-manager'
          && !(url.hostname === 'settings' && /^\/passwords(?:\/|$)/.test(url.pathname))
      }
    } catch { /* Other URL validation belongs to the profile URL handler. */ }
  }
  return true
}

/** Never serialize the unavailable pane (or its library child), even when an
 * older navigation/import callback asks to restore it. Autofill uses the same
 * saved-data pane id and must remain available.
 */
export function removeUnavailableSettingsPanes(
  panes: Partial<Record<SettingsSectionId, NativeSettingsPaneSnapshot>>,
  requestedSection: SettingsSectionId,
): SettingsSectionId {
  for (const pane of Object.values(panes)) {
    if (!isSettingsSectionAvailable(pane.id)
      || (pane.parentPaneId && !isSettingsSectionAvailable(pane.parentPaneId))) {
      delete panes[pane.id]
    }
  }
  return panes[requestedSection] ? requestedSection : 'general'
}
