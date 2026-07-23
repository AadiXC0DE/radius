import test from 'node:test'
import assert from 'node:assert/strict'

import {
  isSolAgentWebSearchTool,
  normalizeSolProductAnalyticsBatchEvent,
  normalizeSolProductAnalyticsCapture,
} from '@inspector/contracts'

test('message analytics strips content and unknown properties', () => {
  assert.deepEqual(
    normalizeSolProductAnalyticsCapture({
      event: 'sol_message_sent',
      properties: {
        provider: 'openai',
        hasAttachments: true,
        hasMentions: false,
        messageContent: 'private prompt',
        sessionId: 'private-session',
      },
    }),
    {
      event: 'sol_message_sent',
      properties: {
        provider: 'openai',
        hasAttachments: true,
        hasMentions: false,
      },
    },
  )
})

test('search analytics strips queries and URLs', () => {
  assert.deepEqual(
    normalizeSolProductAnalyticsCapture({
      event: 'sol_search_executed',
      properties: {
        kind: 'browser',
        entryPoint: 'typed',
        provider: 'google',
        query: 'private search',
        url: 'https://www.google.com/search?q=private',
      },
    }),
    {
      event: 'sol_search_executed',
      properties: {
        kind: 'browser',
        entryPoint: 'typed',
        provider: 'google',
      },
    },
  )
})

test('active intervals are bounded to five minutes', () => {
  assert.equal(normalizeSolProductAnalyticsCapture({
    event: 'sol_active_interval',
    properties: { activeSeconds: 301 },
  }), null)
  assert.deepEqual(normalizeSolProductAnalyticsCapture({
    event: 'sol_active_interval',
    properties: { activeSeconds: 300 },
  }), {
    event: 'sol_active_interval',
    properties: { activeSeconds: 300 },
  })
})

test('agent web search detection is an exact allowlist', () => {
  assert.equal(isSolAgentWebSearchTool('WebSearch'), true)
  assert.equal(isSolAgentWebSearchTool('web_search'), true)
  assert.equal(isSolAgentWebSearchTool('CodexWebSearch'), true)
  assert.equal(isSolAgentWebSearchTool('search_private_files'), false)
})

test('batch events retain only the allowlisted envelope', () => {
  const normalized = normalizeSolProductAnalyticsBatchEvent({
    event: 'sol_active_interval',
    eventId: 'event-12345678',
    occurredAt: '2026-07-22T12:00:00.000Z',
    appVersion: '1.2.3',
    releaseChannel: 'stable',
    platform: 'darwin',
    arch: 'arm64',
    properties: { activeSeconds: 120, currentUrl: 'https://private.example' },
    email: 'private@example.com',
  })

  assert.deepEqual(normalized, {
    event: 'sol_active_interval',
    eventId: 'event-12345678',
    occurredAt: '2026-07-22T12:00:00.000Z',
    appVersion: '1.2.3',
    releaseChannel: 'stable',
    platform: 'darwin',
    arch: 'arm64',
    properties: { activeSeconds: 120 },
  })
})
