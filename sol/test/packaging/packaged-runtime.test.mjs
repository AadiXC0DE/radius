import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const testDir = path.dirname(fileURLToPath(import.meta.url))
const solRoot = path.resolve(testDir, '../..')
const scriptPath = path.join(solRoot, 'scripts', 'verify-packaged-runtime.mjs')

test('packaged runtime verifier accepts an app with unpacked sharp native runtime and Sol Core extension', () => {
  const fixtureRoot = mkdtempSync(path.join(tmpdir(), 'sol-packaged-runtime-'))
  const appPath = createFixture(fixtureRoot, 'arm64')

  const output = execFileSync(process.execPath, [
    scriptPath,
    appPath,
    '--arch',
    'arm64',
    '--skip-execute',
  ], {
    encoding: 'utf8',
  })

  assert.match(output, /Verified packaged Sol native runtime/)
})

test('packaged runtime verifier rejects an app missing the target sharp binding', () => {
  const fixtureRoot = mkdtempSync(path.join(tmpdir(), 'sol-packaged-runtime-'))
  const appPath = createFixture(fixtureRoot, 'x64')
  rmSync(
    path.join(
      appPath,
      'Contents',
      'Resources',
      'app.asar.unpacked',
      'node_modules',
      '@img',
      'sharp-darwin-x64',
      'lib',
      'sharp-darwin-x64.node',
    ),
  )

  const result = spawnSync(process.execPath, [
    scriptPath,
    appPath,
    '--arch',
    'x64',
    '--skip-execute',
  ], {
    encoding: 'utf8',
  })

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /sharp-darwin-x64 native binding.*missing/)
})

test('packaged runtime verifier rejects an app missing the Sol Core extension', () => {
  const fixtureRoot = mkdtempSync(path.join(tmpdir(), 'sol-packaged-runtime-'))
  const appPath = createFixture(fixtureRoot, 'arm64')
  rmSync(
    path.join(
      appPath,
      'Contents',
      'Resources',
      'app.asar.unpacked',
      'out',
      'sol-core-extension',
    ),
    { recursive: true, force: true },
  )

  const result = spawnSync(process.execPath, [
    scriptPath,
    appPath,
    '--arch',
    'arm64',
    '--skip-execute',
  ], {
    encoding: 'utf8',
  })

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Sol Core extension.*missing/)
})

function createFixture(root, arch) {
  return execFileSync(process.execPath, [
    scriptPath,
    '--make-fixture',
    root,
    '--arch',
    arch,
  ], {
    encoding: 'utf8',
  }).trim()
}
