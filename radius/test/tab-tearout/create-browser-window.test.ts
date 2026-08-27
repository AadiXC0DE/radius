import test from 'node:test'
import assert from 'node:assert/strict'
import type { BrowserWindow } from 'electron'

import {
  buildRadiusCoreProjectGitDiffPageUrl,
  buildRadiusCoreTerminalPopoutPageUrl,
} from '../../src/shared/internal-pages/urls.ts'
import { buildRadiusCoreChatPageUrl } from '../../src/shared/chat/chat-url.ts'
import { readRadiusCoreSurfaceInstanceFromMetadata } from '../../src/shared/radius-core-surfaces'
import type { BrowserShellTabSessionSnapshot } from '../../src/shared/tabs/tab-session.ts'
import {
  buildBrowserWindowOptions,
  keepTrafficLightsVisibleInFullscreen,
  setTrafficLightVisibility,
} from '../../src/main/windows/browser-window-options.ts'

test('buildWindowOptions supports hidden prewarmed tear-out windows', () => {
  const options = buildBrowserWindowOptions({
    x: 120,
    y: 240,
    width: 1400,
    height: 900,
  }, '/tmp/preload.js', '/tmp/content-preload.js', false)

  assert.equal(options.show, false)
  assert.equal(options.paintWhenInitiallyHidden, true)
  assert.equal(options.x, 120)
  assert.equal(options.y, 240)
  assert.equal(options.width, 1400)
  assert.equal(options.height, 900)
})

test('buildWindowOptions still defaults to visible windows', () => {
  const options = buildBrowserWindowOptions(
    undefined,
    '/tmp/preload.js',
    '/tmp/content-preload.js',
    true,
  )

  assert.equal(options.show, true)
  assert.equal(options.paintWhenInitiallyHidden, true)
  assert.equal(options.width, 1280)
  assert.equal(options.height, 840)
  assert.equal(options.webPreferences?.preload, '/tmp/preload.js')
})

test('buildWindowOptions resolves Radius Core aliases before native session restore', () => {
  const snapshot: BrowserShellTabSessionSnapshot = {
    version: 3,
    tabs: [
      {
        id: 'tab:chat-one',
        url: 'radius://chat/?id=chat%3Aone',
        navigationHistory: {
          activeIndex: 1,
          entries: [
            { url: 'https://example.com', title: 'Example' },
            { url: 'radius://diffs/?projectPath=%2Frepo%2Fapp&projectLabel=App' },
          ],
        },
      },
      {
        id: 'tab:terminal-one',
        url: 'radius://terminal/?scopeId=scope-1&conversationId=chat%3Aone&terminalInstanceId=terminal-1',
      },
    ],
    groups: [],
    activeTabId: 'tab:chat-one',
  }

  const options = buildBrowserWindowOptions(
    undefined,
    '/tmp/preload.js',
    '/tmp/content-preload.js',
    true,
    'top-of-window',
    [],
    snapshot,
  ) as ReturnType<typeof buildBrowserWindowOptions> & {
    browserTabSessionWindow?: BrowserShellTabSessionSnapshot
    browserTabSessionOptions?: {
      allowChromeHistory?: boolean
      allowChromeWebUI?: boolean
      partition?: string
      preloadPath?: string
    }
  }

  assert.equal(options.browserTabSessionWindow?.tabs[0]?.url, buildRadiusCoreChatPageUrl('chat:one'))
  assert.equal(
    readRadiusCoreSurfaceInstanceFromMetadata(options.browserTabSessionWindow?.tabs[0]?.metadata)?.surfaceName,
    'chat',
  )
  assert.equal(
    options.browserTabSessionWindow?.tabs[0]?.navigationHistory?.entries[1]?.url,
    buildRadiusCoreProjectGitDiffPageUrl({
      projectPath: '/repo/app',
      projectLabel: 'App',
    }),
  )
  assert.equal(
    options.browserTabSessionWindow?.tabs[1]?.url,
    buildRadiusCoreTerminalPopoutPageUrl({
      scopeId: 'scope-1',
      conversationId: 'chat:one',
      terminalInstanceId: 'terminal-1',
    }),
  )
  assert.equal(
    readRadiusCoreSurfaceInstanceFromMetadata(options.browserTabSessionWindow?.tabs[1]?.metadata)?.surfaceName,
    'terminal',
  )
  assert.equal(options.browserTabSessionOptions?.allowChromeHistory, true)
  assert.equal(options.browserTabSessionOptions?.allowChromeWebUI, true)
  assert.equal(options.webPreferences?.preload, '/tmp/preload.js')
  assert.equal(options.browserTabSessionOptions?.preloadPath, '/tmp/content-preload.js')
})

test('buildWindowOptions separates host shell partition from browser content partition', () => {
  const snapshot: BrowserShellTabSessionSnapshot = {
    version: 3,
    tabs: [{ id: 'tab:one', url: 'https://example.com' }],
    groups: [],
    activeTabId: 'tab:one',
  }

  const options = buildBrowserWindowOptions(
    undefined,
    '/tmp/preload.js',
    '/tmp/content-preload.js',
    true,
    'top-of-window',
    [],
    snapshot,
    'persist:profile-default',
    'browser',
    'persist:browser-shell-host-default',
  ) as ReturnType<typeof buildBrowserWindowOptions> & {
    browserTabSessionOptions?: {
      partition?: string
      preloadPath?: string
    }
  }

  assert.equal(options.webPreferences?.partition, 'persist:browser-shell-host-default')
  assert.equal(options.browserTabSessionOptions?.partition, 'persist:profile-default')
  assert.equal(options.browserTabSessionOptions?.preloadPath, '/tmp/content-preload.js')
})

test('traffic lights stay visible while fullscreen and restore requested state afterward', () => {
  const listeners = new Map<string, Array<() => void>>()
  const fullscreenChanges: boolean[] = []
  const visibilityCalls: boolean[] = []
  let fullscreen = false

  const window = {
    isDestroyed: () => false,
    isFullScreen: () => fullscreen,
    getBounds: () => ({ x: 0, y: 0, width: 1280, height: 840 }),
    getContentBounds: () => ({ x: 0, y: 0, width: 1280, height: 840 }),
    getSize: () => [1280, 840],
    getContentSize: () => [1280, 840],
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

  keepTrafficLightsVisibleInFullscreen(window, (nextFullscreen) => {
    fullscreenChanges.push(nextFullscreen)
  })
  setTrafficLightVisibility(window, false)
  fullscreen = true
  for (const listener of listeners.get('enter-full-screen') ?? []) listener()
  fullscreen = false
  for (const listener of listeners.get('leave-full-screen') ?? []) listener()

  assert.deepEqual(visibilityCalls, [false, true, false])
  assert.deepEqual(fullscreenChanges, [true, false])
})
