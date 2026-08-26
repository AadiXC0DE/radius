import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import { AppearanceProvider } from '../../src/renderer/shared/hooks/use-appearance.ts'
import {
  applyInternalPageAppearance,
  applyInternalPagePrivateState,
} from '../../src/renderer/lib/internal-pages/theme.ts'

function installGlobal(name: string, value: unknown): void {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    writable: true,
    value,
  })
}

test('private appearance remains dark while global appearance changes', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'https://radius.test/',
  })
  const previousWindow = globalThis.window
  const previousDocument = globalThis.document
  const previousAnimationFrame = globalThis.requestAnimationFrame
  const previousActEnvironment = (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: unknown }
  ).IS_REACT_ACT_ENVIRONMENT

  let settingsListener: ((preferences: Record<string, unknown>) => void) | null = null
  const globalLight = {
    appearanceSnapshot: {
      preference: 'light',
      resolvedTheme: 'light',
      revision: 1,
    },
  }
  Object.defineProperty(dom.window, 'browserShell', {
    configurable: true,
    value: {
      getSettingsPreferencesSync: () => globalLight,
      getSettingsPreferences: async () => globalLight,
      onSettingsPreferencesUpdated: (listener: (preferences: Record<string, unknown>) => void) => {
        settingsListener = listener
        return () => {
          settingsListener = null
        }
      },
      updateSettingsPreferences: async () => globalLight,
    },
  })

  installGlobal('window', dom.window)
  installGlobal('document', dom.window.document)
  installGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0)
    return 0
  })
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true

  const rootElement = dom.window.document.getElementById('root')
  assert.ok(rootElement)
  const root = createRoot(rootElement)

  try {
    await act(async () => {
      root.render(React.createElement(AppearanceProvider, { mode: 'private' }, null))
    })

    assert.equal(dom.window.document.documentElement.dataset.theme, 'dark')
    assert.equal(dom.window.document.documentElement.classList.contains('dark'), true)
    assert.ok(settingsListener)

    await act(async () => {
      settingsListener?.({
        appearanceSnapshot: {
          preference: 'system',
          resolvedTheme: 'light',
          revision: 2,
        },
      })
    })

    assert.equal(dom.window.document.documentElement.dataset.theme, 'dark')
    assert.equal(dom.window.document.documentElement.dataset.themePreference, 'system')
    assert.equal(dom.window.document.documentElement.classList.contains('dark'), true)

    await act(async () => {
      root.unmount()
    })
  } finally {
    if (previousWindow === undefined) delete (globalThis as { window?: unknown }).window
    else installGlobal('window', previousWindow)
    if (previousDocument === undefined) delete (globalThis as { document?: unknown }).document
    else installGlobal('document', previousDocument)
    if (previousAnimationFrame === undefined) {
      delete (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame
    } else {
      installGlobal('requestAnimationFrame', previousAnimationFrame)
    }
    if (previousActEnvironment === undefined) {
      delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: unknown })
        .IS_REACT_ACT_ENVIRONMENT
    } else {
      ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: unknown })
        .IS_REACT_ACT_ENVIRONMENT = previousActEnvironment
    }
    dom.window.close()
  }
})

test('private internal pages reject a light host appearance', () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'radius://chat/',
  })
  const previousWindow = globalThis.window
  const previousDocument = globalThis.document
  const previousAnimationFrame = globalThis.requestAnimationFrame
  installGlobal('window', dom.window)
  installGlobal('document', dom.window.document)
  installGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0)
    return 0
  })

  try {
    applyInternalPagePrivateState(true)
    assert.equal(applyInternalPageAppearance({
      preference: 'light',
      resolvedTheme: 'light',
      revision: 10_000,
    }), true)
    assert.equal(dom.window.document.documentElement.dataset.theme, 'dark')
    assert.equal(dom.window.document.documentElement.classList.contains('dark'), true)

    applyInternalPagePrivateState(false)
    assert.equal(dom.window.document.documentElement.dataset.theme, 'light')
    assert.equal(dom.window.document.documentElement.classList.contains('dark'), false)
  } finally {
    if (previousWindow === undefined) delete (globalThis as { window?: unknown }).window
    else installGlobal('window', previousWindow)
    if (previousDocument === undefined) delete (globalThis as { document?: unknown }).document
    else installGlobal('document', previousDocument)
    if (previousAnimationFrame === undefined) {
      delete (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame
    } else {
      installGlobal('requestAnimationFrame', previousAnimationFrame)
    }
    dom.window.close()
  }
})
