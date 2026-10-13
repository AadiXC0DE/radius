import assert from 'node:assert/strict'
import test from 'node:test'

import { TabWorkspaceModel } from '../../src/renderer/features/tabs/workspace/tab-workspace-model.ts'
import {
  RendererTabCloseService,
  type RendererTabCloseRuntimeBinding,
} from '../../src/renderer/features/tabs/runtime/renderer-tab-close-service.ts'
import type { WebContentsHandle } from '../../src/renderer/features/tabs/runtime/tab-manager.ts'

function setup(url: string, options: { popup?: boolean; grouped?: boolean } = {}) {
  const model = new TabWorkspaceModel()
  const service = new RendererTabCloseService()
  const events: string[] = []
  let blocked = false
  let tabId = 7
  let revision = 31
  let ids = [tabId]
  const snapshot = () => ({
    revision,
    layoutRevision: revision,
    ids,
    activeTabId: ids[0] ?? null,
    states: [],
    groups: [],
    handles: [],
  }) as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot
  type Capabilities = Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0]
  const close: Capabilities['closeTabs'] = async (closeOptions) => {
    events.push('native-close')
    assert.deepEqual(closeOptions.tabIds, [tabId])
    const restore = closeOptions?.beforeClose?.(tabId, {
      orderedTabIds: ids,
      tabIndex: 0,
      phase: 'initial',
    })
    if (restore) assert.equal(restore.restoreToken, 'restore-last-tab')
    if (!blocked) {
      ids = []
      revision += 1
    }
    return {
      acceptedRevision: revision,
      acceptedLayoutRevision: revision,
      snapshot: snapshot(),
      activeTabId: ids[0] ?? null,
      closedTabIds: blocked ? [] : [tabId],
      blockedTabIds: blocked ? [tabId] : [],
      results: { [tabId]: { closed: !blocked } },
    } as BrowserShellElectronWebContentsCloseTabsResult
  }
  model.bindNativeCapabilities({
    closeActiveTab: async (closeOptions) => {
      assert.equal(closeOptions.activeTabId, tabId)
      assert.equal(closeOptions.nextActiveTabId, null)
      return close({ ...closeOptions, tabIds: [tabId] })
    },
    closeTabs: close,
    readNativeSnapshot: snapshot,
    resolveLiveNativeGroupId: () => null,
  } as Capabilities)
  const open = () => {
    model.foldNativeCommit({ revision, layoutRevision: revision, ids, activeTabId: tabId }, {
      groups: options.grouped ? [{
        id: 'project-1', name: 'Project', tabIds: [tabId], collapsed: false,
        createdAt: 1, kind: 'project', managed: true, projectId: 'project-1',
      }] : [],
      splits: {
        slots: [{ id: 'slot', root: { kind: 'leaf', id: 'cell', tabId } }],
        activeSlotId: 'slot', focusedCellId: 'cell',
      },
    })
    model.publishCoherent()
  }
  open()
  const binding: RendererTabCloseRuntimeBinding = {
    workspaceModel: model,
    getNativeRevision: () => revision,
    resolveHandles: (requested) => requested.map((id) => ({
      id, url, title: 'Last tab', isDestroyed: false,
    }) as unknown as WebContentsHandle),
    prepareRecentlyClosed: (handle, tabIndex) => ({
      url: handle.url, tabIndex, restoreToken: 'restore-last-tab',
    }),
    stashRecentlyClosed: () => events.push('stash'),
    recordRecentlyClosed: () => { events.push('record') },
    prepareRecentlyClosedGroup: () => null,
    recordRecentlyClosedGroup: () => {},
    onCommitted: () => { events.push('commit'); model.publishCoherent() },
    activateRetainedTab: async () => {},
    afterDerivedClose: () => events.push('cleanup'),
    canAdoptNativeActiveClose: () => true,
    closeWindow: () => events.push('close-window'),
    closeWindowOnLastTab: () => options.popup ?? false,
    createLastTabReplacement: async () => {
      events.push('replacement')
      return { outcome: 'created', tabId: 100 }
    },
    subscribeNativeActiveClose: () => null,
  }
  service.bind({}, binding)
  return {
    model, service, events,
    setBlocked: (value: boolean) => { blocked = value },
    reopen: () => { tabId += 1; ids = [tabId]; revision += 1; open(); return tabId },
  }
}

function assertEmpty(model: TabWorkspaceModel) {
  assert.deepEqual(model.getSnapshot().orderedTabIds, [])
  assert.equal(model.getSnapshot().activeTabId, null)
  assert.deepEqual(model.getSnapshot().splits, {
    slots: [], activeSlotId: null, focusedCellId: null,
  })
}

for (const url of ['https://example.test', 'radius://chat/', 'radius://terminal/', 'radius://diff/', 'about:blank']) {
  for (const entry of ['sidebar', 'shortcut', 'clear'] as const) {
    test(`${entry}: closing the final ${url} leaves an empty window without a replacement`, async () => {
      const { model, service, events } = setup(url)
      if (entry === 'sidebar') assert.equal(await service.closeTab(7), true)
      else if (entry === 'shortcut') {
        const result = await service.closeActiveTab({ activeTabId: 7 })
        assert.equal(result.status, 'closed')
        assert.equal(result.replacement, null)
      } else assert.deepEqual((await service.closeTabs([7]))?.closedTabIds, [7])
      assertEmpty(model)
      assert.equal(events.filter((event) => event === 'native-close').length, 1)
      assert.equal(events.filter((event) => event === 'record').length, 1)
      assert.ok(events.includes('commit'))
      assert.ok(!events.includes('replacement'))
      assert.ok(!events.includes('close-window'))
    })
  }
}

test('a blocked final close keeps the tab; accepting the retry leaves the placeholder', async () => {
  const { model, service, events, setBlocked } = setup('https://example.test')
  setBlocked(true)
  assert.equal(await service.closeTab(7), false)
  assert.equal(model.getSnapshot().activeTabId, 7)
  assert.deepEqual(model.getSnapshot().orderedTabIds, [7])
  assert.ok(!events.includes('record'))
  assert.ok(!events.includes('replacement'))
  assert.ok(!events.includes('close-window'))
  setBlocked(false)
  assert.equal(await service.closeTab(7), true)
  assertEmpty(model)
  assert.equal(events.filter((event) => event === 'record').length, 1)
  assert.ok(!events.includes('replacement'))
})

for (const popup of [false, true]) {
  test(`closing the final group respects the ${popup ? 'popup' : 'normal'} window policy`, async () => {
    const { model, service, events } = setup('radius://chat/', { popup, grouped: true })
    await service.deleteTabGroup('project-1')
    assertEmpty(model)
    assert.deepEqual(model.getSnapshot().groups, [])
    assert.equal(events.includes('close-window'), popup)
    assert.ok(!events.includes('replacement'))
  })
}

test('popup windows still close only after their final tab accepts the close', async () => {
  const { model, service, events, setBlocked } = setup('https://example.test', { popup: true })
  setBlocked(true)
  assert.equal(await service.closeTab(7), false)
  assert.ok(!events.includes('close-window'))
  setBlocked(false)
  assert.equal(await service.closeTab(7), true)
  assertEmpty(model)
  assert.ok(events.indexOf('close-window') > events.indexOf('commit'))
  assert.ok(!events.includes('replacement'))
})

test('repeated close on an empty window is inert and explicit new tabs can be closed again', async () => {
  const { model, service, events, reopen } = setup('radius://terminal/')
  assert.equal(await service.closeTab(7), true)
  assertEmpty(model)
  const count = events.length
  assert.equal(await service.closeTab(7), false)
  assert.equal((await service.closeActiveTab({ activeTabId: 7 })).status, 'unavailable')
  assert.equal(events.length, count)
  const nextId = reopen()
  assert.equal(model.getSnapshot().activeTabId, nextId)
  assert.equal(await service.closeTab(nextId), true)
  assertEmpty(model)
  assert.ok(!events.includes('replacement'))
  assert.ok(!events.includes('close-window'))
})
