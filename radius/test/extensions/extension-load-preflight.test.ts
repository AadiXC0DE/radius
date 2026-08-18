import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  assertExtensionPathCanLoad,
  extensionPathLoadError,
} from '../../src/main/features/browser-extensions/extension-load-preflight.ts'

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value, null, 2))
}

function makeExtension(manifest: Record<string, unknown>): string {
  const extensionPath = mkdtempSync(join(tmpdir(), 'radius-extension-load-preflight-'))
  writeJson(join(extensionPath, 'manifest.json'), {
    name: 'Preflight fixture',
    version: '1.0.0',
    ...manifest,
  })
  return extensionPath
}

test('extension load preflight accepts MV2 and MV3 browser extensions', () => {
  const paths = [
    makeExtension({
      manifest_version: 2,
      background: { scripts: ['background.js'] },
      browser_action: { default_title: 'MV2' },
    }),
    makeExtension({
      manifest_version: 3,
      background: { service_worker: 'background.js' },
      action: { default_title: 'MV3' },
    }),
  ]

  try {
    for (const extensionPath of paths) {
      assert.equal(extensionPathLoadError(extensionPath), null)
      assert.doesNotThrow(() => assertExtensionPathCanLoad(extensionPath))
    }
  } finally {
    for (const extensionPath of paths) rmSync(extensionPath, { recursive: true, force: true })
  }
})

test('extension load preflight rejects manifests that should not reach Electron', () => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ manifest_version: 1 }, 'Manifest version 1 is not supported.'],
    [{ manifest_version: 4 }, 'Manifest version 4 is not supported.'],
    [{ manifest_version: '3' }, 'Manifest version is missing or invalid.'],
    [{ manifest_version: 2, app: { background: { scripts: ['background.js'] } } }, 'Chrome Apps are not supported by Radius extension import.'],
    [{ manifest_version: 2, theme: { colors: { frame: [255, 255, 255] } } }, 'Chrome themes are not supported by Radius extension import.'],
    [{ manifest_version: 2, export: { resources: ['shared.js'] } }, 'Chrome shared modules are not supported by Radius extension import.'],
  ]
  const paths = cases.map(([manifest]) => makeExtension(manifest))

  try {
    for (let index = 0; index < cases.length; index += 1) {
      const [, expectedError] = cases[index]!
      const extensionPath = paths[index]!
      assert.equal(extensionPathLoadError(extensionPath), expectedError)
      assert.throws(() => assertExtensionPathCanLoad(extensionPath), {
        message: expectedError,
      })
    }
  } finally {
    for (const extensionPath of paths) rmSync(extensionPath, { recursive: true, force: true })
  }
})

test('extension load preflight rejects missing and malformed manifests', () => {
  const missingManifestPath = mkdtempSync(join(tmpdir(), 'radius-extension-load-preflight-missing-'))
  const malformedManifestPath = mkdtempSync(join(tmpdir(), 'radius-extension-load-preflight-malformed-'))
  writeFileSync(join(malformedManifestPath, 'manifest.json'), '{')

  try {
    const missingManifestError = extensionPathLoadError(missingManifestPath)
    const malformedManifestError = extensionPathLoadError(malformedManifestPath)
    assert.ok(missingManifestError)
    assert.ok(malformedManifestError)
    assert.match(
      missingManifestError,
      /manifest\.json could not be read/,
    )
    assert.match(
      malformedManifestError,
      /manifest\.json could not be read/,
    )
  } finally {
    rmSync(missingManifestPath, { recursive: true, force: true })
    rmSync(malformedManifestPath, { recursive: true, force: true })
  }
})
