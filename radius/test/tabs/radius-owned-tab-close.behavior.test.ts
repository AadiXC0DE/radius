import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

import type { WebContentsHandle } from '../../src/renderer/features/tabs/runtime/tab-manager'

// tab-manager's import graph reaches Vite asset imports (?inline, .png, .svg);
// stand them in with a data URL so the module loads under plain tsx.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.includes('?inline') || /\.(png|svg)(\?.*)?$/.test(specifier)) {
      return {
        shortCircuit: true,
        url: `data:text/javascript,export default ${JSON.stringify('data:image/png;base64,test')}`,
      }
    }
    return nextResolve(specifier, context)
  },
})

const { shouldBypassBeforeUnloadForRadiusOwnedTabClose } = await import(
  '../../src/renderer/features/tabs/runtime/tab-manager'
)

// Closing a tab Radius owns (blank, srcdoc, radius:// pages) skips the
// beforeunload round trip; file viewers, chats and web pages must still run
// their unload handlers.

function handle(url: string): WebContentsHandle {
  return { id: 1, url } as unknown as WebContentsHandle
}

test('blank and Radius-owned pages close without waiting for beforeunload', () => {
  for (const url of ['', '   ', 'about:blank', 'about:srcdoc', 'radius://settings', 'radius://history/']) {
    assert.equal(shouldBypassBeforeUnloadForRadiusOwnedTabClose(handle(url)), true, url)
  }
})

test('web pages still run beforeunload', () => {
  for (const url of ['https://example.com/', 'http://localhost:3000/form', 'file:///tmp/a.html']) {
    assert.equal(shouldBypassBeforeUnloadForRadiusOwnedTabClose(handle(url)), false, url)
  }
})

test('chat pages are Radius pages but keep unload handling', () => {
  assert.equal(shouldBypassBeforeUnloadForRadiusOwnedTabClose(handle('radius://chat')), false)
})
