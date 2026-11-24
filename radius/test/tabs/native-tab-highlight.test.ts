import assert from 'node:assert/strict'
import test from 'node:test'

import { syncNativeHighlightedTab } from '../../src/renderer/features/tabs/lib/native-tab-highlight.ts'
import type {
  WebContentsHandle,
  WebContentsObservedState,
} from '../../src/renderer/features/tabs/runtime/tab-manager.ts'

class FakeWebContents extends EventTarget implements WebContentsHandle {
  readonly id: number
  url = 'radius://newtab/'
  title = 'New Tab'
  loading = false
  canGoBack = false
  canGoForward = false
  isDestroyed = false
  highlighted?: boolean
  readonly highlightWrites: boolean[] = []

  constructor(id: number, highlighted?: boolean) {
    super()
    this.id = id
    this.highlighted = highlighted
  }

  setHighlighted(highlighted: boolean): boolean {
    this.highlightWrites.push(highlighted)
    this.highlighted = highlighted
    return true
  }

  observeState(): () => void {
    return () => {}
  }

  loadURL(): void {}
  destroy(): void {}
  focus(): void {}
  reload(): void {}
  resetZoom(): void {}
  stop(): void {}
  goBack(): void {}
  goForward(): void {}
}

test('native highlight sync skips inactive tabs with unknown highlight state', () => {
  const inactiveTabs = Array.from({ length: 100 }, (_, index) => new FakeWebContents(index + 1))
  const activeTab = new FakeWebContents(101)
  const handles = [...inactiveTabs, activeTab]

  syncNativeHighlightedTab(handles, activeTab.id, () => undefined)

  assert.deepEqual(activeTab.highlightWrites, [true])
  assert.equal(
    inactiveTabs.reduce((count, tab) => count + tab.highlightWrites.length, 0),
    0,
  )
})

test('native highlight sync clears inactive tabs when observed highlighted state is true', () => {
  const previousActiveTab = new FakeWebContents(1)
  const activeTab = new FakeWebContents(2)
  const observed = new Map<WebContentsHandle, WebContentsObservedState>([
    [previousActiveTab, { highlighted: true }],
    [activeTab, { highlighted: false }],
  ])

  syncNativeHighlightedTab([previousActiveTab, activeTab], activeTab.id, (handle) => observed.get(handle))

  assert.deepEqual(previousActiveTab.highlightWrites, [false])
  assert.deepEqual(activeTab.highlightWrites, [true])
})

test('native highlight sync leaves already-matching observed state alone', () => {
  const inactiveTab = new FakeWebContents(1)
  const activeTab = new FakeWebContents(2)
  const observed = new Map<WebContentsHandle, WebContentsObservedState>([
    [inactiveTab, { highlighted: false }],
    [activeTab, { highlighted: true }],
  ])

  syncNativeHighlightedTab([inactiveTab, activeTab], activeTab.id, (handle) => observed.get(handle))

  assert.deepEqual(inactiveTab.highlightWrites, [])
  assert.deepEqual(activeTab.highlightWrites, [])
})

test('native highlight sync reactivates an explicitly inactive tab during rapid alternation', () => {
  const leftTab = new FakeWebContents(1, true)
  const rightTab = new FakeWebContents(2, false)

  syncNativeHighlightedTab([leftTab, rightTab], rightTab.id, () => undefined)

  syncNativeHighlightedTab([leftTab, rightTab], leftTab.id, () => undefined)

  syncNativeHighlightedTab([leftTab, rightTab], rightTab.id, () => undefined)

  assert.deepEqual(leftTab.highlightWrites, [false, true, false])
  assert.deepEqual(rightTab.highlightWrites, [true, false, true])
})
