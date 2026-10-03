import * as React from 'react'

import type { NativeBrowserShellAnchorRect } from '@shared/native-shell/contracts'
import {
  RendererPermissionPromptSession,
  type PendingPermissionPrompt,
  type RendererPermissionPromptTarget,
} from './renderer-permission-prompt-session'

export type { PendingPermissionPrompt, RendererPermissionPromptTarget }

export interface PermissionPromptsApi {
  pending: PendingPermissionPrompt | null
  registerAnchor: (rect: DOMRect | null) => void
  presentAtAnchor: (
    promptId: string,
    anchorRect: NativeBrowserShellAnchorRect,
    source?: { tabId: number; cellId: string | null },
  ) => Promise<boolean>
  cancelPending: () => void
}

/**
 * Compatibility adapter for explicit DOM-hosted/page-popup layouts.
 * Native viewport-hosting windows bind visible WebContents directly to the
 * window-lifetime permission prompt service instead.
 */
export function usePermissionPrompts(
  target: RendererPermissionPromptTarget | null,
): PermissionPromptsApi {
  const session = React.useMemo(() => new RendererPermissionPromptSession(), [])
  const pending = React.useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getSnapshot,
  )

  React.useEffect(() => {
    session.updateTarget(target)
    session.start()
    return () => {
      session.stop()
      session.updateTarget(null)
    }
  }, [session, target])

  const registerAnchor = React.useCallback((rect: DOMRect | null) => {
    session.registerAnchor(rect
      ? {
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height,
        }
      : null)
  }, [session])

  return React.useMemo(() => ({
    pending,
    registerAnchor,
    presentAtAnchor: session.presentAtAnchor,
    cancelPending: session.cancelPending,
  }), [pending, registerAnchor, session])
}
