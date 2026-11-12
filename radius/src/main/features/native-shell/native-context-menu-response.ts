import {
  TAB_CONTEXT_MENU_ACTIONS,
  type TabContextMenuShowResponse,
} from '@shared/tabs/tab-context-menu'

const TAB_CONTEXT_MENU_ACTION_SET = new Set<string>(TAB_CONTEXT_MENU_ACTIONS)

/** null is a presentation/transport failure; { action: null } is dismissal. */
export function parseContextMenuResponse(
  json: string | null | undefined,
): TabContextMenuShowResponse | null {
  if (!json) return null
  try {
    const parsed = JSON.parse(json) as {
      action?: unknown
      handledInNative?: unknown
      targetSpaceId?: unknown
      targetGroupId?: unknown
      targetSavedGroupId?: unknown
      targetBookmarkFolderId?: unknown
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    // Older loaded Swift addons synthesize Codable by omitting nil fields:
    // their successful dismissal is exactly {}, not a missing native reply.
    if (parsed.action === null || Object.keys(parsed).length === 0) return { action: null }
    if (typeof parsed.action !== 'string' || !TAB_CONTEXT_MENU_ACTION_SET.has(parsed.action)) {
      return null
    }
    return {
      action: parsed.action as TabContextMenuShowResponse['action'],
      ...(typeof parsed.targetSpaceId === 'string' && parsed.targetSpaceId
        ? { targetSpaceId: parsed.targetSpaceId } : {}),
      ...(parsed.handledInNative === true ? { handledInNative: true } : {}),
      ...(typeof parsed.targetGroupId === 'string' && parsed.targetGroupId
        ? { targetGroupId: parsed.targetGroupId }
        : {}),
      ...(typeof parsed.targetSavedGroupId === 'string' && parsed.targetSavedGroupId
        ? { targetSavedGroupId: parsed.targetSavedGroupId }
        : {}),
      ...(typeof parsed.targetBookmarkFolderId === 'string' && parsed.targetBookmarkFolderId
        ? { targetBookmarkFolderId: parsed.targetBookmarkFolderId }
        : {}),
    }
  } catch {
    return null
  }
}
