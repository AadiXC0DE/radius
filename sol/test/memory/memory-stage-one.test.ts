import test from 'node:test'
import assert from 'node:assert/strict'

import {
  rateLimitPayloadAllowsMemoryStartup,
  sanitizeMessageForMemoryExtraction,
} from '../../src/main/lib/memory/memory-stage-one.ts'

test('memory startup rate guard honors the remaining percentage threshold', () => {
  assert.equal(rateLimitPayloadAllowsMemoryStartup({
    rate_limit: {
      allowed: true,
      limit_reached: false,
      primary_window: { used_percent: 74.9 },
      secondary_window: { used_percent: 74.9 },
    },
  }, 25), true)

  assert.equal(rateLimitPayloadAllowsMemoryStartup({
    rate_limit: {
      allowed: true,
      limit_reached: false,
      primary_window: { used_percent: 75.1 },
      secondary_window: { used_percent: 10 },
    },
  }, 25), false)

  assert.equal(rateLimitPayloadAllowsMemoryStartup({
    rate_limit_reached_type: { type: 'rate_limit_reached' },
    rate_limit: {
      allowed: true,
      limit_reached: false,
      primary_window: { used_percent: 10 },
    },
  }, 25), false)
})

test('memory message sanitizer only treats data URLs as binary attachments', () => {
  const localPathMessage = sanitizeMessageForMemoryExtraction(JSON.stringify({
    role: 'user',
    parts: [
      {
        type: 'file',
        dataUrl: '/tmp/screenshot.png',
        filename: 'screenshot.png',
      },
    ],
  }), 'user') as { parts: Array<Record<string, unknown>> }
  assert.equal(localPathMessage.parts[0]?.dataUrl, '/tmp/screenshot.png')
  assert.equal(localPathMessage.parts[0]?.omitted, undefined)

  const dataUrlMessage = sanitizeMessageForMemoryExtraction(JSON.stringify({
    role: 'user',
    parts: [
      {
        type: 'file',
        dataUrl: 'data:image/png;base64,abc',
        filename: 'screenshot.png',
      },
    ],
  }), 'user') as { parts: Array<Record<string, unknown>> }
  assert.equal(dataUrlMessage.parts[0]?.omitted, 'binary attachment omitted from memory extraction')

  const urlDataMessage = sanitizeMessageForMemoryExtraction(JSON.stringify({
    role: 'user',
    parts: [
      {
        type: 'file',
        url: 'data:image/png;base64,abc',
        filename: 'screenshot.png',
      },
    ],
  }), 'user') as { parts: Array<Record<string, unknown>> }
  assert.equal(urlDataMessage.parts[0]?.omitted, 'binary attachment omitted from memory extraction')
})
