import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  createBrowserShellWindowOpenHandler,
  resolveBrowserShellWindowOpen,
  type BrowserShellWindowOpenDetails,
} from '../../src/main/windows/browser-shell-window-open-policy.ts'

const radiusRoot = resolve(import.meta.dirname, '../..')

function readRadiusSource(relativePath: string): string {
  return readFileSync(resolve(radiusRoot, relativePath), 'utf8')
}

const baseDetails: BrowserShellWindowOpenDetails = {
  disposition: 'default',
  url: 'https://example.com/article',
}

test('maps Chromium window-open dispositions to managed Radius surfaces', () => {
  assert.deepEqual(resolveBrowserShellWindowOpen(baseDetails), {
    kind: 'tab',
    url: 'https://example.com/article',
    active: true,
  })
  assert.deepEqual(resolveBrowserShellWindowOpen({
    ...baseDetails,
    disposition: 'foreground-tab',
  }), {
    kind: 'tab',
    url: 'https://example.com/article',
    active: true,
  })
  assert.deepEqual(resolveBrowserShellWindowOpen({
    ...baseDetails,
    disposition: 'background-tab',
  }), {
    kind: 'tab',
    url: 'https://example.com/article',
    active: false,
  })
  assert.deepEqual(resolveBrowserShellWindowOpen({
    ...baseDetails,
    disposition: 'new-window',
  }), {
    kind: 'window',
    url: 'https://example.com/article',
  })
})

test('blocks window opens that cannot be represented without losing semantics', () => {
  assert.deepEqual(resolveBrowserShellWindowOpen({
    ...baseDetails,
    disposition: 'other',
  }), {
    kind: 'deny',
    reason: 'unsupported-disposition',
  })
  assert.deepEqual(resolveBrowserShellWindowOpen({
    ...baseDetails,
    postBody: { data: [] },
  }), {
    kind: 'deny',
    reason: 'post-body',
  })
  assert.deepEqual(resolveBrowserShellWindowOpen({
    ...baseDetails,
    url: 'mailto:hello@example.com',
  }), {
    kind: 'deny',
    reason: 'unsupported-protocol',
  })
  assert.deepEqual(resolveBrowserShellWindowOpen({
    ...baseDetails,
    url: 'not a url',
  }), {
    kind: 'deny',
    reason: 'invalid-url',
  })
})

test('the shell handler denies raw Electron child windows after routing', () => {
  const tabs: Array<{ active: boolean; url: string }> = []
  const windows: string[] = []
  const denied: string[] = []
  const handler = createBrowserShellWindowOpenHandler({
    openTab: (url, active) => tabs.push({ url, active }),
    openWindow: (url) => windows.push(url),
    onDenied: (_details, reason) => denied.push(reason),
  })

  assert.deepEqual(handler({ ...baseDetails, disposition: 'background-tab' }), { action: 'deny' })
  assert.deepEqual(handler({ ...baseDetails, disposition: 'new-window' }), { action: 'deny' })
  assert.deepEqual(handler({ ...baseDetails, disposition: 'other' }), { action: 'deny' })
  assert.deepEqual(tabs, [{ url: 'https://example.com/article', active: false }])
  assert.deepEqual(windows, ['https://example.com/article'])
  assert.deepEqual(denied, ['unsupported-disposition'])
})

test('managed shell windows install the policy and preserve background activation through the renderer queue', () => {
  const mainSource = readRadiusSource('src/main/index.ts')
  const queueSource = readRadiusSource('src/renderer/features/tabs/runtime/renderer-pending-open-url-service.ts')
  const sideChatSource = readRadiusSource('src/renderer/features/chat/components/chat-side-panel.tsx')

  assert.match(mainSource, /webContents\.setWindowOpenHandler\(createBrowserShellWindowOpenHandler\(/)
  assert.match(mainSource, /sendOpenUrlInTab\(window, \{ url, active \}\)/)
  assert.match(mainSource, /createAndRegisterManagedWindow\(\{ profileId \}\)/)
  assert.match(mainSource, /createPrivateBrowsingWindowForProfile\(privateProfile, \{ url \}\)/)
  assert.match(queueSource, /snapshot\.addTab\(request\.url, request\.active !== false\)/)
  assert.doesNotMatch(sideChatSource, /document\.addEventListener\('click'/)
})
