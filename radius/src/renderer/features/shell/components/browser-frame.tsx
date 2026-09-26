import * as React from 'react'

import { BrowserShellFrameShell } from '@renderer/features/shell/components/browser-shell-frame-shell'
import { BrowserShellFrameProvider } from '@renderer/features/shell/contexts/browser-shell-frame-context'
import type { BrowserShellChromeVariant } from '@renderer/features/shell/contexts/browser-shell-frame-context'
import { useBrowserShellFrameSession } from '@renderer/features/shell/hooks/use-browser-shell-frame-session'

interface BrowserFrameProps {
  chromeVisible?: boolean
  chromeVariant?: BrowserShellChromeVariant
  closeWindowOnLastTab?: boolean
  showSidebarToggle?: boolean
  sidebarCollapsed?: boolean
  onToggleSidebar?: () => void
}

/** Explicit React fallback/page-popup frame. */
function BrowserFrameCompatibilityHost({
  chromeVisible = true,
  chromeVariant = 'browser',
  closeWindowOnLastTab = false,
  showSidebarToggle = false,
  sidebarCollapsed = false,
  onToggleSidebar,
}: BrowserFrameProps) {
  const { frameContext, surface } = useBrowserShellFrameSession({
    chromeVisible,
    chromeVariant,
    closeWindowOnLastTab,
    showSidebarToggle,
    sidebarCollapsed,
    onToggleSidebar,
  })

  return (
    <BrowserShellFrameProvider value={frameContext}>
      <BrowserShellFrameShell surface={surface} />
    </BrowserShellFrameProvider>
  )
}

/** Explicit React fallback/page-popup frame. Native browser windows never load this module. */
const BrowserFrame = React.memo(function BrowserFrame(props: BrowserFrameProps) {
  return <BrowserFrameCompatibilityHost {...props} />
})

export default BrowserFrame
