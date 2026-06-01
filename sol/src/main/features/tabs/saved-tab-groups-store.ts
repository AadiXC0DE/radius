import { BrowserWindow, ipcMain, session, type Session } from 'electron'

import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import {
  SAVED_TAB_GROUPS_LIST_CHANNEL,
  SAVED_TAB_GROUPS_OPEN_CHANNEL,
  SAVED_TAB_GROUPS_REMOVE_CHANNEL,
  SAVED_TAB_GROUPS_SAVE_CHANNEL,
  normalizeBrowserShellSavedTabGroup,
  normalizeBrowserShellSavedTabGroups,
  type BrowserShellSavedTabGroup,
  type BrowserShellSavedTabGroupOpenRequest,
  type BrowserShellSavedTabGroupOpenResponse,
  type BrowserShellSavedTabGroupRemoveRequest,
  type BrowserShellSavedTabGroupRemoveResponse,
  type BrowserShellSavedTabGroupSaveRequest,
  type BrowserShellSavedTabGroupsListRequest,
} from '@shared/tabs/saved-tab-groups'

type ResolveProfileId = (windowId: number) => string | null
type RegisterSavedTabGroupHandlersOptions = {
  onChanged?: (profileId: string | null) => void
}

type BrowserSavedTabGroupSession = Session & {
  getBrowserSavedTabGroups?: () => unknown[]
  saveBrowserTabGroup?: (groupId: number) => unknown
  openBrowserSavedTabGroup?: (
    id: string,
    options?: { windowId?: number },
  ) => number | null
  removeBrowserSavedTabGroup?: (id: string) => boolean
}

function profileSessionFor(profileId: string | null): BrowserSavedTabGroupSession | null {
  const registry = getProfileRegistry()
  const resolvedProfileId =
    profileId && profileId.trim() ? profileId : registry.getDefaultProfileId()
  const profile = resolvedProfileId ? registry.getProfile(resolvedProfileId) : null
  return profile ? session.fromPartition(profile.partition) as BrowserSavedTabGroupSession : null
}

export function listSavedTabGroups(
  profileId: string | null,
  request: BrowserShellSavedTabGroupsListRequest = {},
): BrowserShellSavedTabGroup[] {
  const profileSession = profileSessionFor(profileId)
  if (!profileSession?.getBrowserSavedTabGroups) return []
  try {
    return normalizeBrowserShellSavedTabGroups(
      profileSession.getBrowserSavedTabGroups(),
      request,
    )
  } catch (error) {
    console.warn('[browser-shell] failed to list saved tab groups through session API', error)
    return []
  }
}

export function saveTabGroup(
  profileId: string | null,
  request: BrowserShellSavedTabGroupSaveRequest,
): BrowserShellSavedTabGroup | null {
  if (!Number.isInteger(request.groupId) || request.groupId <= 0) return null
  const profileSession = profileSessionFor(profileId)
  if (!profileSession?.saveBrowserTabGroup) return null
  try {
    return normalizeBrowserShellSavedTabGroup(
      profileSession.saveBrowserTabGroup(request.groupId),
    )
  } catch (error) {
    console.warn('[browser-shell] failed to save tab group through session API', error)
    return null
  }
}

export function openSavedTabGroup(
  profileId: string | null,
  request: BrowserShellSavedTabGroupOpenRequest,
): BrowserShellSavedTabGroupOpenResponse {
  const id = typeof request.id === 'string' ? request.id : ''
  if (!id) return { opened: false, id }
  const profileSession = profileSessionFor(profileId)
  if (!profileSession?.openBrowserSavedTabGroup) return { opened: false, id }
  const windowId =
    Number.isInteger(request.windowId) && request.windowId && request.windowId > 0
      ? request.windowId
      : undefined
  try {
    const localGroupId = profileSession.openBrowserSavedTabGroup(id, { windowId })
    if (!Number.isInteger(localGroupId) || !localGroupId || localGroupId <= 0) {
      return { opened: false, id }
    }
    return { opened: true, id, localGroupId }
  } catch (error) {
    console.warn('[browser-shell] failed to open saved tab group through session API', error)
    return { opened: false, id }
  }
}

export function removeSavedTabGroup(
  profileId: string | null,
  request: BrowserShellSavedTabGroupRemoveRequest,
): BrowserShellSavedTabGroupRemoveResponse {
  const id = typeof request.id === 'string' ? request.id : ''
  if (!id) return { removed: false, id }
  const profileSession = profileSessionFor(profileId)
  if (!profileSession?.removeBrowserSavedTabGroup) return { removed: false, id }
  try {
    return { removed: profileSession.removeBrowserSavedTabGroup(id), id }
  } catch (error) {
    console.warn('[browser-shell] failed to remove saved tab group through session API', error)
    return { removed: false, id }
  }
}

export function registerSavedTabGroupHandlers(
  resolveProfileId: ResolveProfileId,
  options: RegisterSavedTabGroupHandlersOptions = {},
): void {
  ipcMain.handle(
    SAVED_TAB_GROUPS_LIST_CHANNEL,
    (event, request: BrowserShellSavedTabGroupsListRequest = {}) => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      const profileId = sourceWindow ? resolveProfileId(sourceWindow.id) : null
      return listSavedTabGroups(profileId, request)
    },
  )
  ipcMain.handle(
    SAVED_TAB_GROUPS_SAVE_CHANNEL,
    (event, request: BrowserShellSavedTabGroupSaveRequest = { groupId: -1 }) => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      const profileId = sourceWindow ? resolveProfileId(sourceWindow.id) : null
      const group = saveTabGroup(profileId, request)
      if (group) options.onChanged?.(profileId)
      return group
    },
  )
  ipcMain.handle(
    SAVED_TAB_GROUPS_OPEN_CHANNEL,
    (event, request: BrowserShellSavedTabGroupOpenRequest = { id: '' }) => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      const profileId = sourceWindow ? resolveProfileId(sourceWindow.id) : null
      const result = openSavedTabGroup(profileId, {
        ...request,
        windowId: request.windowId ?? sourceWindow?.id,
      })
      if (result.opened) options.onChanged?.(profileId)
      return result
    },
  )
  ipcMain.handle(
    SAVED_TAB_GROUPS_REMOVE_CHANNEL,
    (event, request: BrowserShellSavedTabGroupRemoveRequest = { id: '' }) => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      const profileId = sourceWindow ? resolveProfileId(sourceWindow.id) : null
      const result = removeSavedTabGroup(profileId, request)
      if (result.removed) options.onChanged?.(profileId)
      return result
    },
  )
}
