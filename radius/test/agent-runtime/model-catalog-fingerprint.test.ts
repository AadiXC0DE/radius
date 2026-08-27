import assert from 'node:assert/strict'
import test from 'node:test'

import { createAgentHarnessModelCatalogFingerprint } from '../../src/main/lib/agent-runtime/model-catalog-fingerprint.ts'

test('model catalog fingerprints are stable across object key order', () => {
  assert.equal(
    createAgentHarnessModelCatalogFingerprint({ provider: 'azure', profile: 'work' }),
    createAgentHarnessModelCatalogFingerprint({ profile: 'work', provider: 'azure' }),
  )
})

test('model catalog fingerprints change with config or bundled runtime version', () => {
  const baseline = createAgentHarnessModelCatalogFingerprint({
    runtime: 'codex@1',
    config: 'model = "sol"',
  })
  assert.notEqual(
    baseline,
    createAgentHarnessModelCatalogFingerprint({ runtime: 'codex@1', config: 'model = "terra"' }),
  )
  assert.notEqual(
    baseline,
    createAgentHarnessModelCatalogFingerprint({ runtime: 'codex@2', config: 'model = "sol"' }),
  )
})
