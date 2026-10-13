import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { useTerminalPageFocus } from '../../src/renderer/features/terminal/use-terminal-page-focus'
import { useTerminalFocusIntent, useConsumeTerminalFocusIntent } from '../../src/renderer/features/terminal/use-terminal-focus-intent'

test('terminal page focuses after mount/activation, cancels on blur, and never steals background focus', async () => {
  const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true })
  const names = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'] as const
  const saved = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  let focused = true
  let visible = true
  let focusCount = 0
  Object.defineProperty(dom.window.document, 'hasFocus', { value: () => focused })
  Object.defineProperty(dom.window.document, 'visibilityState', { get: () => visible ? 'visible' : 'hidden' })
  const focus = () => {
    focusCount += 1
    const input = dom.window.document.querySelector('textarea')!
    input.focus()
    return dom.window.document.activeElement === input
  }
  function Probe({ ready = true }: { ready?: boolean }) {
    const intent = useTerminalFocusIntent()
    useTerminalPageFocus({ enabled: true, requestFocus: intent.requestTerminalFocus, cancelFocus: intent.cancelTerminalFocus })
    useConsumeTerminalFocusIntent({ focus, ready, focusRequestId: intent.terminalFocusRequestId })
    return React.createElement('textarea', { 'aria-label': 'Terminal input' })
  }
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root')!)
  try {
    await act(async () => root.render(React.createElement(Probe)))
    assert.equal(focusCount, 1, 'recover native focus delivered before React was mounted')
    assert.equal(dom.window.document.activeElement?.tagName, 'TEXTAREA',
      'terminal input, not just its document, owns the first keystroke')
    await act(async () => root.render(React.createElement(Probe)))
    assert.equal(focusCount, 1, 'ordinary renders do not steal focus')
    focused = false
    await act(async () => dom.window.dispatchEvent(new dom.window.FocusEvent('blur')))
    dom.window.document.querySelector('textarea')!.blur()
    focused = true
    await act(async () => dom.window.dispatchEvent(new dom.window.FocusEvent('focus')))
    assert.equal(focusCount, 1, 'switching back restores the existing input instead of creating another focus intent')
    assert.equal(dom.window.document.activeElement?.tagName, 'TEXTAREA')
    await act(async () => root.render(React.createElement(Probe, { ready: false })))
    await act(async () => dom.window.dispatchEvent(new dom.window.FocusEvent('focus')))
    focused = false
    await act(async () => dom.window.dispatchEvent(new dom.window.FocusEvent('blur')))
    await act(async () => root.render(React.createElement(Probe)))
    assert.equal(focusCount, 1, 'late readiness cannot reclaim a blurred page')
    visible = false
    focused = true
    await act(async () => dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange')))
    assert.equal(focusCount, 1, 'hidden split/background page cannot focus')
    visible = true
    await act(async () => dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange')))
    assert.equal(focusCount, 1)
    await act(async () => root.unmount())
    dom.window.dispatchEvent(new dom.window.FocusEvent('focus'))
    assert.equal(focusCount, 1, 'unmount removes all activation listeners')
  } finally {
    names.forEach((name, index) => {
      if (saved[index]) Object.defineProperty(globalThis, name, saved[index]!)
      else Reflect.deleteProperty(globalThis, name)
    })
    dom.window.close()
  }
})
