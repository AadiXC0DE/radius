import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import YAML from 'yaml'

const testDir = path.dirname(fileURLToPath(import.meta.url))
const radiusRoot = path.resolve(testDir, '../..')

test('packaged app declares web and authentication URL schemes', () => {
  const builderConfig = YAML.parse(
    readFileSync(path.join(radiusRoot, 'electron-builder.yml'), 'utf8'),
  )
  const schemes = new Set(
    (builderConfig.protocols ?? []).flatMap((protocol) => protocol.schemes ?? []),
  )

  for (const scheme of ['http', 'https', 'radius-workos-auth']) {
    assert.ok(schemes.has(scheme), `missing packaged URL scheme: ${scheme}`)
  }
})
