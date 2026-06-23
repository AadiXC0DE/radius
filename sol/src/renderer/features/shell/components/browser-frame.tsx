import * as React from 'react'

import { BrowserShellFrameShell } from '@renderer/features/shell/components/browser-shell-frame-shell'
import { BrowserShellFrameProvider } from '@renderer/features/shell/contexts/browser-shell-frame-context'
import type { BrowserShellChromeVariant } from '@renderer/features/shell/contexts/browser-shell-frame-context'
import { useBrowserShellFrameSession } from '@renderer/features/shell/hooks/use-browser-shell-frame-session'
import { installBrowserHarnessCursorBridge } from '@renderer/features/browser-harness/browser-harness-cursor-registry'

interface BrowserFrameProps {
  chromeVisible?: boolean
  chromeVariant?: BrowserShellChromeVariant
  closeWindowOnLastTab?: boolean
  showSidebarToggle?: boolean
  sidebarCollapsed?: boolean
  onToggleSidebar?: () => void
}

/**
 * Top-level browser frame. The session hook builds the runtime model
 * (frame context + surface), and this component just mounts the
 * provider/shell. All interaction logic lives in the session hook +
 * per-cell context; all visual composition lives in the shell.
 */
const BrowserFrame = React.memo(function BrowserFrame({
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

  React.useEffect(() => {
    installBrowserHarnessCursorBridge()
  }, [])

  return (
    <BrowserShellFrameProvider value={frameContext}>
      <BrowserShellFrameShell surface={surface} />
    </BrowserShellFrameProvider>
  )
})

export default BrowserFrame
