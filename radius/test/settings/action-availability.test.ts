import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { rendererActionContext } from '../../src/renderer/features/navigation/services/renderer-action-context'
import { performRendererAction, readRendererActionCatalog, subscribeRendererActionCatalog } from '../../src/renderer/features/navigation/services/renderer-actions-service'
import { rendererNativeBrowserShellTabsBridgeStore } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-bridge'
import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source'
import { rendererProfilesStore, type RendererProfilesSnapshot } from '../../src/renderer/features/profiles/state/renderer-profiles-store'
import { settingsPreferencesStore } from '../../src/renderer/features/settings/state/settings-preferences-store'
import { rendererTabContentRuntimeService } from '../../src/renderer/features/tabs/runtime/renderer-tab-content-runtime-service'
import { RendererBrowserShortcutRegistry, rendererBrowserShortcutRegistry } from '../../src/renderer/lib/shortcuts/renderer-browser-shortcut-registry'
import { BROWSER_SHORTCUTS, type BrowserShortcutId, type BrowserKeybindingsSnapshot } from '../../src/shared/shortcuts/contracts'
import type { OmnibarOverlaySuggestion } from '../../src/shared/omnibar-overlay/contracts'
import { rendererChatShellService } from '../../src/renderer/features/chat/host/renderer-chat-shell-service'
import { rendererChatConversationService } from '../../src/renderer/features/chat/host/renderer-chat-conversation-service'
import { browserShellTabExtrasStore, type BrowserShellTabExtras } from '../../src/renderer/features/tabs/state/tab-extras-store'

const keybindings: BrowserKeybindingsSnapshot = { version: 1, platform: 'darwin', commands: BROWSER_SHORTCUTS.map(command => ({
  ...command, defaultAccelerator: command.accelerator, display: null, defaultDisplay: null,
  normalizedAccelerator: null, normalizedAlternateAccelerators: [], remappable: true,
  conflictPolicy: 'radius-first', defaultConflictPolicy: 'radius-first', conflicts: [],
})) }
const ids = (rows: readonly OmnibarOverlaySuggestion[]) => rows.map(row => row.actionId)

function profiles(): RendererProfilesSnapshot {
  const profile = { id: 'one', name: 'One', avatar: '', partition: 'persist:one', createdAtMs: 0, allowChromeHistory: true }
  return { ready: true, currentProfile: profile, profiles: [profile, { ...profile, id: 'two', name: 'Two' }] }
}

function state(): NativeBrowserShellTabsSourceSnapshot {
  return {
    activeTabId: 1,
    tabs: [
      { tabId: 1, url: 'radius://newtab/', canGoBack: false, canGoForward: false, loading: false },
      { tabId: 2, url: 'https://example.com' },
      { tabId: 3, url: 'https://example.org' },
    ],
    tabGroups: [{ id: 'project', kind: 'project-chat', name: 'Project', projectId: 'project:%2Fproject', tabIds: [1, 2] }],
    tabGroupSections: [],
    // Native projection: tabs 1 and 2 share one split slot.
    tabSlots: [
      { slotId: 'split', split: true, leaves: [{ tabId: 1 }, { tabId: 2 }] },
      { slotId: 'other', split: false, leaves: [{ tabId: 3 }] },
    ],
  } as NativeBrowserShellTabsSourceSnapshot
}

test('action context uses native slots, current navigation, newtab-only attachment and profile restrictions', () => {
  const current = state()
  const profile = profiles()
  const handlers = new Set<BrowserShortcutId>(['tabs.next'])
  let context = rendererActionContext(current, profile, handlers, true)
  assert.equal(context.tabCount, 3)
  assert.equal(context.tabSlotCount, 2)
  assert.equal(context.isNewChat, true)
  assert.equal(context.isChat, true)
  assert.equal(context.canBookmark, false)
  assert.equal(context.hasProject, true)
  assert.equal(context.availableRendererCommands, handlers)

  current.tabs[0].url = 'radius://chat/?id=existing'
  context = rendererActionContext(current, profile, handlers, false)
  assert.equal(context.isNewChat, false, 'Existing conversations cannot open the newtab project picker')
  assert.equal(context.isChat, true)

  current.tabs[0].url = 'https://example.com'
  current.tabs[0].canGoBack = true
  current.tabs[0].loading = true
  current.tabGroups[0].kind = 'user'
  context = rendererActionContext(current, profile, handlers, true)
  assert.equal(context.hasProject, false, 'A normal group with stale project metadata is not a project')
  assert.equal(context.isChat, false)
  assert.equal(context.canGoBack, true)
  assert.equal(context.isLoading, true)
  assert.equal(context.canBookmark, true)

  profile.currentProfile = { ...profile.currentProfile!, offTheRecord: true }
  context = rendererActionContext(current, profile, handlers, false)
  assert.equal(context.isPrivate, true)
  assert.equal(context.canOpenHistory, false)
  const empty = rendererActionContext(undefined, profile, handlers, false)
  assert.equal(empty.hasTab, false)
  assert.equal(empty.tabSlotCount, 0)
  assert.equal(empty.activeTabIndex, -1)
})

function harness(t: TestContext) {
  const current = state()
  const profile = profiles()
  const tabListeners = new Set<() => void>()
  const profileListeners = new Set<() => void>()
  const settingsListeners = new Set<() => void>()
  const bridgeListeners = new Set<() => void>()
  const registry = new RendererBrowserShortcutRegistry()
  const releaseCommands = new Map<BrowserShortcutId, () => void>()
  for (const { id, target } of BROWSER_SHORTCUTS) if (target !== 'main') releaseCommands.set(id, registry.register(id, {}, () => {}))
  const subscribe = (listeners: Set<() => void>) => (listener: () => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  t.mock.method(rendererNativeBrowserShellTabsBridgeStore, 'getSnapshot', () => ({ source: {
    getSnapshot: () => current, subscribe: subscribe(tabListeners),
  } }))
  t.mock.method(rendererNativeBrowserShellTabsBridgeStore, 'subscribe', subscribe(bridgeListeners))
  t.mock.method(rendererProfilesStore, 'getSnapshot', () => profile)
  t.mock.method(rendererProfilesStore, 'subscribe', subscribe(profileListeners))
  let spaceCount = 2
  const settings = settingsPreferencesStore.getSnapshot()
  t.mock.method(settingsPreferencesStore, 'getSnapshot', () => ({ ...settings, preferences: {
    ...settings.preferences, actionKeybindings: keybindings, spaceCount,
    actionsConfiguration: { pinned: ['profiles.switch-3'], overrides: { 'profiles.switch-3': { visible: true } } },
  } }))
  t.mock.method(settingsPreferencesStore, 'subscribe', subscribe(settingsListeners))
  t.mock.method(rendererBrowserShortcutRegistry, 'get', id => registry.get(id))
  t.mock.method(rendererBrowserShortcutRegistry, 'subscribe', listener => registry.subscribe(listener))
  let recentlyClosed = false
  t.mock.method(rendererTabContentRuntimeService, 'hasRecentlyClosedEntry', async () => recentlyClosed)
  const calls: BrowserShortcutId[] = []
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    browserShell: { runBrowserShortcut: async (id: BrowserShortcutId) => { calls.push(id); return true } },
  } })
  t.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  return { current, profile, calls, registry, tabListeners, profileListeners, settingsListeners, bridgeListeners,
    setSpaceCount: (value: number) => { spaceCount = value; for (const listener of settingsListeners) listener() },
    releaseCommand: (id: BrowserShortcutId) => releaseCommands.get(id)?.(),
    setRecentlyClosed: (value: boolean) => { recentlyClosed = value },
    emitTabs: () => { for (const listener of tabListeners) listener() },
    emitProfiles: () => { for (const listener of profileListeners) listener() },
  }
}

test('an open catalog reacts to Spaces, profiles, native tab/navigation state and handler lifecycle, then unsubscribes', async t => {
  const h = harness(t)
  const updates: string[][] = []
  const dispose = subscribeRendererActionCatalog('prompt', rows => updates.push(ids(rows) as string[]))
  t.after(dispose)
  await setImmediate()
  const current = ids(readRendererActionCatalog('prompt'))
  assert.ok(!current.includes('profiles.switch-3'))
  assert.ok(!current.includes('tabs.select-3'), 'Split panes do not create an extra keyboard slot')
  assert.ok(current.includes('tabs.select-9'))
  assert.ok(!current.includes('nav.back'))
  assert.ok(!current.includes('tabs.reopen-closed'))
  // Adding a Space within an existing Profile makes its numbered command available.
  h.setSpaceCount(3)
  h.current.tabs[0].canGoBack = true
  h.emitTabs()
  await setImmediate()
  assert.ok(updates.at(-1)?.includes('profiles.switch-3'))
  assert.ok(updates.at(-1)?.includes('nav.back'))
  const previousUpdates = updates.length
  h.emitTabs(); h.emitTabs()
  await setImmediate()
  assert.equal(updates.length, previousUpdates, 'Unchanged source events do not reset native rows')

  h.releaseCommand('dev-tools.toggle')
  await setImmediate()
  assert.ok(!updates.at(-1)?.includes('dev-tools.toggle'))
  h.registry.register('dev-tools.toggle', {}, () => {})
  await setImmediate()
  assert.ok(updates.at(-1)?.includes('dev-tools.toggle'), 'Handlers can become available again without reopening')
  h.setRecentlyClosed(true)
  h.emitProfiles()
  await setImmediate()
  assert.ok(updates.at(-1)?.includes('tabs.reopen-closed'))
  dispose()
  assert.equal(h.tabListeners.size + h.profileListeners.size + h.settingsListeners.size + h.bridgeListeners.size, 0)
  const count = updates.length
  h.emitProfiles(); h.emitTabs()
  await setImmediate()
  assert.equal(updates.length, count)
})

test('execution rechecks current context and cannot run a stale Space, page or restore command', async t => {
  const h = harness(t)
  await performRendererAction('profiles.switch-2', 1)
  assert.deepEqual(h.calls, ['profiles.switch-2'])
  h.setSpaceCount(1)
  await assert.rejects(performRendererAction('profiles.switch-2', 1), /no longer available/)
  await assert.rejects(performRendererAction('nav.back', 1), /no longer available/)
  await assert.rejects(performRendererAction('tabs.reopen-closed', 1), /no longer available/)
  h.current.tabs[0].url = 'radius://chat/?id=existing'
  await assert.rejects(performRendererAction('chat.attach-project', 1), /no longer available/)
  h.releaseCommand('dev-tools.toggle')
  await assert.rejects(performRendererAction('dev-tools.toggle', 1), /no longer available/)
  h.current.activeTabId = 2
  await assert.rejects(performRendererAction('profiles.switch-1', 1), /no longer active/)
  assert.deepEqual(h.calls, ['profiles.switch-2'], 'No stale command reaches IPC')
})

test('Files catalog skips the sole root and refreshes as project data and live tab attachments change', async t => {
  const h = harness(t)
  const projects = { ...rendererChatShellService.getSnapshot(), projectsById: {} as Record<string, { rootPath: string; label: string }> }
  const projectListeners = new Set<() => void>(), extrasListeners = new Set<() => void>()
  const extras: Record<number, BrowserShellTabExtras | undefined> = {}
  t.mock.method(rendererChatShellService, 'getSnapshot', () => projects)
  t.mock.method(rendererChatShellService, 'subscribe', listener => {
    projectListeners.add(listener); return () => projectListeners.delete(listener)
  })
  t.mock.method(rendererChatConversationService, 'getBrowserTabExtras', id => extras[id])
  t.mock.method(browserShellTabExtrasStore, 'subscribe', listener => {
    extrasListeners.add(listener); return () => extrasListeners.delete(listener)
  })
  const rows: OmnibarOverlaySuggestion[] = []
  const dispose = subscribeRendererActionCatalog('files-live', actions => rows.push(actions.find(row => row.actionId === 'files.picker')!))
  t.after(dispose)
  assert.equal(readRendererActionCatalog('files-live')[0].subaction?.id, 'files')
  projects.projectsById['project:%2Fproject'] = { rootPath: '/project', label: 'Project' }
  for (const listener of projectListeners) listener()
  await setImmediate()
  assert.equal(rows.at(-1)?.subaction?.placeholder, 'Search files in /project…')
  // A second group/tab attached to the same root must not add another choice.
  extras[3] = { projectPath: '/project' }
  for (const listener of extrasListeners) listener()
  await setImmediate()
  assert.equal(readRendererActionCatalog('files-live')[0].subaction?.id, 'files:%2Fproject')
  extras[3] = { projectPath: '/worktree', workspaceKind: 'worktree' }
  for (const listener of extrasListeners) listener()
  await setImmediate()
  assert.equal(rows.at(-1)?.subaction?.id, 'files')
  h.current.tabGroups = []
  h.emitTabs()
  await setImmediate()
  assert.equal(rows.at(-1)?.subaction?.placeholder, 'Search files in /worktree…')
  dispose()
  assert.equal(projectListeners.size + extrasListeners.size, 0)
})

test('late history checks cannot overwrite a newer context or refresh a dismissed palette', async t => {
  const h = harness(t)
  const pending: Array<(value: boolean) => void> = []
  t.mock.method(rendererTabContentRuntimeService, 'hasRecentlyClosedEntry', () => new Promise<boolean>(resolve => { pending.push(resolve) }))
  const updates: string[][] = []
  const dispose = subscribeRendererActionCatalog('prompt', rows => updates.push(ids(rows) as string[]))
  t.after(dispose)
  h.emitProfiles()
  assert.equal(pending.length, 2)
  pending[1](false)
  await setImmediate()
  pending[0](true)
  await setImmediate()
  assert.ok(!ids(readRendererActionCatalog('prompt')).includes('tabs.reopen-closed'))
  h.emitProfiles()
  dispose()
  const count = updates.length
  pending[2](true)
  await setImmediate()
  assert.equal(updates.length, count)
  assert.ok(!ids(readRendererActionCatalog('prompt')).includes('tabs.reopen-closed'))
})

test('registry availability notifications respect owner replacement, fallback handlers and cleanup', () => {
  const registry = new RendererBrowserShortcutRegistry()
  let notifications = 0
  const stop = registry.subscribe(() => { notifications++ })
  const owner = {}
  const old = registry.register('tabs.next', owner, () => {})
  const replacement = registry.register('tabs.next', owner, () => {})
  const fallback = registry.register('tabs.next', {}, () => {}, 'feature')
  assert.equal(notifications, 1)
  old(); replacement()
  assert.ok(registry.get('tabs.next'))
  assert.equal(notifications, 1)
  fallback()
  assert.equal(notifications, 2)
  stop()
  registry.register('tabs.next', {}, () => {})
  assert.equal(notifications, 2)
})
