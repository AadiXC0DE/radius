import type { ReactNode } from 'react'

type TabsSidebarTabChromeLayoutProps = {
  leading: ReactNode
  title: ReactNode
  trailing: ReactNode
}

export function TabsSidebarTabChromeLayout({
  leading,
  title,
  trailing,
}: TabsSidebarTabChromeLayoutProps) {
  return (
    <>
      <span className="tabs-sidebar__favicon-cluster">{leading}</span>
      <span className="tabs-sidebar__title-cluster">{title}</span>
      <span className="tabs-sidebar__trailing-status">{trailing}</span>
    </>
  )
}
