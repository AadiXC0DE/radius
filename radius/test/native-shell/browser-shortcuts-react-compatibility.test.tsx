import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import {
  BrowserShortcutsProvider,
  useBrowserShortcut,
} from '../../src/renderer/lib/shortcuts/browser-shortcuts-provider.tsx'
import {
  rendererBrowserShortcutRegistry,
} from '../../src/renderer/lib/shortcuts/renderer-browser-shortcut-registry.ts'

function ShortcutProbe({ onRun }: { onRun: () => void }) {
  useBrowserShortcut('chat.copy-branch', onRun)
  return null
}

test('React shortcut hooks register only inside the compatibility provider', async () => {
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
  Object.assign(dom.window, {
    browserShell: {
      onBrowserShortcut: () => () => {},
      runBrowserShortcut: async () => {},
      setKeybindingConflictPolicy: async () => {},
      getKeybindings: async () => ({ entries: [] }),
      onKeybindingsChanged: () => () => {},
    },
  })

  const rootElement = dom.window.document.getElementById('root')
  assert.ok(rootElement)
  const root = createRoot(rootElement)
  let runs = 0
  try {
    await act(async () => {
      root.render(<ShortcutProbe onRun={() => { runs += 1 }} />)
    })
    assert.equal(rendererBrowserShortcutRegistry.get('chat.copy-branch'), undefined)

    await act(async () => {
      root.render(
        <BrowserShortcutsProvider>
          <ShortcutProbe onRun={() => { runs += 1 }} />
        </BrowserShortcutsProvider>,
      )
    })
    rendererBrowserShortcutRegistry.get('chat.copy-branch')?.()
    assert.equal(runs, 1)

    await act(async () => {
      root.render(<ShortcutProbe onRun={() => { runs += 1 }} />)
    })
    assert.equal(rendererBrowserShortcutRegistry.get('chat.copy-branch'), undefined)
  } finally {
    await act(async () => root.unmount())
    ;(globalThis as { window?: unknown }).window = previousWindow
    ;(globalThis as { document?: unknown }).document = previousDocument
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: unknown })
      .IS_REACT_ACT_ENVIRONMENT = previousActEnvironment
    dom.window.close()
  }
})
