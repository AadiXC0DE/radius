import assert from 'node:assert/strict'
import test from 'node:test'

import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import { RendererBrowserShortcutRegistry } from '../../src/renderer/lib/shortcuts/renderer-browser-shortcut-registry.ts'
import {
  RendererNativeProductShortcutService,
} from '../../src/renderer/lib/shortcuts/renderer-native-product-shortcut-service.ts'
import { parseTerminalPopoutPageUrl } from '../../src/shared/internal-pages/urls.ts'
import { getShortcut, type BrowserShortcutSnapshotEntry, type BrowserShortcutTriggerEvent } from '../../src/shared/shortcuts/contracts.ts'
import { RendererBrowserShortcutTransport } from '../../src/renderer/lib/shortcuts/renderer-browser-shortcut-transport.ts'
import type { WebsiteKeybindingEventDetail } from '../../src/renderer/lib/shortcuts/keybindings-state.ts'
import { createProjectRecord } from '../../src/renderer/features/chat/lib/chat-project-domain.ts'

function snapshot(
  overrides: Partial<NativeBrowserShellTabsSourceSnapshot> = {},
): NativeBrowserShellTabsSourceSnapshot {
  return {
    activeTabId: 7,
    tabs: [{ tabId: 7, url: 'radius://newtab/' }],
    tabGroups: [{
      id: 'group-project',
      kind: 'project-chat',
      name: 'Radius',
      projectId: 'project:%2Frepos%2Fradius',
      tabIds: [7],
    }],
    ...overrides,
  } as NativeBrowserShellTabsSourceSnapshot
}

test('native product shortcuts resolve the latest active tab and project section outside React', async () => {
  const registry = new RendererBrowserShortcutRegistry()
  const calls: Array<{ action: string; value: unknown }> = []
  let current = snapshot()
  const service = new RendererNativeProductShortcutService(
    registry,
    {
      focusActiveTabSurfaceFromShortcut: (focusMode) => {
        calls.push({ action: 'focus', value: focusMode })
        return true
      },
    },
    {
      createWorktreeFromProjectSection: async (section) => {
        calls.push({ action: 'worktree', value: section })
        return { status: 'completed', value: { workspaceId: 'workspace-1', setupStarted: true } }
      },
    },
    {
      dispatchAttachProject: (browserTabId) => {
        calls.push({ action: 'attach-project', value: browserTabId })
      },
      getProjectsById: () => ({
        'project:%2Frepos%2Fradius': {
          id: 'project:%2Frepos%2Fradius',
          kind: 'project',
          label: 'Radius',
          rootPath: '/repos/radius',
        },
      }),
      reportFailure: (operation, error) => {
        calls.push({ action: `failure:${operation}`, value: error })
      },
    },
    undefined,
    async (tabId) => { calls.push({ action: 'site-settings', value: tabId }) },
  )

  service.update({ getSnapshot: () => current })
  registry.get('worktrees.new')?.()
  registry.get('chat.attach-project')?.()
  registry.get('chat.focus-composer')?.()
  await Promise.resolve()

  assert.equal(calls[0]?.action, 'worktree')
  assert.deepEqual(calls[0]?.value, {
    collapsed: false,
    chromeHeight: 34,
    contentVisible: true,
    empty: false,
    groupIds: ['group-project'],
    height: 34,
    id: 'project:%2Frepos%2Fradius',
    mounted: true,
    rootPath: '/repos/radius',
    rowCount: 1,
    tabIds: [7],
    title: 'Radius',
    titleVisible: true,
  })
  assert.deepEqual(calls.slice(1), [
    { action: 'attach-project', value: 7 },
    { action: 'focus', value: 'chat-composer' },
  ])

  current = snapshot({
    activeTabId: 9,
    tabs: [{ tabId: 9, url: 'https://example.com' }],
    tabGroups: [],
  })
  registry.get('worktrees.new')?.()
  registry.get('chat.attach-project')?.()
  registry.get('chat.focus-composer')?.()
  assert.equal(calls.length, 4)
  assert.deepEqual(calls.at(-1), { action: 'site-settings', value: 9 })

  current = snapshot({ activeTabId: 99, tabs: [], tabGroups: [] })
  registry.get('chat.focus-composer')?.()
  assert.equal(calls.length, 4, 'A stale active tab cannot open another tab’s settings')

  current = snapshot({
    activeTabId: 11,
    tabs: [{ tabId: 11, url: 'radius://chat/?id=conversation-1' }],
    tabGroups: [],
  })
  registry.get('chat.focus-composer')?.()
  assert.deepEqual(calls.at(-1), { action: 'focus', value: 'chat-composer' })

  service.stop()
  assert.equal(registry.get('worktrees.new'), undefined)
  assert.equal(registry.get('chat.attach-project'), undefined)
  assert.equal(registry.get('chat.focus-composer'), undefined)
})

test('native product shortcut registrations retarget and report rejected promises', async () => {
  const registry = new RendererBrowserShortcutRegistry()
  const failures: string[] = []
  let current = snapshot()
  const service = new RendererNativeProductShortcutService(
    registry,
    { focusActiveTabSurfaceFromShortcut: () => false },
    {
      createWorktreeFromProjectSection: async () => {
        throw new Error('create failed')
      },
    },
    {
      dispatchAttachProject: () => {},
      getProjectsById: () => ({
        'project:%2Frepos%2Fradius': {
          id: 'project:%2Frepos%2Fradius',
          kind: 'project',
          label: 'Radius',
          rootPath: '/repos/radius',
        },
      }),
      reportFailure: (operation) => { failures.push(operation) },
    },
  )

  service.update({ getSnapshot: () => current })
  registry.get('worktrees.new')?.()
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(failures, ['worktrees.new'])

  current = snapshot({ activeTabId: null, tabs: [], tabGroups: [] })
  registry.get('worktrees.new')?.()
  assert.deepEqual(failures, ['worktrees.new'])
})

function terminalSplitFixture(projectsById: Record<string, ReturnType<typeof createProjectRecord>> = {}) {
  const registry = new RendererBrowserShortcutRegistry()
  const calls: unknown[][] = []
  const failures: unknown[][] = []
  let current = snapshot({
    tabGroups: [],
    splitTabWithUrl: async (...args) => { calls.push(args); return 42 },
  })
  const service = new RendererNativeProductShortcutService(registry,
    { focusActiveTabSurfaceFromShortcut: () => { throw new Error('Do not focus the old composer') } },
    { createWorktreeFromProjectSection: async () => { throw new Error('Do not create a worktree') } },
    { dispatchAttachProject: () => {}, getProjectsById: () => projectsById,
      reportFailure: (...args) => { failures.push(args) } })
  service.update({ getSnapshot: () => current })
  return { registry, service, calls, failures, setSnapshot: (value: typeof current) => { current = value } }
}

test('page-chat shortcut uses the current native pane, never side-chat or the old input', async () => {
  const registry = new RendererBrowserShortcutRegistry()
  const sources: number[] = []
  const failures: string[] = []
  let current = snapshot({ activeTabId: 7, tabs: [{ tabId: 7, url: 'https://example.test' }] })
  const service = new RendererNativeProductShortcutService(registry,
    { focusActiveTabSurfaceFromShortcut: () => { throw new Error('Do not refocus the source') } },
    { createWorktreeFromProjectSection: async () => { throw new Error('Do not create a project') } },
    { dispatchAttachProject: () => {}, getProjectsById: () => ({}), reportFailure: id => { failures.push(id) } },
    async target => { sources.push(target.activeTabId!); return 21 })
  service.update({ getSnapshot: () => current })
  const run = registry.get('chat.split-with-page')!
  assert.equal(typeof run, 'function')
  run()
  current = snapshot({ activeTabId: 9, tabs: [{ tabId: 9, url: 'radius://chat/?id=old' }] })
  run()
  await Promise.resolve()
  assert.deepEqual(sources, [7, 9])
  assert.deepEqual(failures, [])
  service.stop()
  assert.equal(registry.get('chat.split-with-page'), undefined)
  run()
  assert.deepEqual(sources, [7, 9])
})

test('page-chat shortcut is dispatched once when main and website both report Command+Shift+E', async () => {
  const registry = new RendererBrowserShortcutRegistry()
  let calls = 0
  const service = new RendererNativeProductShortcutService(registry,
    { focusActiveTabSurfaceFromShortcut: () => false },
    { createWorktreeFromProjectSection: async () => { throw new Error('unexpected worktree') } },
    { dispatchAttachProject: () => {}, getProjectsById: () => ({}), reportFailure: (_id, error) => { throw error } },
    async () => { calls += 1; return 21 })
  service.update({ getSnapshot: () => snapshot() })
  let main: (event: BrowserShortcutTriggerEvent) => void = () => {}
  let page: (event: WebsiteKeybindingEventDetail) => void = () => {}
  const scheduled: Array<() => void> = []
  let legacyCalls = 0
  const release = registry.register('chat.split-with-page', {}, () => { legacyCalls += 1 }, 'feature')
  const entry = { ...getShortcut('chat.split-with-page')!, normalizedAccelerator: 'Command+Shift+E',
    conflictPolicy: 'radius-first', normalizedAlternateAccelerators: [] } as BrowserShortcutSnapshotEntry
  const transport = new RendererBrowserShortcutTransport(registry, {
    addWebsiteKeybindingListener: listener => { page = listener; return () => {} },
    onBrowserShortcut: listener => { main = listener; return () => {} },
    dispatchUnhandled: () => { throw new Error('unhandled') }, now: () => 100,
    schedule: callback => { scheduled.push(callback) }, confirmWebsiteConflict: () => false,
    setKeybindingConflictPolicy: async () => {}, runBrowserShortcut: async () => { throw new Error('loop') },
  }, { ensureSubscription: () => {}, findWebsiteEntry: accelerator => accelerator === 'Command+Shift+E' ? entry : null })
  transport.start()
  page({ accelerator: 'Command+Shift+E', defaultPrevented: true })
  main({ id: 'chat.split-with-page' })
  scheduled.splice(0).forEach(callback => callback())
  await Promise.resolve()
  assert.equal(calls, 1)
  assert.equal(legacyCalls, 0)
  transport.dispose(); release(); service.stop()
})

test('command-j creates a fresh downward terminal split from browser, chat and terminal panes', async () => {
  const fixture = terminalSplitFixture()
  const scopes = new Set<string>()
  for (const [index, url] of ['https://example.test', 'radius://chat/', 'radius://terminal/', 'about:blank'].entries()) {
    const tabId = index + 1
    fixture.setSnapshot(snapshot({ activeTabId: tabId, tabs: [{ tabId, url }],
      tabGroups: [],
      splitTabWithUrl: async (...args) => { fixture.calls.push(args); return 42 } }))
    const run = fixture.registry.get('terminal.split-down')
    assert.equal(typeof run, 'function')
    run!()
    await Promise.resolve()
    const [rawUrl, direction, options] = fixture.calls.at(-1)!
    const terminal = parseTerminalPopoutPageUrl(String(rawUrl))
    assert.ok(terminal)
    assert.equal(direction, 'down')
    assert.deepEqual(options, { anchorTabId: tabId })
    assert.equal(terminal.allowHomeDirectory, true)
    assert.equal(terminal.transferTerminalTabs, undefined)
    assert.equal(terminal.ownerBrowserTabId, undefined, 'The new terminal must not own the source tab')
    scopes.add(terminal.scopeId)
  }
  assert.equal(scopes.size, 4)
  assert.equal(fixture.calls.length, 4)
  assert.deepEqual(fixture.failures, [])
  fixture.service.stop()
  assert.equal(fixture.registry.get('terminal.split-down'), undefined)
})

test('native terminal shortcut resolves project folders through its host without source-tab project metadata', async () => {
  const project = createProjectRecord('/repos/radius/worktrees/feature', 'Feature', 1, undefined,
    { kind: 'worktree', workspaceId: 'worktree', sourceProjectPath: '/repos/radius' })
  const h = terminalSplitFixture({ [project.id]: project })
  h.setSnapshot(snapshot({
    tabGroups: [{ id: 'group', kind: 'project-chat', projectId: project.id, tabIds: [7] }],
    splitTabWithUrl: async (...args) => { h.calls.push(args); return 42 },
  }))
  h.registry.get('terminal.split-down')!()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(h.failures, [])
  assert.equal(h.calls.length, 1)
  const [url, direction, options] = h.calls[0] as Parameters<NativeBrowserShellTabsSourceSnapshot['splitTabWithUrl']>
  assert.equal(parseTerminalPopoutPageUrl(url)?.projectPath, project.rootPath)
  assert.equal(direction, 'down')
  assert.equal(options?.tabExtras?.workspaceId, 'worktree')
  h.service.stop()
})

test('command-j resolves the native project folder even before chat-project hydration', async () => {
  const h = terminalSplitFixture()
  h.setSnapshot(snapshot({ splitTabWithUrl: async (...args) => { h.calls.push(args); return 42 } }))
  h.registry.get('terminal.split-down')!()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(h.failures, [])
  assert.equal(h.calls.length, 1)
  const [url, direction, options] = h.calls[0] as Parameters<NativeBrowserShellTabsSourceSnapshot['splitTabWithUrl']>
  assert.equal(parseTerminalPopoutPageUrl(url)?.projectPath, '/repos/radius')
  assert.equal(parseTerminalPopoutPageUrl(url)?.allowHomeDirectory, false)
  assert.equal(direction, 'down')
  assert.equal(options?.tabExtras?.projectPath, '/repos/radius')
  h.service.stop()
})

test('terminal split shortcut refuses missing anchors and reports native rejections without a new-tab fallback', async () => {
  const fixture = terminalSplitFixture()
  const run = fixture.registry.get('terminal.split-down')
  assert.equal(typeof run, 'function')
  for (const activeTabId of [null, 999]) {
    fixture.setSnapshot(snapshot({ activeTabId }))
    run!()
    await Promise.resolve()
  }
  assert.deepEqual(fixture.calls, [])
  assert.deepEqual(fixture.failures, [])
  fixture.setSnapshot(snapshot({ tabGroups: [], splitTabWithUrl: async () => null }))
  run!()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(fixture.failures.length, 1)
  assert.equal(fixture.failures[0]?.[0], 'terminal.split-down')
  fixture.setSnapshot(snapshot({ tabGroups: [], splitTabWithUrl: async () => { throw new Error('native rejected') } }))
  run!()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(fixture.failures.length, 2)
  assert.match(String(fixture.failures[1]?.[1]), /native rejected/)
  fixture.service.stop()
  run!()
  assert.equal(fixture.failures.length, 2)
})

for (const accelerator of ['Command+J', 'control+`']) {
test(`terminal split via ${accelerator} gets one dispatch when main and page both arrive`, async () => {
  const fixture = terminalSplitFixture()
  let main: (event: BrowserShortcutTriggerEvent) => void = () => {}
  let page: (event: WebsiteKeybindingEventDetail) => void = () => {}
  let now = 100
  const scheduled: Array<() => void> = []
  let legacyCalls = 0
  const releaseLegacy = fixture.registry.register('terminal.split-down', {}, () => { legacyCalls += 1 }, 'feature')
  const definition = getShortcut('terminal.split-down')!
  const entry = { ...definition, accelerator: 'Command+J', normalizedAccelerator: 'Command+J',
    conflictPolicy: 'radius-first', normalizedAlternateAccelerators: ['control+`'] } as BrowserShortcutSnapshotEntry
  const transport = new RendererBrowserShortcutTransport(fixture.registry, {
    addWebsiteKeybindingListener: listener => { page = listener; return () => { page = () => {} } },
    onBrowserShortcut: listener => { main = listener; return () => { main = () => {} } },
    dispatchUnhandled: () => { throw new Error('Shortcut must be registered') },
    now: () => now,
    schedule: callback => { scheduled.push(callback) },
    confirmWebsiteConflict: () => false,
    setKeybindingConflictPolicy: async () => {},
    runBrowserShortcut: async () => { throw new Error('No loop back into main') },
  }, { ensureSubscription: () => {}, findWebsiteEntry: key => key === accelerator ? entry : null })
  transport.start()
  page({ accelerator, defaultPrevented: true })
  main({ id: 'terminal.split-down' })
  scheduled.splice(0).forEach(callback => callback())
  await Promise.resolve()
  assert.equal(fixture.calls.length, 1)
  assert.equal(legacyCalls, 0, 'Native handler takes precedence over compatibility registration')
  now += 300
  page({ accelerator, defaultPrevented: false })
  scheduled.splice(0).forEach(callback => callback())
  await Promise.resolve()
  assert.equal(fixture.calls.length, 2, 'Page fallback still works when main did not dispatch')
  transport.dispose(); fixture.service.stop(); releaseLegacy()
})
}
