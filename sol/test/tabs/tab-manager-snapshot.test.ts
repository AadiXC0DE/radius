import assert from 'node:assert/strict'
import test from 'node:test'

import {
  TabManager,
  type WebContentsObservedState,
} from '../../src/renderer/features/tabs/lib/tab-manager.ts'

class FakeWebContents extends EventTarget {
  readonly id: number
  readonly url: string
  title = ''
  loading = false
  canGoBack = false
  canGoForward = false
  isDestroyed = false
  private readonly observedStateListeners = new Set<(state: WebContentsObservedState) => void>()

  constructor(id: number, url: string) {
    super()
    this.id = id
    this.url = url
  }

  observeState(listener: (state: WebContentsObservedState) => void): () => void {
    this.observedStateListeners.add(listener)
    return () => {
      this.observedStateListeners.delete(listener)
    }
  }

  pushObservedState(state: WebContentsObservedState): void {
    for (const listener of this.observedStateListeners) {
      listener(state)
    }
  }

  destroy(): void {
    this.isDestroyed = true
  }
}

function installWebContentsCreate() {
  let id = 0
  const created: FakeWebContents[] = []
  const previousWindow = (globalThis as { window?: unknown }).window
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      browserShell: {
        getContentViewKeybindingsPreloadPath: () => undefined,
      },
      webContents: {
        create: ({ url }: { url?: string }) => {
          id += 1
          const wc = new FakeWebContents(id, url ?? 'about:blank')
          created.push(wc)
          return wc
        },
      },
    },
  })
  return {
    created,
    restoreWindow: () => {
      if (previousWindow === undefined) {
        delete (globalThis as { window?: unknown }).window
      } else {
        Object.defineProperty(globalThis, 'window', {
          configurable: true,
          value: previousWindow,
        })
      }
    },
  }
}

test('TabManager snapshot reference is stable until the manager changes', () => {
  const { restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'browser-shell://newtab' })
    const first = manager.getSnapshot()
    assert.equal(manager.getSnapshot(), first)

    manager.open()
    const second = manager.getSnapshot()
    assert.notEqual(second, first)
    assert.equal(manager.getSnapshot(), second)
  } finally {
    restoreWindow()
  }
})

test('TabManager skips identical observed-state updates', () => {
  const { restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'browser-shell://newtab' })
    const tab = manager.open()
    let emitCount = 0
    const unsubscribe = manager.subscribe(() => {
      emitCount += 1
    })

    manager.updateObservedState(tab, { pinned: true })
    manager.updateObservedState(tab, { pinned: true })

    unsubscribe()
    assert.equal(emitCount, 1)
  } finally {
    restoreWindow()
  }
})

test('TabManager coalesces observed-state callback emits', async () => {
  const { created, restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'browser-shell://newtab' })
    const tab = manager.open()
    const fakeTab = created[0]
    let emitCount = 0
    const unsubscribe = manager.subscribe(() => {
      emitCount += 1
    })

    fakeTab.pushObservedState({ pinned: true })
    fakeTab.pushObservedState({ pinned: false })
    assert.equal(emitCount, 0)

    await new Promise<void>((resolve) => queueMicrotask(resolve))

    unsubscribe()
    assert.equal(emitCount, 1)
    assert.equal(manager.observedState(tab)?.pinned, false)
  } finally {
    restoreWindow()
  }
})
