import assert from 'node:assert/strict'
import test from 'node:test'

import { buildBrowserUserAgent } from '../src/main/lib/browser-user-agent.ts'

test('the browser user agent drops Electron and Radius tokens and reduces the Chrome build like Chrome does', () => {
  const electronDefault = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Radius/0.1.87 Chrome/152.0.7977.76 Electron/44.2.0 Safari/537.36'
  assert.equal(
    buildBrowserUserAgent(electronDefault),
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36',
  )
  // Already-reduced input is left alone.
  const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36'
  assert.equal(buildBrowserUserAgent(chrome), chrome)
})
