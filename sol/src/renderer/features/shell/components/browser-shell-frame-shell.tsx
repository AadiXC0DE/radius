import * as React from 'react'

import type { BrowserShellFrameSurface } from '@renderer/features/shell/lib/browser-shell-frame-surface'
import { BrowserSplitLayout } from '@renderer/features/shell/components/browser-split-layout'
import { FindInPageSessionController } from '@renderer/features/shell/components/find-in-page-session-controller'
import { BrowserFrameBenchmarkProfiler } from '@renderer/features/shell/components/browser-frame-benchmark-profiler'
import { PasswordSavePromptOverlay } from '@renderer/features/passwords/components/password-save-prompt-overlay'

interface BrowserShellFrameShellProps {
  surface: BrowserShellFrameSurface
}

/**
 * Pure visual composition of the browser-shell frame:
 *   - root container with split data attributes
 *   - split layout (when profile + active slot are ready)
 *   - loading fallback otherwise
 */
export const BrowserShellFrameShell = React.memo(function BrowserShellFrameShell({
  surface,
}: BrowserShellFrameShellProps) {
  const { layout, splitTree } = surface
  const showSplit = layout.profileReady && layout.hasActiveSlot && splitTree.activeSlot
  return (
    <div
      className="browser-frame relative flex h-full w-full flex-col overflow-visible bg-transparent"
      data-split-active={layout.isSplit ? 'true' : 'false'}
      data-contentview-html-fullscreen={
        layout.htmlFullscreenWebContentsId !== null ? 'true' : 'false'
      }
      style={{
        borderRadius:
          'var(--browser-pane-corner-radius, var(--browser-pane-radius-normal, 6px))',
      }}
    >
      {showSplit && splitTree.activeSlot ? (
        <>
          <BrowserFrameBenchmarkProfiler id="SplitLayout">
            <BrowserSplitLayout node={splitTree.activeSlot.root} />
          </BrowserFrameBenchmarkProfiler>
          <BrowserFrameBenchmarkProfiler id="FindInPage">
            <FindInPageSessionController />
          </BrowserFrameBenchmarkProfiler>
          <PasswordSavePromptOverlay />
        </>
      ) : (
        <main className="sol-auth-splash" aria-label="Loading Sol Browser" aria-busy="true">
          <div className="sol-auth-splash__logo" aria-hidden="true" />
        </main>
      )}
    </div>
  )
})
