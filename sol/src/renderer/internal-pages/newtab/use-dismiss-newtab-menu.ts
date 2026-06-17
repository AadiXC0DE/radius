import * as React from 'react'

import type { NewtabMenu } from './helpers/control-options'

interface UseDismissNewtabMenuOptions {
  activeMenu: NewtabMenu
  cardRef: React.RefObject<HTMLDivElement | null>
  onDismiss: () => void
}

export function useDismissNewtabMenu({
  activeMenu,
  cardRef,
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
        // Some dropdown surfaces render through React portals so they can
        // escape local stacking contexts. Clicks inside those portaled surfaces
        // live outside the card, so allow-list them explicitly here.
        if (
          target.closest('.newtab-dropdown-menu')
          || target.closest('.newtab-project-dropdown')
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
  }, [activeMenu, cardRef, onDismiss])
}
