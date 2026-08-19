import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import { useUnmountCallback } from '../../src/renderer/shared/hooks/use-unmount-callback'

test('useUnmountCallback ignores callback changes and runs the latest callback on unmount', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>')
  const previousWindow = globalThis.window
  const previousDocument = globalThis.document
  const previousActEnvironment = (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: unknown }
  ).IS_REACT_ACT_ENVIRONMENT
  ;(globalThis as { window?: unknown }).window = dom.window
  ;(globalThis as { document?: unknown }).document = dom.window.document
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true

  const calls: string[] = []
  function Probe({ value }: { value: string }) {
    useUnmountCallback(() => calls.push(value))
    return null
  }

  const rootElement = dom.window.document.getElementById('root')
  assert.ok(rootElement)
  const root = createRoot(rootElement)

  try {
    await act(async () => {
      root.render(React.createElement(Probe, { value: 'first' }))
    })
    await act(async () => {
      root.render(React.createElement(Probe, { value: 'latest' }))
    })

    assert.deepEqual(calls, [])

    await act(async () => {
      root.unmount()
    })
    assert.deepEqual(calls, ['latest'])
  } finally {
    if (previousWindow === undefined) {
      delete (globalThis as { window?: unknown }).window
    } else {
      ;(globalThis as { window?: unknown }).window = previousWindow
    }
    if (previousDocument === undefined) {
      delete (globalThis as { document?: unknown }).document
    } else {
      ;(globalThis as { document?: unknown }).document = previousDocument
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
