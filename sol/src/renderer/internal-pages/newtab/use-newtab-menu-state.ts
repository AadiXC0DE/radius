import * as React from 'react'

import type { NewtabMenu } from './helpers/control-options'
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
    setActiveMenu((current) => (current === menu ? null : menu))
  }, [])

  const closeMenu = React.useCallback(() => {
    setActiveMenu(null)
  }, [])

  useDismissNewtabMenu({ activeMenu, cardRef, portalOwnerId, onDismiss: closeMenu })

  return { activeMenu, cardRef, portalOwnerId, toggleMenu, closeMenu }
}
