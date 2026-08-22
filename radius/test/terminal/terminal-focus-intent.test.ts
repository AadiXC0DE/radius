import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import {
  type TerminalFocusIntent,
  useConsumeTerminalFocusIntent,
  useTerminalFocusIntent,
} from '../../src/renderer/features/terminal/use-terminal-focus-intent'

test('terminal focus intent waits for readiness, cancels, and consumes each request once', async () => {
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

  const focusCalls: number[] = []
  const focus = () => {
    focusCalls.push(focusCalls.length + 1)
    return true
  }
  let controls: TerminalFocusIntent | null = null

  function Probe({ ready }: { ready: boolean }) {
    const intent = useTerminalFocusIntent()
    controls = intent
    useConsumeTerminalFocusIntent({
      focus,
      focusRequestId: intent.terminalFocusRequestId,
      ready,
    })
    return null
  }

  const rootElement = dom.window.document.getElementById('root')
  assert.ok(rootElement)
  const root = createRoot(rootElement)

  try {
    await act(async () => {
      root.render(React.createElement(Probe, { ready: false }))
    })

    await act(async () => {
      controls?.requestTerminalFocus()
    })
    assert.deepEqual(focusCalls, [], 'a lazy terminal must not focus before it is ready')

    await act(async () => {
      controls?.cancelTerminalFocus()
      root.render(React.createElement(Probe, { ready: true }))
    })
    assert.deepEqual(focusCalls, [], 'composer focus must cancel an unconsumed terminal request')

    await act(async () => {
      controls?.requestTerminalFocus()
    })
    assert.deepEqual(focusCalls, [1], 'a current request should focus once after readiness')

    await act(async () => {
      root.render(React.createElement(Probe, { ready: true }))
    })
    assert.deepEqual(focusCalls, [1], 'ordinary rerenders must not replay a consumed request')

    await act(async () => {
      controls?.requestTerminalFocus()
    })
    assert.deepEqual(focusCalls, [1, 2], 'a later explicit request should be consumed independently')

    await act(async () => {
      root.unmount()
    })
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
