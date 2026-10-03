import assert from 'node:assert/strict'
import test from 'node:test'

import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import type { ProjectGitDiffStatsChangedMessage } from '../../src/shared/internal-pages/contracts/diffs.ts'
import { buildRadiusCoreProjectGitDiffPageUrl } from '../../src/shared/internal-pages/urls.ts'
import {
  RendererProjectGitDiffTabStatsService,
} from '../../src/renderer/features/tabs/runtime/renderer-project-git-diff-tab-stats-service.ts'

test('project-diff stats service follows authoritative tab and WebContents identity', () => {
  const handlers = new Map<string, (payload: unknown) => void>()
  const eventHandlers = new Map<string, EventListener>()
  let typedCleanupCount = 0
  let sourceListener: (() => void) | null = null
  let sourceReleaseCount = 0
  const projectUrl = buildRadiusCoreProjectGitDiffPageUrl({
    projectPath: '/repo/native',
    projectLabel: 'Native',
    mode: 'branch',
    baseBranch: 'main',
  })
  const webContents = {
    id: 7,
    isDestroyed: false,
    url: projectUrl,
    internalPages: {
      onMessage: (channel: string, handler: (payload: unknown) => void) => {
        handlers.set(channel, handler)
        return () => {
          typedCleanupCount += 1
          if (handlers.get(channel) === handler) handlers.delete(channel)
        }
      },
    },
    addEventListener: (type: string, listener: EventListener) => {
      eventHandlers.set(type, listener)
    },
    removeEventListener: (type: string, listener: EventListener) => {
      if (eventHandlers.get(type) === listener) eventHandlers.delete(type)
    },
  }
  let snapshot = {
    tabs: [{ tabId: 7, webContentsId: 7, url: projectUrl }],
    getWebContentsById: (tabId: number) => tabId === 7 ? webContents : null,
  } as unknown as NativeBrowserShellTabsSourceSnapshot
  const source = {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      sourceListener = listener
      return () => {
        sourceReleaseCount += 1
        sourceListener = null
      }
    },
  }
  const accepted: Array<{ tabId: number; message: ProjectGitDiffStatsChangedMessage }> = []
  const cleared: number[] = []
  const pruned: number[][] = []
  const service = new RendererProjectGitDiffTabStatsService({
    clear: (tabId) => { cleared.push(tabId) },
    prune: (liveTabIds) => { pruned.push([...liveTabIds]) },
    set: (tabId, message) => { accepted.push({ tabId, message }) },
    wait: async () => {},
  })
  const owner = {}
  service.bind(owner, source)

  assert.equal(handlers.size, 1)
  assert.equal(eventHandlers.has('ipc-message'), true)
  handlers.values().next().value?.({
    projectPath: '/repo/native',
    mode: 'branch',
    baseBranch: 'main',
    additions: 12,
    deletions: 3,
  })
  handlers.values().next().value?.({
    projectPath: '/repo/spoofed',
    additions: 999,
    deletions: 999,
  })
  assert.deepEqual(accepted.map(({ tabId, message }) => ({
    tabId,
    additions: message.additions,
    deletions: message.deletions,
  })), [{ tabId: 7, additions: 12, deletions: 3 }])
  assert.deepEqual(pruned, [[7]])

  snapshot = {
    ...snapshot,
    tabs: [{ tabId: 7, webContentsId: 7, url: 'https://example.com/' }],
  }
  webContents.url = 'https://example.com/'
  sourceListener?.()
  assert.equal(typedCleanupCount, 1)
  assert.equal(eventHandlers.size, 0)
  assert.deepEqual(cleared, [7])

  assert.equal(service.release({}), false)
  assert.equal(service.release(owner), true)
  assert.equal(sourceReleaseCount, 1)
})

test('project-diff stats service drops messages from a replaced attachment', () => {
  let firstHandler: ((payload: unknown) => void) | null = null
  let sourceListener: (() => void) | null = null
  const projectUrl = buildRadiusCoreProjectGitDiffPageUrl({ projectPath: '/repo/native' })
  const first = {
    id: 1,
    isDestroyed: false,
    url: projectUrl,
    internalPages: {
      onMessage: (_channel: string, handler: (payload: unknown) => void) => {
        firstHandler = handler
        return () => {}
      },
    },
  }
  const second = {
    id: 2,
    isDestroyed: false,
    url: projectUrl,
    internalPages: { onMessage: () => () => {} },
  }
  let current = first
  const source = {
    getSnapshot: () => ({
      tabs: [{ tabId: 1, webContentsId: current.id, url: projectUrl }],
      getWebContentsById: () => current,
    } as unknown as NativeBrowserShellTabsSourceSnapshot),
    subscribe: (listener: () => void) => {
      sourceListener = listener
      return () => {}
    },
  }
  const accepted: number[] = []
  const service = new RendererProjectGitDiffTabStatsService({
    clear: () => {},
    prune: () => {},
    set: (tabId) => { accepted.push(tabId) },
    wait: async () => {},
  })
  const owner = {}
  service.bind(owner, source)
  current = second
  sourceListener?.()
  firstHandler?.({ projectPath: '/repo/native', additions: 1, deletions: 0 })

  assert.deepEqual(accepted, [])
  assert.equal(service.release(owner), true)
})
