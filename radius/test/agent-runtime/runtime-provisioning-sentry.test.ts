import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

const radiusRoot = path.resolve(import.meta.dirname, '../..')

test('agent runtime provisioning failures are reported to Sentry with stable grouping', () => {
  const main = readFileSync(path.join(radiusRoot, 'src/main/index.ts'), 'utf8')
  const adapter = readFileSync(
    path.join(radiusRoot, 'src/main/lib/agent-runtime/runtime-provisioning-sentry.ts'),
    'utf8',
  )

  assert.match(main, /if \(status\.phase === 'error'\) captureAgentRuntimeProvisioningFailure\(status\)/)
  assert.match(adapter, /withSentryMain\(\(Sentry\) => \{/)
  assert.match(adapter, /Sentry\.logger\?\.error\('agent-runtime\.provisioning\.failed', extra\)/)
  assert.match(adapter, /Sentry\.captureMessage\(`Agent runtime provisioning failed for \$\{status\.agentId\}`/)
  assert.match(adapter, /component: 'agent-runtime'/)
  assert.match(adapter, /agentRuntimeTrigger: status\.trigger/)
  assert.match(adapter, /agentRuntimeFailureKind: failureKind/)
  assert.match(adapter, /fingerprint: \[[\s\S]*?'agent-runtime-provisioning',[\s\S]*?status\.agentId,[\s\S]*?status\.trigger,[\s\S]*?failureKind/)
})
