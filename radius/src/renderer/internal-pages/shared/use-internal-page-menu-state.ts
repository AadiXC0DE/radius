import * as React from 'react'

import { logNewtabSplitDebug, summarizeDebugElement } from '../newtab/debug-log'

export type InternalPageMenu = 'permissions' | 'model' | 'branch' | 'project' | 'greeting-project' | null

interface UseDismissInternalPageMenuOptions {
  activeMenu: InternalPageMenu
  cardRef: React.RefObject<HTMLDivElement | null>
  additionalAnchorRef?: React.RefObject<HTMLElement | null>
  portalOwnerId: string
  onDismiss: () => void
}

export interface InternalPageMenuState {
  activeMenu: InternalPageMenu
  cardRef: React.RefObject<HTMLDivElement | null>
  portalOwnerId: string
  toggleMenu: (menu: Exclude<InternalPageMenu, null>) => void
  closeMenu: () => void
}

function useDismissInternalPageMenu({
  activeMenu,
  cardRef,
  additionalAnchorRef,
  portalOwnerId,
  onDismiss,
}: UseDismissInternalPageMenuOptions): void {
  React.useEffect(() => {
    if (activeMenu === null) return

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element) {
        if (additionalAnchorRef?.current?.contains(target)) return
        if (
          target.closest('.newtab-menu-anchor')
          && cardRef.current?.contains(target)
        ) {
          logNewtabSplitDebug('internal-page-menu-dismiss', 'H9', 'pointerdown-inside-anchor', {
            activeMenu,
            portalOwnerId,
            target: summarizeDebugElement(target),
            elementFromPoint: summarizeDebugElement(document.elementFromPoint(event.clientX, event.clientY)),
          })
          return
        }
        const ownedPortalMenu = target.closest<HTMLElement>(
          '[data-newtab-menu-owner][data-newtab-menu]',
        )
        if (
          ownedPortalMenu?.dataset.newtabMenuOwner === portalOwnerId
          && ownedPortalMenu.dataset.newtabMenu === activeMenu
        ) {
          logNewtabSplitDebug('internal-page-menu-dismiss', 'H9', 'pointerdown-inside-portal', {
            activeMenu,
            portalOwnerId,
            target: summarizeDebugElement(target),
            portalMenu: summarizeDebugElement(ownedPortalMenu),
            elementFromPoint: summarizeDebugElement(document.elementFromPoint(event.clientX, event.clientY)),
          })
          return
        }
      }
      logNewtabSplitDebug('internal-page-menu-dismiss', 'H9', 'pointerdown-dismiss', {
        activeMenu,
        portalOwnerId,
        target: summarizeDebugElement(target),
        elementFromPoint: summarizeDebugElement(document.elementFromPoint(event.clientX, event.clientY)),
      })
      onDismiss()
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        logNewtabSplitDebug('internal-page-menu-dismiss', 'H9', 'escape-dismiss', {
          activeMenu,
          portalOwnerId,
        })
        onDismiss()
      }
    }

    document.addEventListener('pointerdown', handlePointerDown, true)
    document.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true)
      document.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [activeMenu, additionalAnchorRef, cardRef, onDismiss, portalOwnerId])
}

export function useInternalPageMenuState(additionalAnchorRef?: React.RefObject<HTMLElement | null>): InternalPageMenuState {
  const [activeMenu, setActiveMenu] = React.useState<InternalPageMenu>(null)
  const cardRef = React.useRef<HTMLDivElement | null>(null)
  const portalOwnerId = React.useId()

  const toggleMenu = React.useCallback((menu: Exclude<InternalPageMenu, null>) => {
    setActiveMenu((current) => {
      const next = current === menu ? null : menu
      logNewtabSplitDebug('internal-page-menu-state', 'H9', 'toggle', {
        current,
        menu,
        next,
        portalOwnerId,
      })
      return next
    })
  }, [portalOwnerId])

  React.useEffect(() => {
    logNewtabSplitDebug('internal-page-menu-state', 'H9', 'active-menu-changed', {
      activeMenu,
      portalOwnerId,
    })
  }, [activeMenu, portalOwnerId])

  const closeMenu = React.useCallback(() => {
    logNewtabSplitDebug('internal-page-menu-state', 'H9', 'close', {
      activeMenu,
      portalOwnerId,
    })
    setActiveMenu(null)
  }, [activeMenu, portalOwnerId])

  useDismissInternalPageMenu({ activeMenu, cardRef, additionalAnchorRef, portalOwnerId, onDismiss: closeMenu })

  return { activeMenu, cardRef, portalOwnerId, toggleMenu, closeMenu }
}
