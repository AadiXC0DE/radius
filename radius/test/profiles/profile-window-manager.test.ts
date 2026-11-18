import test from 'node:test'
import assert from 'node:assert/strict'

import { createProfileWindowManager } from '../../src/main/features/profiles/window-manager/profile-window-manager.ts'
import { configureProfileSpacePresentation, createProfileSpaceSurface, attachProfileSpacePresentation,
  presentProfileSpace, forgetProfileSpacePresentation,
} from '../../src/main/features/profiles/window-manager/profile-space-presentation.ts'

type FakeWindow = {
  id: number
  focused: boolean
  minimized: boolean
  destroyed: boolean
  showCalls: number
  focusCalls: number
  restoreCalls: number
  isDestroyed: () => boolean
  isFocused: () => boolean
  isMinimized: () => boolean
  show: () => void
  focus: () => void
  restore: () => void
}

function createFakeWindow(id: number, options: Partial<Pick<FakeWindow, 'focused' | 'minimized' | 'destroyed'>> = {}): FakeWindow {
  return {
    id,
    focused: options.focused ?? false,
    minimized: options.minimized ?? false,
    destroyed: options.destroyed ?? false,
    showCalls: 0,
    focusCalls: 0,
    restoreCalls: 0,
    isDestroyed() {
      return this.destroyed
    },
    isFocused() {
      return this.focused
    },
    isMinimized() {
      return this.minimized
    },
    show() {
      this.showCalls += 1
      this.focused = true
    },
    focus() {
      this.focusCalls += 1
      this.focused = true
    },
    restore() {
      this.restoreCalls += 1
      this.minimized = false
    },
  }
}

function createTestProfileWindowManager() {
  const windowsById = new Map<number, FakeWindow>()
  const manager = createProfileWindowManager({
    fromId: (id: number) => (windowsById.get(id) ?? null) as never,
  })

  return { manager, windowsById }
}

test('neutral host focus and window reuse resolve the selected registered profile, not Default', {
  skip: process.platform !== 'darwin',
}, () => {
  const { manager, windowsById } = createTestProfileWindowManager()
  const host = Object.assign(createFakeWindow(100, { focused: true, minimized: true }), {
    presentBrowserViewportSource: () => true,
  })
  const bootstrap = Object.assign(createFakeWindow(101), { setBrowserWindowPresentationHost: () => true })
  const imported = Object.assign(createFakeWindow(102), { setBrowserWindowPresentationHost: () => true })
  configureProfileSpacePresentation({ present: () => true, focus: () => {} }, {
    cancelSwitches: () => {}, ready: async () => {}, hide: () => {}, show: () => {},
    selected: () => {}, rehost: () => {}, reportError: error => { throw error },
  })
  for (const window of [host, bootstrap, imported]) windowsById.set(window.id, window)
  manager.registerWindow('default', bootstrap as never)
  manager.registerWindow('imported', imported as never)
  try {
    createProfileSpaceSurface(host as never, bootstrap as never)
    attachProfileSpacePresentation(bootstrap as never, imported as never)
    presentProfileSpace(bootstrap as never, imported as never)
    assert.equal(manager.getWindowProfileId(host.id), null)
    assert.equal(manager.getFocusedWindowProfileId(), 'imported')
    const result = manager.focusOrCreateProfileWindow('imported', () => { throw new Error('Must reuse active runtime') })
    assert.equal(result.window, imported)
    assert.equal(result.created, false)
    assert.equal(host.restoreCalls, 1)
    assert.equal(host.focusCalls, 1)
    assert.equal(imported.showCalls, 0)
    manager.unregisterWindow(bootstrap.id)
    assert.equal(manager.getFocusedWindowProfileId(), 'imported')
  } finally { forgetProfileSpacePresentation(host.id) }
})

test('focusOrCreateProfileWindow focuses an existing window for the profile', () => {
  const { manager, windowsById } = createTestProfileWindowManager()
  const existingWindow = createFakeWindow(1, { minimized: true }) as never
  windowsById.set(1, existingWindow as unknown as FakeWindow)

  manager.registerWindow('default', existingWindow)

  let createCalls = 0
  const result = manager.focusOrCreateProfileWindow('default', () => {
    createCalls += 1
    return createFakeWindow(2) as never
  })

  assert.equal(result.created, false)
  assert.equal(result.window, existingWindow)
  assert.equal(createCalls, 0)
  assert.equal((existingWindow as unknown as FakeWindow).restoreCalls, 1)
  assert.equal((existingWindow as unknown as FakeWindow).showCalls, 1)
  assert.equal((existingWindow as unknown as FakeWindow).focusCalls, 1)
})

test('focusOrCreateProfileWindow creates a new window when needed', () => {
  const { manager } = createTestProfileWindowManager()
  const createdWindow = createFakeWindow(2) as never

  const result = manager.focusOrCreateProfileWindow('work', () => createdWindow)

  assert.equal(result.created, true)
  assert.equal(result.window, createdWindow)
})

test('unregisterWindow clears the window mapping', () => {
  const { manager, windowsById } = createTestProfileWindowManager()
  const window = createFakeWindow(3, { focused: true }) as never
  windowsById.set(3, window as unknown as FakeWindow)

  manager.registerWindow('personal', window)
  assert.equal(manager.getFocusedWindowProfileId(), 'personal')

  manager.unregisterWindow(3)

  assert.equal(manager.getFocusedWindowProfileId(), null)
  assert.equal(manager.getWindowProfileId(3), null)
  assert.equal(manager.getWindowForProfile('personal'), null)
})
