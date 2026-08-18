import * as React from 'react'

import type { NewtabMenu } from './helpers/control-options'
import { logNewtabSplitDebug } from './debug-log'
import { useDismissNewtabMenu } from './use-dismiss-newtab-menu'

export interface NewtabMenuState {
  activeMenu: NewtabMenu
  cardRef: React.RefObject<HTMLDivElement | null>
  portalOwnerId: string
  toggleMenu: (menu: Exclude<NewtabMenu, null>) => void
  closeMenu: () => void
}

/**
 * Owns the open/closed state for the newtab card's dropdown menus
 * (permissions, model, branch) and wires up dismissal on outside-click /
 * Escape via {@link useDismissNewtabMenu}. The returned `cardRef` should be
 * attached to the card element so the dismiss handler can detect clicks
 * on its menu anchors.
 */
export function useNewtabMenuState(): NewtabMenuState {
  const [activeMenu, setActiveMenu] = React.useState<NewtabMenu>(null)
  const cardRef = React.useRef<HTMLDivElement | null>(null)
  const portalOwnerId = React.useId()

  const toggleMenu = React.useCallback((menu: Exclude<NewtabMenu, null>) => {
    setActiveMenu((current) => {
      const next = current === menu ? null : menu
      logNewtabSplitDebug('menu-state', 'H9', 'toggle', {
        current,
        menu,
        next,
        portalOwnerId,
      })
      return next
    })
  }, [portalOwnerId])

  React.useEffect(() => {
    logNewtabSplitDebug('menu-state', 'H9', 'active-menu-changed', {
      activeMenu,
      portalOwnerId,
    })
  }, [activeMenu, portalOwnerId])

  const closeMenu = React.useCallback(() => {
    logNewtabSplitDebug('menu-state', 'H9', 'close', {
      activeMenu,
      portalOwnerId,
    })
    setActiveMenu(null)
  }, [activeMenu, portalOwnerId])

  const dismissMenu = React.useCallback(() => {
    logNewtabSplitDebug('menu-state', 'H9', 'dismiss', {
      activeMenu,
      portalOwnerId,
    })
    setActiveMenu(null)
  }, [activeMenu, portalOwnerId])

  useDismissNewtabMenu({ activeMenu, cardRef, portalOwnerId, onDismiss: dismissMenu })

  return { activeMenu, cardRef, portalOwnerId, toggleMenu, closeMenu }
}
