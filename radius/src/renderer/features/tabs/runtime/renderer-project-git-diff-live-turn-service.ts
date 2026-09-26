import {
  subscribeProjectGitDiffLiveTurnUpdates,
} from '@renderer/features/chat/host/project-git-diff-live-turn-publisher'
import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import {
  fanOutInternalPageMessage,
  type NewtabHostWebContents,
} from '@renderer/features/tabs/internal-pages/newtab-host-bridge-helpers'
import type { ProjectGitDiffLiveTurnMessage } from '@shared/internal-pages/contracts/diffs'
import { PROJECT_GIT_DIFF_LIVE_TURN_CHANNEL } from '@shared/internal-pages/contracts/diffs'
import { parseProjectGitDiffPageUrl } from '@shared/internal-pages/urls'

type ProjectGitDiffTabSource = Pick<NativeBrowserShellTabsSource, 'getSnapshot'>

export interface RendererProjectGitDiffLiveTurnEvents {
  available: () => boolean
  subscribe: (listener: (update: ProjectGitDiffLiveTurnMessage) => void) => () => void
}

export interface RendererProjectGitDiffLiveTurnHost {
  publish: (
    webContents: NewtabHostWebContents,
    update: ProjectGitDiffLiveTurnMessage,
  ) => void
}

/**
 * Relays completed Chat turns to every matching diff page in the live native
 * tab snapshot. It owns no tab or diff state and never caches renderer order.
 */
export class RendererProjectGitDiffLiveTurnService {
  private owner: object | null = null
  private source: ProjectGitDiffTabSource | null = null
  private unsubscribe: (() => void) | null = null

  constructor(
    private readonly events: RendererProjectGitDiffLiveTurnEvents = {
      available: () => typeof window !== 'undefined',
      subscribe: subscribeProjectGitDiffLiveTurnUpdates,
    },
    private readonly host: RendererProjectGitDiffLiveTurnHost = {
      publish: (webContents, update) => {
        fanOutInternalPageMessage(
          webContents,
          PROJECT_GIT_DIFF_LIVE_TURN_CHANNEL,
          update,
        )
      },
    },
  ) {}

  bind(owner: object, source: ProjectGitDiffTabSource): void {
    if (this.owner !== owner || this.source !== source) this.stop()
    this.owner = owner
    this.source = source
    if (!this.unsubscribe && this.events.available()) {
      this.unsubscribe = this.events.subscribe(this.publish)
    }
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.stop()
    return true
  }

  private readonly publish = (update: ProjectGitDiffLiveTurnMessage): void => {
    const snapshot = this.source?.getSnapshot()
    if (!snapshot) return
    for (const tab of snapshot.tabs) {
      if (parseProjectGitDiffPageUrl(tab.url) === null) continue
      const webContents = snapshot.getWebContentsById(tab.tabId) as NewtabHostWebContents | null
      if (webContents) this.host.publish(webContents, update)
    }
  }

  private stop(): void {
    this.unsubscribe?.()
    this.unsubscribe = null
    this.owner = null
    this.source = null
  }
}

export const rendererProjectGitDiffLiveTurnService =
  new RendererProjectGitDiffLiveTurnService()
