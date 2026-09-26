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

const recentlyClosedServiceSourcePath = resolve(
  import.meta.dirname,
  '../../src/renderer/features/tabs/runtime/renderer-recently-closed-service.ts',
)
const closeServiceSourcePath = resolve(
  import.meta.dirname,
  '../../src/renderer/features/tabs/runtime/renderer-tab-close-service.ts',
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

test('window services stash restore-worthy tabs before native close', () => {
  const recentlyClosed = readFileSync(recentlyClosedServiceSourcePath, 'utf8')
  const closeService = readFileSync(closeServiceSourcePath, 'utf8')

  assert.match(recentlyClosed, /function createLiveRestoreToken\(webContentsId: number\): string/)
  assert.match(recentlyClosed, /function liveRestoreSkipReason\(/)
  assert.match(recentlyClosed, /if \(isNewtabUrl\(userFacingUrl\)\) return 'newtab'/)
  assert.match(recentlyClosed, /const restoreToken = skipReason === null \? createLiveRestoreToken\(handle\.id\) : undefined/)
  assert.match(recentlyClosed, /\.\.\.\(restoreToken \? \{ restoreToken \} : \{\}\)/)
  assert.match(recentlyClosed, /readonly stash =/)
  assert.match(recentlyClosed, /stashForRestore\.call\(handle, request\.restoreToken\)/)

  const activeClose = closeService.slice(
    closeService.indexOf('readonly closeActiveTab = async'),
    closeService.indexOf('readonly closeOtherTabs = async'),
  )
  assert.match(activeClose, /binding\.workspaceModel\.closeActiveTab\(\{/)
  assert.match(activeClose, /beforeClose: \(_closingTabId, context\) => \{/)
  assert.match(activeClose, /context\.phase === 'beforeunload-retry'/)
  assert.match(activeClose, /binding\.stashRecentlyClosed\(handle, recentlyClosedRequest\)/)
  assert.match(activeClose, /\{ restoreToken: recentlyClosedRequest\.restoreToken \}/)

  const batchClose = closeService.slice(
    closeService.indexOf('private async performClose('),
    closeService.indexOf('private async activateIfRetained('),
  )
  assert.ok(
    batchClose.indexOf('binding.stashRecentlyClosed(handle, request)') <
      batchClose.indexOf('await binding.workspaceModel.closeTabs(liveClosingTabIds'),
  )

  const groupClose = closeService.slice(
    closeService.indexOf('readonly deleteTabGroup = async'),
    closeService.indexOf('private beginClose('),
  )
  assert.match(groupClose, /for \(const \[index, handle\] of handlesToClose\.entries\(\)\)/)
  assert.ok(
    groupClose.indexOf('binding.stashRecentlyClosed(handle, recentlyClosedGroup?.tabs[index] ?? null)') <
      groupClose.indexOf('await binding.workspaceModel.closeTabs(liveGroupTabIds'),
  )
})
