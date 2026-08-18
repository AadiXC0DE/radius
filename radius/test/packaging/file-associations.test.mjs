import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import YAML from 'yaml'

const testDir = path.dirname(fileURLToPath(import.meta.url))
const radiusRoot = path.resolve(testDir, '../..')

test('packaged app registers supported file viewer associations', () => {
  const builderConfig = YAML.parse(
    readFileSync(path.join(radiusRoot, 'electron-builder.yml'), 'utf8'),
  )
  const associations = builderConfig.fileAssociations ?? []
  const expectedAssociations = [
    { ext: 'pdf', mimeType: 'application/pdf' },
    { ext: 'png', mimeType: 'image/png' },
    { ext: 'mp4', mimeType: 'video/mp4' },
    { ext: 'm4v', mimeType: 'video/x-m4v' },
  ]

  for (const expected of expectedAssociations) {
    const association = associations.find((candidate) => candidate.ext === expected.ext)
    assert.ok(association, `missing packaged file association for .${expected.ext}`)
    assert.equal(association.role, 'Viewer')
    assert.equal(association.mimeType, expected.mimeType)
  }
})
