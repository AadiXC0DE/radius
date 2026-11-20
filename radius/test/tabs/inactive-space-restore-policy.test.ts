import assert from 'node:assert/strict'
import test from 'node:test'

import * as windowOptions from '../../src/main/windows/browser-window-options.ts'
import {
  browserShellTabSessionSnapshotForNativeRestore,
  type BrowserShellTabSessionSnapshot,
} from '../../src/shared/tabs/tab-session.ts'

function snapshot(count: number, activeIndex: number): BrowserShellTabSessionSnapshot {
  const tabs = Array.from({ length: count }, (_, index) => ({
    id: `tab-${index}`,
    browserTabId: 7100 + index,
    url: `https://example.test/space/page-${index}`,
    title: `Saved page ${index}`,
    pinned: index === 0,
    ...(index > 0 ? { groupId: 'project' } : {}),
    muted: false,
    navigationHistory: { activeIndex: 1, entries: [
      { url: `https://example.test/history-${index}` },
      { url: `https://example.test/space/page-${index}` },
    ] },
    metadata: { radius: { tabExtras: { draft: `draft-${index}` } } },
  }))
  return {
    version: 3, tabs, activeTabId: tabs[activeIndex]?.id ?? null,
    groups: count > 1 ? [{
      id: 'project', name: 'Saved project', collapsed: false, createdAt: 1,
      tabIds: tabs.slice(1).map(tab => tab.id),
    }] : [],
    ...(count > 1 ? { layout: {
      slots: [{ id: 'split-slot', root: {
        kind: 'split' as const, id: 'split', axis: 'horizontal' as const,
        children: tabs.slice(0, 2).map(tab => ({ kind: 'leaf' as const, id: `leaf-${tab.id}`, tabId: tab.id })),
        sizes: [0.4, 0.6],
      } }], activeSlotId: 'split-slot', focusedCellId: `leaf-tab-${activeIndex}`,
    } } : {}),
  }
}

for (const count of [1, 3, 7]) {
  for (const activeIndex of new Set([0, Math.floor(count / 2), count - 1])) {
    for (const savedRoundTrip of [false, true]) {
      test(`${count} tabs, active ${activeIndex}, ${savedRoundTrip ? 'serialized' : 'fresh'}: inactive Space preserves identity without foreground demand`, () => {
        const input = snapshot(count, activeIndex)
        const before = structuredClone(input)
        const restored: BrowserShellTabSessionSnapshot = savedRoundTrip ? JSON.parse(JSON.stringify(input)) : input
        const inactive = browserShellTabSessionSnapshotForNativeRestore(restored, 'inactive-space')
        const foreground = browserShellTabSessionSnapshotForNativeRestore(restored)
        assert.deepEqual(inactive.tabs.map(tab => tab.restoreDisposition), Array(count).fill('on-demand'))
        assert.equal(foreground.tabs[activeIndex].restoreDisposition, 'immediate')
        assert.equal(inactive.activeTabId, before.activeTabId)
        assert.deepEqual(inactive.layout, before.layout)
        assert.deepEqual(inactive.groups, before.groups)
        assert.deepEqual(inactive.tabs, before.tabs.map(tab => ({ ...tab, restoreDisposition: 'on-demand' })))
        assert.deepEqual(input, before, 'policy must not mutate the saved snapshot')
      })
    }
  }
}

test('inactive protected and explicit-eager pages retain bounded-loader eligibility, never immediate', () => {
  const input = snapshot(7, 2)
  input.tabs[0].autoDiscardable = false
  input.tabs[1].restoreDisposition = 'eager'
  input.tabs[2].autoDiscardable = false
  input.tabs[3].restoreDisposition = 'immediate'
  input.tabs[4].frozen = true
  input.tabs[5].discarded = true
  input.tabs[6].muted = true
  const result = browserShellTabSessionSnapshotForNativeRestore(input, 'inactive-space')
  assert.deepEqual(result.tabs.map(tab => tab.restoreDisposition), [
    'eager', 'eager', 'eager', 'on-demand', 'on-demand', 'on-demand', 'on-demand',
  ])
  assert.deepEqual(result.tabs.map(tab => tab.muted), input.tabs.map(tab => tab.muted))
  assert.equal(result.tabs[4].frozen, true)
  assert.equal(result.tabs[5].discarded, true)
})

test('empty and group-only Spaces retain their native model', () => {
  const input = snapshot(0, 0)
  input.groups.push({ id: 'empty', name: 'Empty project', collapsed: true, createdAt: 1, tabIds: [] })
  const result = browserShellTabSessionSnapshotForNativeRestore(input, 'inactive-space')
  assert.deepEqual(result.tabs, [])
  assert.equal(result.activeTabId, null)
  assert.equal(result.groups[0].preserveWhenEmpty, true)
})

test('window construction explicitly carries native defer policy, partitions, preload and saved selection', () => {
  const input = snapshot(3, 2)
  const build = (policy: 'foreground' | 'inactive-space') => windowOptions.buildBrowserWindowOptions(
    undefined, '/tmp/host.js', '/tmp/content.js', false, 'sidebar', [], input,
    'persist:profile', 'browser', 'isolated-host', policy,
  )
  const inactive = build('inactive-space')
  const foreground = build('foreground')
  assert.equal(inactive.browserTabSessionOptions?.deferUntilWindowActivation, true)
  assert.equal(foreground.browserTabSessionOptions?.deferUntilWindowActivation, undefined)
  assert.equal(inactive.browserTabSessionWindow?.activeTabId, input.activeTabId)
  assert.equal(inactive.browserTabSessionWindow?.tabs[2].restoreDisposition, 'on-demand')
  assert.equal(inactive.browserTabSessionOptions?.partition, 'persist:profile')
  assert.equal(inactive.browserTabSessionOptions?.preloadPath, '/tmp/content.js')
  assert.equal(inactive.webPreferences?.partition, 'isolated-host')
  assert.equal(inactive.show, false)
  assert.equal(inactive.profilePersistentTabs, false)
})

test('old Electron must fail closed before constructing an inactive restored Space', () => {
  assert.throws(() => windowOptions.assertBrowserTabSessionRestoreSupport('inactive-space', {}),
    /requires native deferUntilWindowActivation/)
  assert.throws(() => windowOptions.assertBrowserTabSessionRestoreSupport('inactive-space', { activateBrowserTabSession: true }),
    /requires native deferUntilWindowActivation/)
  assert.doesNotThrow(() => windowOptions.assertBrowserTabSessionRestoreSupport('foreground', {}))
  assert.doesNotThrow(() => windowOptions.assertBrowserTabSessionRestoreSupport('inactive-space', {
    activateBrowserTabSession() { throw new Error('capability probe must not invoke activation') },
  }))
})
