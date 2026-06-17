import * as React from 'react'

import type { NewtabMenu } from './helpers/control-options'

interface UseDismissNewtabMenuOptions {
  activeMenu: NewtabMenu
  cardRef: React.RefObject<HTMLDivElement | null>
  portalOwnerId: string
  onDismiss: () => void
}

export function useDismissNewtabMenu({
  activeMenu,
  cardRef,
  portalOwnerId,
  onDismiss,
}: UseDismissNewtabMenuOptions): void {
  React.useEffect(() => {
    if (activeMenu === null) return

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element) {
        // In-card menu triggers (permissions, model, branch, project) are wrapped
        // by `.newtab-menu-anchor`. Clicks on those triggers or any inline menu
        // inside that wrapper should not dismiss.
        if (
          target.closest('.newtab-menu-anchor')
          && cardRef.current?.contains(target)
        ) {
          return
        }
        // Portaled dropdown surfaces live outside the card. Scope those
        // dismissal exceptions to this newtab instance and active menu so
        // another mounted dropdown cannot keep the current menu open.
        const ownedPortalMenu = target.closest<HTMLElement>(
          '[data-newtab-menu-owner][data-newtab-menu]',
        )
        if (
          ownedPortalMenu?.dataset.newtabMenuOwner === portalOwnerId
          && ownedPortalMenu.dataset.newtabMenu === activeMenu
        ) {
          return
        }
      }
      onDismiss()
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismiss()
    }

    document.addEventListener('pointerdown', handlePointerDown, true)
    document.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true)
      document.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [activeMenu, cardRef, onDismiss, portalOwnerId])
}
