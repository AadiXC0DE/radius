import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererProjectGitDiffToolbarRegistry,
  RendererProjectGitDiffToolbarService,
  type RendererProjectGitDiffToolbarHost,
} from '../../src/renderer/features/project-git/diff/services/renderer-project-git-diff-toolbar-service.ts'
import type { BrowserShellTabExtras } from '../../src/renderer/features/tabs/state/tab-extras-store.ts'

function createHost() {
  const extrasByTabId = new Map<number, BrowserShellTabExtras>()
  const listeners = new Set<() => void>()
  const splitCalls: unknown[][] = []
  let splitResult: Promise<number | null> = Promise.resolve(99)
  const host: RendererProjectGitDiffToolbarHost = {
    getTabExtras: (tabId) => extrasByTabId.get(tabId),
    reportError: () => {},
    splitTabWithUrl: (...args) => {
      splitCalls.push(args)
      return splitResult
    },
    subscribeTabExtras: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    waitForRevisionRetry: async () => {},
  }
  return {
    extrasByTabId,
    host,
    notifyExtras: () => {
      for (const listener of listeners) listener()
    },
    setSplitResult: (result: Promise<number | null>) => { splitResult = result },
    splitCalls,
  }
}

test('projects eligibility from active URL and authoritative tab extras', () => {
  const fixture = createHost()
  const service = new RendererProjectGitDiffToolbarService(fixture.host)
  fixture.extrasByTabId.set(11, { projectPath: '/tmp/radius', projectLabel: 'Radius' })

  service.updateTarget({ tabId: 11, url: 'https://example.com/' })
  assert.equal(service.getSnapshot().visible, false)

  service.updateTarget({ tabId: 11, url: 'radius://chat/?id=one' })
  assert.deepEqual(service.getSnapshot(), {
    enabled: true,
    opening: false,
    revision: 2,
    tabId: 11,
    visible: true,
  })

  fixture.extrasByTabId.delete(11)
  fixture.notifyExtras()
  assert.equal(service.getSnapshot().visible, false)
  assert.equal(service.getSnapshot().tabId, null)
  service.dispose()
})

test('opens one canonical right-hand diff split for the current project', async () => {
  const fixture = createHost()
  const service = new RendererProjectGitDiffToolbarService(fixture.host)
  fixture.extrasByTabId.set(21, { projectPath: '/tmp/radius repo', projectLabel: 'Radius' })
  service.updateTarget({ tabId: 21, url: 'radius://chat/' })

  assert.equal(await service.open(21), true)
  assert.equal(fixture.splitCalls.length, 1)
  const [url, direction, options] = fixture.splitCalls[0] as [
    string,
    string,
    { anchorTabId: number },
  ]
  const parsed = new URL(url)
  assert.equal(parsed.protocol, 'radius:')
  assert.equal(parsed.hostname, 'diffs')
  assert.equal(parsed.searchParams.get('projectPath'), '/tmp/radius repo')
  assert.equal(parsed.searchParams.get('projectLabel'), 'Radius')
  assert.equal(direction, 'right')
  assert.deepEqual(options, { anchorTabId: 21 })
  assert.equal(service.getSnapshot().opening, false)
  service.dispose()
})

test('single-flights opening and fences a late completion from a replacement target', async () => {
  const fixture = createHost()
  let resolveSplit: ((value: number | null) => void) | null = null
  fixture.setSplitResult(new Promise((resolve) => { resolveSplit = resolve }))
  fixture.extrasByTabId.set(31, { projectPath: '/tmp/old' })
  fixture.extrasByTabId.set(32, { projectPath: '/tmp/new' })
  const service = new RendererProjectGitDiffToolbarService(fixture.host)
  service.updateTarget({ tabId: 31, url: 'radius://chat/?id=old' })

  const opening = service.open(31)
  assert.equal(service.getSnapshot().opening, true)
  assert.equal(service.getSnapshot().enabled, false)
  assert.equal(await service.open(31), false)

  service.updateTarget({ tabId: 32, url: 'radius://chat/?id=new' })
  assert.equal(service.getSnapshot().tabId, 32)
  assert.equal(service.getSnapshot().opening, false)
  resolveSplit?.(77)
  assert.equal(await opening, true)
  assert.equal(service.getSnapshot().tabId, 32)
  assert.equal(service.getSnapshot().opening, false)
  assert.equal(fixture.splitCalls.length, 1)
  service.dispose()
})

test('rejects stale targets and failed split creation', async () => {
  const fixture = createHost()
  fixture.extrasByTabId.set(41, { projectPath: '/tmp/project' })
  fixture.setSplitResult(Promise.resolve(null))
  const service = new RendererProjectGitDiffToolbarService(fixture.host)
  service.updateTarget({ tabId: 41, url: 'radius://chat/' })

  assert.equal(await service.open(42), false)
  assert.equal(await service.open(41), false)
  service.releaseTarget()
  assert.equal(await service.open(41), false)
  service.dispose()
})

test('retries a bounded native revision conflict without retargeting the source tab', async () => {
  const fixture = createHost()
  fixture.extrasByTabId.set(45, { projectPath: '/tmp/project' })
  let attempts = 0
  fixture.host.splitTabWithUrl = async (...args) => {
    fixture.splitCalls.push(args)
    attempts += 1
    if (attempts === 1) {
      throw Object.assign(new Error('Tab strip transaction expected revision is stale'), {
        code: 'REVISION_CONFLICT',
      })
    }
    return 91
  }
  const service = new RendererProjectGitDiffToolbarService(fixture.host)
  service.updateTarget({ tabId: 45, url: 'radius://chat/' })

  assert.equal(await service.open(45), true)
  assert.equal(attempts, 2)
  assert.deepEqual(
    fixture.splitCalls.map((call) => (call[2] as { anchorTabId: number }).anchorTabId),
    [45, 45],
  )
  service.dispose()
})

test('registry preserves inactive split eligibility and opens from the exact tab', async () => {
  const fixture = createHost()
  fixture.extrasByTabId.set(51, { projectPath: '/tmp/source', projectLabel: 'Source' })
  fixture.extrasByTabId.set(52, { projectPath: '/tmp/focused', projectLabel: 'Focused' })
  const registry = new RendererProjectGitDiffToolbarRegistry(
    () => new RendererProjectGitDiffToolbarService(fixture.host),
  )

  registry.updateTargets([
    { tabId: 51, url: 'radius://chat/?id=source' },
    { tabId: 52, url: 'radius://chat/?id=focused' },
  ], 52)

  assert.equal(registry.getSnapshot().tabId, 52)
  assert.equal(registry.getSnapshotForTab(51).enabled, true)
  assert.equal(await registry.open(51), true)
  assert.equal(fixture.splitCalls.length, 1)
  const [url, direction, options] = fixture.splitCalls[0] as [
    string,
    string,
    { anchorTabId: number },
  ]
  assert.equal(new URL(url).searchParams.get('projectPath'), '/tmp/source')
  assert.equal(direction, 'right')
  assert.deepEqual(options, { anchorTabId: 51 })

  registry.releaseTarget()
  assert.equal(registry.getSnapshotForTab(51).visible, false)
})
