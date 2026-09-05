import React, { createContext, useContext, useLayoutEffect, type ComponentPropsWithoutRef, type RefObject } from 'react'

import { observeSidebarToggleMeasurement } from '@renderer/features/tabs/lib/sidebar-toggle-performance'

export const TabsSidebarVisibilityContext = createContext(false)

export function TabsSidebarVisibility({
  sidebarRef,
  ...props
}: ComponentPropsWithoutRef<'aside'> & { sidebarRef: RefObject<HTMLElement | null> }) {
  const collapsed = useContext(TabsSidebarVisibilityContext)

  useLayoutEffect(() => {
    const element = sidebarRef.current
    return element ? observeSidebarToggleMeasurement(element, collapsed) : undefined
  }, [collapsed, sidebarRef])

  return (
    <aside
      {...props}
      ref={sidebarRef}
      data-collapsed={collapsed ? 'true' : 'false'}
      aria-hidden={collapsed}
      inert={collapsed}
    />
  )
}
