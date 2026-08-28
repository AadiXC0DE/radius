import assert from 'node:assert/strict'
import test from 'node:test'

import { messageSentProductAnalyticsProperties } from '../../src/renderer/features/chat/runtime/message-sent-product-analytics.ts'
import {
  normalizeProductAnalyticsProperties,
  PRODUCT_ANALYTICS_DIMENSION_MAX_LENGTH,
} from '../../src/shared/product-analytics/contracts.ts'

test('records the canonical harness id and selected model for message events', () => {
  assert.deepEqual(messageSentProductAnalyticsProperties({
    model: 'codex-bridge/gpt-5.5',
    provider: 'codex-bridge',
  }, 'codex'), {
    model: 'codex-bridge/gpt-5.5',
    harness: 'codex',
  })
})

test('uses the provider for internal and uncatalogued runtimes', () => {
  assert.deepEqual(messageSentProductAnalyticsProperties({
    model: 'pi/openai/gpt-5.5',
    provider: 'pi',
  }), {
    model: 'pi/openai/gpt-5.5',
    harness: 'pi',
  })
  assert.deepEqual(messageSentProductAnalyticsProperties({
    model: 'custom/model',
    provider: 'external-harness',
  }), {
    model: 'custom/model',
    harness: 'external-harness',
  })
})

test('infers the provider from the model and uses unknowns when metadata is absent', () => {
  assert.deepEqual(messageSentProductAnalyticsProperties({
    model: 'codex-bridge/gpt-5.5',
  }), {
    model: 'codex-bridge/gpt-5.5',
    harness: 'codex-bridge',
  })
  assert.deepEqual(messageSentProductAnalyticsProperties({}), {
    model: 'unknown',
    harness: 'unknown',
  })
})

test('allowlists and bounds message analytics dimensions at the IPC boundary', () => {
  assert.deepEqual(normalizeProductAnalyticsProperties('radius_message_sent', {
    model: ` ${'m'.repeat(PRODUCT_ANALYTICS_DIMENSION_MAX_LENGTH + 10)} `,
    harness: ' codex ',
    messageContent: 'must not cross the analytics boundary',
  }), {
    model: 'm'.repeat(PRODUCT_ANALYTICS_DIMENSION_MAX_LENGTH),
    harness: 'codex',
  })
  assert.equal(normalizeProductAnalyticsProperties('radius_omnibox_search', {
    model: 'codex-bridge/gpt-5.5',
    harness: 'codex',
  }), undefined)
  assert.equal(normalizeProductAnalyticsProperties('radius_active_interval', {
    model: 'codex-bridge/gpt-5.5',
    harness: 'codex',
  }), undefined)
})
