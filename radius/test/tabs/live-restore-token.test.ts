import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  normalizeBrowserShellRecentlyClosedTabsSnapshot,
  tabSessionSnapshotForRecentlyClosedTab,
  tabSessionSnapshotForRecentlyClosedTabGroup,
} from '../../src/shared/tabs/recently-closed.ts'
import { normalizeBrowserShellTabSessionSnapshot } from '../../src/shared/tabs/tab-session.ts'

const runtimeSourcePath = resolve(
  import.meta.dirname,
  '../../src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
)

test('tab session normalization preserves opaque live restore tokens', () => {
  const snapshot = normalizeBrowserShellTabSessionSnapshot({
    version: 3,
    tabs: [
      {
        id: 'tab-a',
        url: 'https://example.test/',
        restoreToken: 'radius-live-restore:10:token-a',
      },
      {
        id: 'tab-b',
        url: 'https://second.example/',
        restoreToken: 123,
      },
    ],
    groups: [],
    activeTabId: 'tab-a',
  })

  assert.equal(snapshot?.tabs[0]?.restoreToken, 'radius-live-restore:10:token-a')
  assert.equal(snapshot?.tabs[1]?.restoreToken, undefined)
})

test('recently closed tabs and groups carry live restore tokens into restore snapshots', () => {
  const snapshot = normalizeBrowserShellRecentlyClosedTabsSnapshot({
    version: 1,
    tabs: [
      {
        id: 'closed-tab',
        closedAt: 10,
        url: 'https://closed.example/',
        restoreToken: 'radius-live-restore:11:tab-token',
      },
    ],
    tabGroups: [
      {
        id: 'closed-group',
        closedAt: 12,
        groupId: 'group-a',
        title: 'Group A',
        tabs: [
          {
            id: 'group-tab-a',
            closedAt: 12,
            url: 'https://a.example/',
            restoreToken: 'radius-live-restore:21:group-a-token',
          },
          {
            id: 'group-tab-b',
            closedAt: 12,
            url: 'https://b.example/',
            restoreToken: 'radius-live-restore:22:group-b-token',
          },
        ],
      },
    ],
  })

  assert.equal(snapshot?.tabs[0]?.restoreToken, 'radius-live-restore:11:tab-token')
  assert.equal(snapshot?.tabGroups[0]?.tabs[0]?.restoreToken, 'radius-live-restore:21:group-a-token')
  assert.equal(snapshot?.tabGroups[0]?.tabs[1]?.restoreToken, 'radius-live-restore:22:group-b-token')

  const restoredTab = tabSessionSnapshotForRecentlyClosedTab(snapshot!.tabs[0]!)
  assert.equal(restoredTab.tabs[0]?.restoreToken, 'radius-live-restore:11:tab-token')

  const restoredGroup = tabSessionSnapshotForRecentlyClosedTabGroup(snapshot!.tabGroups[0]!)
  assert.deepEqual(
    restoredGroup.tabs.map((tab) => tab.restoreToken),
    ['radius-live-restore:21:group-a-token', 'radius-live-restore:22:group-b-token'],
  )
})

test('contentview runtime stashes restore-worthy tabs before native close', () => {
  const runtime = readFileSync(runtimeSourcePath, 'utf8')

  assert.match(runtime, /function createLiveRestoreToken\(wcId: number\): string/)
  assert.match(runtime, /function liveRestoreSkipReasonForRecentlyClosedTab\(/)
  assert.match(runtime, /if \(isNewtabUrl\(userFacingUrl\)\) return 'newtab'/)
  assert.match(runtime, /const restoreToken = liveRestoreSkipReason === null \? createLiveRestoreToken\(wc\.id\) : undefined/)
  assert.match(runtime, /\.\.\.\(restoreToken \? \{ restoreToken \} : \{\}\)/)
  assert.match(runtime, /const stashRecentlyClosedTabForRestore = React\.useCallback/)
  assert.match(runtime, /stashForRestore\.call\(wc, request\.restoreToken\)/)

  const lastTabStart = runtime.indexOf('const recentlyClosedRequest = isPrintPreviewUrl(onlyTab.url)')
  const lastTabEnd = runtime.indexOf('void recordRecentlyClosedTabRequest(recentlyClosedRequest)', lastTabStart)
  const lastTabClose = runtime.slice(lastTabStart, lastTabEnd)
  assert.ok(lastTabStart >= 0 && lastTabEnd > lastTabStart)
  assert.match(lastTabClose, /workspaceModel\.closeActiveTab\(\{/)
  assert.match(lastTabClose, /beforeClose: \(_closingTabId, context\) => \{/)
  assert.match(lastTabClose, /context\.phase === 'beforeunload-retry'/)
  assert.match(lastTabClose, /stashRecentlyClosedTabForRestore\(onlyTab, recentlyClosedRequest\)/)
  assert.match(lastTabClose, /\{ restoreToken: recentlyClosedRequest\.restoreToken \}/)

  const tabStart = runtime.indexOf('const recentlyClosedRequest = isPrintPreviewUrl(wc.url)')
  const tabEnd = runtime.indexOf('void recordRecentlyClosedTabRequest(recentlyClosedRequest)', tabStart)
  const tabClose = runtime.slice(tabStart, tabEnd)
  assert.ok(tabStart >= 0 && tabEnd > tabStart)
  assert.ok(
    tabClose.indexOf('stashRecentlyClosedTabForRestore(wc, recentlyClosedRequest)') <
      tabClose.indexOf('const closeOutcome = await workspaceModel.closeTabs([tabId]'),
  )

  const groupStart = runtime.indexOf('const recentlyClosedGroupRequest')
  const groupEnd = runtime.indexOf('const closedTabIds', groupStart)
  const groupClose = runtime.slice(groupStart, groupEnd)
  assert.match(groupClose, /for \(const \[handleIndex, handle\] of handlesToClose\.entries\(\)\)/)
  assert.match(groupClose, /if \(recentlyClosedGroupRequest\)/)
  assert.ok(
    groupClose.indexOf('stashRecentlyClosedTabForRestore(handle, recentlyClosedGroupRequest.tabs[handleIndex])') <
      groupClose.indexOf('closeResult = await manager.requestCloseTabs(handlesToClose'),
  )
})
