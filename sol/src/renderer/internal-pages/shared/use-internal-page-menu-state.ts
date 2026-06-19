import * as React from 'react'

export type InternalPageMenu = 'permissions' | 'model' | 'branch' | 'project' | null

interface UseDismissInternalPageMenuOptions {
  activeMenu: InternalPageMenu
  cardRef: React.RefObject<HTMLDivElement | null>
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
  portalOwnerId,
  onDismiss,
}: UseDismissInternalPageMenuOptions): void {
  React.useEffect(() => {
    if (activeMenu === null) return

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element) {
        if (
          target.closest('.newtab-menu-anchor')
          && cardRef.current?.contains(target)
        ) {
          return
        }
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

export function useInternalPageMenuState(): InternalPageMenuState {
  const [activeMenu, setActiveMenu] = React.useState<InternalPageMenu>(null)
  const cardRef = React.useRef<HTMLDivElement | null>(null)
  const portalOwnerId = React.useId()

  const toggleMenu = React.useCallback((menu: Exclude<InternalPageMenu, null>) => {
    setActiveMenu((current) => (current === menu ? null : menu))
  }, [])

  const closeMenu = React.useCallback(() => {
    setActiveMenu(null)
  }, [])

  useDismissInternalPageMenu({ activeMenu, cardRef, portalOwnerId, onDismiss: closeMenu })

  return { activeMenu, cardRef, portalOwnerId, toggleMenu, closeMenu }
}
