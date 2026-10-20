import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { resolveBrowserShellRuntimeSelection } from '../../src/renderer/features/chat/runtime/browser-shell-runtime-selection'
import { useFirstSubmitRuntime } from '../../src/renderer/internal-pages/chat/use-first-submit-runtime'
import type { BrowserShellRuntimeSelection } from '../../src/shared/chat/contracts'

test('first submission keeps its model through start acknowledgments and default conversation snapshots', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>')
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  const previous = { window: globalThis.window, document: globalThis.document, act: globals.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const selected = resolveBrowserShellRuntimeSelection({ patch: { provider: 'codex', model: 'gpt-5.5', revision: 2 } })
  const fallback = { ...selected, model: 'default-model', revision: 20 }
  let begin!: (runtime: BrowserShellRuntimeSelection | null) => void
  function Probe({ chatId, snapshot }: { chatId: string | null; snapshot: BrowserShellRuntimeSelection }) {
    const [pending, setPending] = useFirstSubmitRuntime(chatId, snapshot)
    begin = setPending
    return <span data-pending={Boolean(pending)}>{(pending ?? snapshot).model}</span>
  }
  const root = createRoot(dom.window.document.getElementById('root')!)
  const render = (chatId: string | null, snapshot: BrowserShellRuntimeSelection) => act(async () => {
    root.render(<Probe chatId={chatId} snapshot={snapshot} />)
  })
  const span = () => dom.window.document.querySelector('span')!
  try {
    await render(null, selected)
    await act(async () => begin(selected))
    // A start-page acknowledgment is not an acknowledgment by the new chat.
    await render(null, { ...selected, revision: 21 })
    assert.equal(span().dataset.pending, 'true')
    await render('new-chat', fallback)
    assert.equal(span().textContent, selected.model)
    assert.equal(span().dataset.pending, 'true')
    await render('new-chat', { ...selected, revision: 1 })
    assert.equal(span().textContent, selected.model)
    assert.equal(span().dataset.pending, 'false')
    // Once acknowledged, later host model changes flow through normally.
    await render('new-chat', fallback)
    assert.equal(span().textContent, fallback.model)
    await act(async () => begin(selected))
    // Route switches or a new explicit selection cancel the old handoff.
    await act(async () => begin(null))
    assert.equal(span().textContent, fallback.model)
  } finally {
    await act(async () => root.unmount())
    Object.assign(globalThis, { window: previous.window, document: previous.document, IS_REACT_ACT_ENVIRONMENT: previous.act })
    dom.window.close()
  }
})
