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
        // In-card menus (permissions, model, branch, project trigger) are wrapped
        // by `.newtab-menu-anchor`. Clicks on the trigger or any inline dropdown
        // inside that wrapper should not dismiss.
        if (
          target.closest('.newtab-menu-anchor')
          && cardRef.current?.contains(target)
        ) {
          return
        }
        // The project dropdown is rendered through a React portal so it can
        // escape the project strip's stacking context. Clicks inside the
        // portaled surface live outside the card, so we allow-list it
        // explicitly here.
        if (target.closest('.newtab-project-dropdown')) {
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
