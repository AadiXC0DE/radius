import * as React from 'react'
import { ChevronDown } from 'lucide-react'
import Tooltip from '@renderer/components/native-tooltip'
import type { BrowserTab, BrowserTabSelectionOptions } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { BrowserShellRecentlyClosedEntryType } from '@shared/tabs/recently-closed'
import type { TabSearchPopoverPlacement } from '@shared/tab-search/contracts'
import { TAB_SEARCH_SUBACTION } from '@shared/actions/contracts'
import { getWindowRendererOmniboxWindowController } from '@renderer/features/navigation/services/renderer-omnibox-window-controller'
import { useBrowserShortcut } from '@renderer/lib/shortcuts/use-browser-shortcut'

// Legacy strip callers remain compatible. Search reads the authoritative window
// tab source at entry, rather than capturing these render-time props.
interface TabSearchButtonProps {
  tabs: BrowserTab[]
  activeTabId: number | null
  onAddTab: (url?: string) => void | Promise<unknown>
  onRestoreRecentlyClosedEntry?: (target: { id: string; type?: BrowserShellRecentlyClosedEntryType }) => void | Promise<unknown>
  onSelectTab: (tabId: number, options?: BrowserTabSelectionOptions) => void | Promise<void>
  placement?: TabSearchPopoverPlacement
  onPopoverPreviewTab?: (tabId: number | null) => void
  shortcutEnabled?: boolean
}

function openTabSearch() {
  void getWindowRendererOmniboxWindowController().activateActions(TAB_SEARCH_SUBACTION)
    .catch(error => console.error('[browser-shell] tab search failed', error))
}

function TabSearchShortcut() {
  useBrowserShortcut('tabs.search', openTabSearch)
  return null
}

export default function TabSearchButton({ shortcutEnabled = true }: TabSearchButtonProps) {
  return <>
    {shortcutEnabled && <TabSearchShortcut />}
    <Tooltip title="Search tabs" shortcutId="tabs.search">
      <button type="button" aria-label="Search tabs" className="tab-search-trigger" onClick={openTabSearch}
        style={{ WebkitAppRegion: 'no-drag', ['-electron-corner-smoothing' as string]: 'system-ui' } as React.CSSProperties}>
        <ChevronDown size={18} strokeWidth={2} />
      </button>
    </Tooltip>
  </>
}
