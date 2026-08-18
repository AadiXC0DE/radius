import assert from 'node:assert/strict'
import test from 'node:test'

import { toBrowserTabContext } from '../../src/renderer/features/chat/host/browser-shell-chat-host-selectors.ts'

test('browser tab context preserves a renderable favicon for internal chat mentions', () => {
  assert.deepEqual(
    toBrowserTabContext({
      tabId: 7,
      title: 'Example',
      url: 'https://example.test',
      favicon: 'data:image/png;base64,abc',
      active: false,
    }),
    {
      tabId: '7',
      title: 'Example',
      url: 'https://example.test',
      favicon: 'data:image/png;base64,abc',
    },
  )
})

test('browser tab context omits empty favicons', () => {
  assert.deepEqual(
    toBrowserTabContext({
      tabId: 8,
      title: '',
      url: '',
      favicon: '',
      active: true,
    }),
    {
      tabId: '8',
      title: 'Untitled',
      url: '',
    },
  )
})
