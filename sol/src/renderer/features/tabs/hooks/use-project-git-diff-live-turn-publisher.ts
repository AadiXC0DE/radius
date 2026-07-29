import * as React from 'react'

import { subscribeProjectGitDiffLiveTurnUpdates } from '@renderer/features/chat/host/project-git-diff-live-turn-publisher'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'
import {
  fanOutInternalPageMessage,
  type NewtabHostWebContents,
} from '@renderer/features/tabs/internal-pages/newtab-host-bridge-helpers'
import { PROJECT_GIT_DIFF_LIVE_TURN_CHANNEL } from '@shared/internal-pages/contracts/diffs'
import { parseProjectGitDiffPageUrl } from '@shared/internal-pages/urls'

export function useProjectGitDiffLiveTurnPublisher({
  tabs,
  getWebContentsById,
}: {
  tabs: ReadonlyArray<{ tabId: number; url?: string }>
  getWebContentsById: (tabId: number) => WebContentsHandle | null
}): void {
  const diffTabIdsKey = tabs
    .filter((tab) => parseProjectGitDiffPageUrl(tab.url) !== null)
    .map((tab) => tab.tabId)
    .join(',')

  React.useEffect(() => subscribeProjectGitDiffLiveTurnUpdates((update) => {
    const diffTabIds = diffTabIdsKey
      ? diffTabIdsKey.split(',').map((tabId) => Number(tabId))
      : []
    for (const tabId of diffTabIds) {
      const webContents = getWebContentsById(tabId) as NewtabHostWebContents | null
      if (!webContents) continue
      fanOutInternalPageMessage(webContents, PROJECT_GIT_DIFF_LIVE_TURN_CHANNEL, update)
    }
  }), [diffTabIdsKey, getWebContentsById])
}
