import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { adoptPendingTearOutTab } from '../../src/renderer/features/tabs/lib/tab-tearout-handoff.ts'
import { TabManager } from '../../src/renderer/features/tabs/runtime/tab-manager.ts'

type ManagedWebContents = ReturnType<TabManager['open']>

class FakeWebContents extends EventTarget {
  readonly id: number
  readonly url: string
  readonly title = ''
  readonly loading = false
  readonly canGoBack = false
  readonly canGoForward = false
  isDestroyed = false

  constructor(id: number, url: string) {
    super()
    this.id = id
    this.url = url
  }

  observeState(): () => void {
    return () => {}
  }

  destroy(): void {
    this.isDestroyed = true
    this.dispatchEvent(new Event('destroyed'))
  }
}

function installFakeWebContentsNamespace() {
  let nextId = 1
  const byId = new Map<number, FakeWebContents>()
  const previousWindow = (globalThis as { window?: unknown }).window
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      browserShell: {
        getContentViewKeybindingsPreloadPath: () => undefined,
      },
      webContents: {
        create({ url }: { url?: string }) {
          const wc = new FakeWebContents(nextId++, url || 'about:blank')
          byId.set(wc.id, wc)
          return wc
        },
        fromId(id: number) {
          return byId.get(id) ?? null
        },
      },
    },
  })

  return () => {
    if (previousWindow === undefined) {
      delete (globalThis as { window?: unknown }).window
    } else {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: previousWindow,
      })
    }
  }
}

function pendingFor(wc: FakeWebContents, insertionIndex?: number) {
  return {
    insertionIndex,
    previewSessionId: 'preview-1',
    tab: {
      active: true,
      favicons: [],
      tabId: wc.id,
      title: 'Torn out tab',
      url: wc.url,
      webContentsId: wc.id,
    },
    transferToken: `tab:${wc.id}`,
  }
}

function asFakeWebContents(wc: ManagedWebContents): FakeWebContents {
  return wc as unknown as FakeWebContents
}

function asManagedWebContents(wc: FakeWebContents): ManagedWebContents {
  return wc as unknown as ManagedWebContents
}

test('single-tab tear-out adopts the same live WebContents handle without destroying it', () => {
  const restoreWindow = installFakeWebContentsNamespace()
  try {
    const source = new TabManager({ defaultUrl: 'about:blank' })
    const target = new TabManager({ defaultUrl: 'about:blank' })
    const sourceTab = asFakeWebContents(source.open('https://source.example/'))

    const detached = source.removeWithoutDestroy(asManagedWebContents(sourceTab))
    assert.equal(detached, sourceTab)
    assert.equal(source.size(), 0)
    assert.equal(sourceTab.isDestroyed, false)

    const adoption = adoptPendingTearOutTab({
      activeTabId: null,
      lookupWebContentsById: (id) => window.webContents?.fromId?.(id) ?? null,
      manager: target,
      pending: pendingFor(sourceTab),
    })

    assert.equal(adoption?.adoptedWebContents, sourceTab)
    assert.deepEqual(target.list(), [sourceTab])
    assert.deepEqual(adoption?.orderedTabIds, [sourceTab.id])
    assert.equal(adoption?.nextActiveTabId, sourceTab.id)
    assert.equal(sourceTab.isDestroyed, false)
  } finally {
    restoreWindow()
  }
})

test('new-window tear-out replaces any pre-existing target tabs with the pulled tab only', () => {
  const restoreWindow = installFakeWebContentsNamespace()
  try {
    const source = new TabManager({ defaultUrl: 'about:blank' })
    const target = new TabManager({ defaultUrl: 'about:blank' })
    const staleA = asFakeWebContents(target.open('https://stale-a.example/'))
    const staleB = asFakeWebContents(target.open('https://stale-b.example/'))
    const sourceTab = asFakeWebContents(source.open('https://source.example/'))

    source.removeWithoutDestroy(asManagedWebContents(sourceTab))
    const adoption = adoptPendingTearOutTab({
      activeTabId: staleA.id,
      lookupWebContentsById: (id) => window.webContents?.fromId?.(id) ?? null,
      manager: target,
      pending: pendingFor(sourceTab),
    })

    assert.deepEqual(target.list(), [sourceTab])
    assert.deepEqual(adoption?.orderedTabIds, [sourceTab.id])
    assert.equal(adoption?.nextActiveTabId, sourceTab.id)
    assert.equal(staleA.isDestroyed, true)
    assert.equal(staleB.isDestroyed, true)
    assert.equal(sourceTab.isDestroyed, false)
  } finally {
    restoreWindow()
  }
})

test('cross-window tear-out inserts the adopted handle at the target index without stealing focus', () => {
  const restoreWindow = installFakeWebContentsNamespace()
  try {
    const source = new TabManager({ defaultUrl: 'about:blank' })
    const target = new TabManager({ defaultUrl: 'about:blank' })
    const first = asFakeWebContents(target.open('https://target-a.example/'))
    const second = asFakeWebContents(target.open('https://target-b.example/'))
    const sourceTab = asFakeWebContents(source.open('https://source.example/'))

    source.removeWithoutDestroy(asManagedWebContents(sourceTab))
    const adoption = adoptPendingTearOutTab({
      activeTabId: first.id,
      lookupWebContentsById: (id) => window.webContents?.fromId?.(id) ?? null,
      manager: target,
      pending: pendingFor(sourceTab, 1),
    })

    assert.deepEqual(target.list(), [first, sourceTab, second])
    assert.deepEqual(adoption?.orderedTabIds, [first.id, sourceTab.id, second.id])
    assert.equal(adoption?.nextActiveTabId, first.id)
    assert.equal(sourceTab.isDestroyed, false)
  } finally {
    restoreWindow()
  }
})

test('contentview runtime uses the handoff path instead of the old disabled cancel fallback', () => {
  const repoRoot = resolve(import.meta.dirname, '../..')
  const runtimeSource = readFileSync(
    resolve(repoRoot, 'src/renderer/features/tabs/hooks/use-contentview-runtime.ts'),
    'utf8',
  )
  const commitStart = runtimeSource.indexOf('const commitTabTearOut = React.useCallback')
  const commitEnd = runtimeSource.indexOf('const beginTabGroupTearOutPreview', commitStart)
  const commitSource = runtimeSource.slice(commitStart, commitEnd)

  assert.match(commitSource, /manager\.removeWithoutDestroy\(wc\)/)
  assert.match(commitSource, /window\.browserShell\.commitTabTearOut\(\{/)
  assert.match(commitSource, /tab: tabSnapshot/)
  assert.doesNotMatch(commitSource, /cancelTabTearOutPreview/)
  assert.doesNotMatch(commitSource, /tab tear-out commit is disabled/)
})

test('group tear-out new-window adoption clears target tabs before opening pulled group', () => {
  const repoRoot = resolve(import.meta.dirname, '../..')
  const runtimeSource = readFileSync(
    resolve(repoRoot, 'src/renderer/features/tabs/hooks/use-contentview-runtime.ts'),
    'utf8',
  )
  const groupStart = runtimeSource.indexOf('if (pending.group) {')
  const groupEnd = runtimeSource.indexOf('const adoption = adoptPendingTearOutTab', groupStart)
  const groupSource = runtimeSource.slice(groupStart, groupEnd)

  assert.match(groupSource, /pending\.insertionIndex === undefined/)
  assert.match(groupSource, /for \(const handle of \[\.\.\.manager\.list\(\)\]\)/)
  assert.match(groupSource, /manager\.close\(handle\)/)
})
