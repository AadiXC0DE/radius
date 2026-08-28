import assert from 'node:assert/strict'
import test from 'node:test'

import { messageSentProductAnalyticsProperties } from '../../src/renderer/features/chat/runtime/message-sent-product-analytics.ts'
import {
  normalizeProductAnalyticsProperties,
  PRODUCT_ANALYTICS_DIMENSION_MAX_LENGTH,
  shouldLoadProductAnalyticsAuthentication,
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

test('allowlists NUX funnel dimensions without forwarding credentials or user-entered text', () => {
  assert.deepEqual(normalizeProductAnalyticsProperties('radius_nux_interaction', {
    nux_run_id: 'run-123',
    nux_version: 1,
    entrypoint: 'startup',
    step: 'auth',
    step_index: 999,
    action: 'auth_submitted',
    auth_mode: 'signup',
    auth_method: 'password',
    source: 'chrome',
    elapsed_ms: 1250.4,
    email: 'must-not-cross@example.com',
    password: 'must-not-cross',
    code: '123456',
  }), {
    nux_run_id: 'run-123',
    nux_version: 1,
    entrypoint: 'startup',
    step: 'auth',
    step_index: 2,
    action: 'auth_submitted',
    auth_mode: 'signup',
    auth_method: 'password',
    source: 'chrome',
    elapsed_ms: 1250,
  })

  assert.equal(normalizeProductAnalyticsProperties('radius_nux_interaction', {
    nux_run_id: 'run-123',
    nux_version: 1,
    entrypoint: 'startup',
    step: 'subscription',
    action: 'made_up_button',
  }), undefined)
})

test('does not read encrypted authentication state for pre-auth NUX events', () => {
  assert.equal(shouldLoadProductAnalyticsAuthentication('radius_nux_started'), false)
  assert.equal(shouldLoadProductAnalyticsAuthentication('radius_nux_step_viewed'), false)
  assert.equal(shouldLoadProductAnalyticsAuthentication('radius_nux_interaction', true), true)
  assert.equal(shouldLoadProductAnalyticsAuthentication('radius_message_sent'), true)
})
