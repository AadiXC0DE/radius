import { useEffect, useMemo } from 'react'

import type { TabHoverCardController } from '@renderer/features/tabs/runtime/tab-hover-card-controller'
import {
  createWindowTabHoverCardPresentationHost,
  normalizeTabHoverCardPreviewItemsForNative,
  TabHoverCardPresenter,
} from '@renderer/features/tabs/runtime/tab-hover-card-presenter'

export type {
  TabHoverCardActionAnchorRect,
  TabHoverCardActionEvent,
  TabHoverCardAnchorOffsetY,
  TabHoverCardController,
  TabHoverCardPayload,
  TabHoverCardShowAnchorRect,
} from '@renderer/features/tabs/runtime/tab-hover-card-controller'
export { normalizeTabHoverCardPreviewItemsForNative }

/** React compatibility wrapper for the framework-independent presenter. */
export function useTabHoverCard(): TabHoverCardController {
  const presenter = useMemo(
    () => new TabHoverCardPresenter(createWindowTabHoverCardPresentationHost()),
    [],
  )
  useEffect(() => {
    presenter.start()
    return () => presenter.dispose()
  }, [presenter])
  return presenter
}
