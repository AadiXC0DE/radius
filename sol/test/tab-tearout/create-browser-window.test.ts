import test from 'node:test'
import assert from 'node:assert/strict'
import type { BrowserWindow } from 'electron'

import {
  buildBrowserWindowOptions,
  keepTrafficLightsVisibleInFullscreen,
  setContentViewHtmlFullscreen,
  setTrafficLightVisibility,
} from '../../src/main/windows/browser-window-options.ts'

test('buildWindowOptions supports hidden prewarmed tear-out windows', () => {
  const options = buildBrowserWindowOptions({
    x: 120,
    y: 240,
    width: 1400,
    height: 900,
  }, '/tmp/preload.js', false)

  assert.equal(options.show, false)
  assert.equal(options.paintWhenInitiallyHidden, true)
  assert.equal(options.x, 120)
  assert.equal(options.y, 240)
  assert.equal(options.width, 1400)
  assert.equal(options.height, 900)
})

test('buildWindowOptions still defaults to visible windows', () => {
  const options = buildBrowserWindowOptions(undefined, '/tmp/preload.js', true)

  assert.equal(options.show, true)
  assert.equal(options.paintWhenInitiallyHidden, true)
  assert.equal(options.width, 1280)
  assert.equal(options.height, 840)
  assert.equal(options.webPreferences?.preload, '/tmp/preload.js')
})

test('traffic lights stay visible while fullscreen and restore requested state afterward', () => {
  const listeners = new Map<string, Array<() => void>>()
  const visibilityCalls: boolean[] = []
  let fullscreen = false

  const window = {
    isDestroyed: () => false,
    isFullScreen: () => fullscreen,
    setWindowButtonVisibility: (visible: boolean) => {
      visibilityCalls.push(visible)
    },
    on: (eventName: string, listener: () => void) => {
      const eventListeners = listeners.get(eventName) ?? []
      eventListeners.push(listener)
      listeners.set(eventName, eventListeners)
      return window
    },
  } as unknown as BrowserWindow

  keepTrafficLightsVisibleInFullscreen(window)
  setTrafficLightVisibility(window, false)
  fullscreen = true
  for (const listener of listeners.get('enter-full-screen') ?? []) listener()
  fullscreen = false
  for (const listener of listeners.get('leave-full-screen') ?? []) listener()

  assert.deepEqual(visibilityCalls, [false, true, false])
})

test('contentview HTML fullscreen toggles native fullscreen when Sol was windowed', () => {
  const fullscreenCalls: boolean[] = []
  let fullscreen = false

  const window = {
    isDestroyed: () => false,
    isFullScreen: () => fullscreen,
    setFullScreen: (value: boolean) => {
      fullscreen = value
      fullscreenCalls.push(value)
    },
  } as unknown as BrowserWindow

  assert.equal(setContentViewHtmlFullscreen(window, {
    webContentsId: 42,
    fullscreen: true,
  }), true)
  assert.equal(setContentViewHtmlFullscreen(window, {
    webContentsId: 42,
    fullscreen: false,
  }), true)

  assert.deepEqual(fullscreenCalls, [true, false])
})

test('contentview HTML fullscreen preserves user-entered native fullscreen', () => {
  const fullscreenCalls: boolean[] = []
  let fullscreen = true

  const window = {
    isDestroyed: () => false,
    isFullScreen: () => fullscreen,
    setFullScreen: (value: boolean) => {
      fullscreen = value
      fullscreenCalls.push(value)
    },
  } as unknown as BrowserWindow

  assert.equal(setContentViewHtmlFullscreen(window, {
    webContentsId: 43,
    fullscreen: true,
  }), true)
  assert.equal(setContentViewHtmlFullscreen(window, {
    webContentsId: 43,
    fullscreen: false,
  }), true)

  assert.deepEqual(fullscreenCalls, [])
})

test('contentview HTML fullscreen ignores stale leave events from superseded guests', () => {
  const fullscreenCalls: boolean[] = []
  let fullscreen = false

  const window = {
    isDestroyed: () => false,
    isFullScreen: () => fullscreen,
    setFullScreen: (value: boolean) => {
      fullscreen = value
      fullscreenCalls.push(value)
    },
  } as unknown as BrowserWindow

  assert.equal(setContentViewHtmlFullscreen(window, {
    webContentsId: 44,
    fullscreen: true,
  }), true)
  assert.equal(setContentViewHtmlFullscreen(window, {
    webContentsId: 45,
    fullscreen: true,
  }), true)
  assert.equal(setContentViewHtmlFullscreen(window, {
    webContentsId: 44,
    fullscreen: false,
  }), true)
  assert.equal(setContentViewHtmlFullscreen(window, {
    webContentsId: 45,
    fullscreen: false,
  }), true)

  assert.deepEqual(fullscreenCalls, [true, false])
})
