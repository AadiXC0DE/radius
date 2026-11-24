import assert from 'node:assert/strict'
import test from 'node:test'

import { telemetryDisabled } from '../../src/main/lib/observability/telemetry-switch.ts'

test('telemetry is off when CI asks for it or the launch is a test', () => {
  assert.equal(telemetryDisabled({ RADIUS_TELEMETRY_DISABLED: '1' }), true)
  // End-to-end launchers set the test bridge but often drop other variables.
  assert.equal(telemetryDisabled({ BSHELL_TEST_BRIDGE: '1' }), true)
  assert.equal(telemetryDisabled({ NODE_TEST_CONTEXT: 'child-v8' }), true)
})

test('an ordinary launch keeps telemetry on', () => {
  assert.equal(telemetryDisabled({}), false)
  assert.equal(telemetryDisabled({ RADIUS_TELEMETRY_DISABLED: '0', BSHELL_TEST_BRIDGE: '0', NODE_TEST_CONTEXT: '' }), false)
})
