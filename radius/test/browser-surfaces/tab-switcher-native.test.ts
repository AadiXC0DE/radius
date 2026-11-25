import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('native tab switcher geometry, backing scale and Escape semantics', {
  skip: process.platform !== 'darwin', timeout: 60_000,
}, () => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../../scripts/test-native-tab-switcher.mjs', import.meta.url))], {
    encoding: 'utf8', timeout: 55_000,
  })
  assert.equal(result.status, 0, `${result.error ?? ''}\n${result.stdout}\n${result.stderr}`)
})
