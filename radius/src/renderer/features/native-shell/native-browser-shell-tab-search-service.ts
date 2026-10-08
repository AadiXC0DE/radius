import { TAB_SEARCH_SUBACTION } from '@shared/actions/contracts'
import type { NativeBrowserShellIntent } from '@shared/native-shell/contracts'
import type { OmnibarOverlayShowRequest } from '@shared/omnibar-overlay/contracts'

type OpenTabSearchIntent = Extract<
  NativeBrowserShellIntent,
  { action: 'open-tab-search' }
>

export interface NativeBrowserShellTabSearchHost {
  openActions: (initialSubaction: NonNullable<OmnibarOverlayShowRequest['initialSubaction']>) => Promise<boolean>
  reportError: (error: unknown) => void
}

/** The footer enters the same subaction as Cmd+Shift+A. The window omnibox
 * owns presentation, cancellation and focus; this service owns no popover. */
export class NativeBrowserShellTabSearchService {
  private disposed = false

  constructor(private readonly host: NativeBrowserShellTabSearchHost) {}

  async open(_intent: OpenTabSearchIntent): Promise<void> {
    if (this.disposed) return
    try {
      await this.host.openActions(TAB_SEARCH_SUBACTION)
    } catch (error) {
      if (!this.disposed) this.host.reportError(error)
    }
  }

  dispose(): void {
    this.disposed = true
  }
}
