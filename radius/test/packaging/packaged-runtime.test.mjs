import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const testDir = path.dirname(fileURLToPath(import.meta.url))
const radiusRoot = path.resolve(testDir, '../..')
const scriptPath = path.join(radiusRoot, 'scripts', 'verify-packaged-runtime.mjs')

test('packaged runtime verifier accepts an app with native dependencies and an on-demand agent manifest', () => {
  const fixtureRoot = mkdtempSync(path.join(tmpdir(), 'radius-packaged-runtime-'))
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

  assert.match(output, /Verified packaged Radius native runtime/)
})

test('packaged runtime verifier rejects an app missing the target sharp binding', () => {
  const fixtureRoot = mkdtempSync(path.join(tmpdir(), 'radius-packaged-runtime-'))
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

test('packaged runtime verifier rejects an app missing the Radius Core extension', () => {
  const fixtureRoot = mkdtempSync(path.join(tmpdir(), 'radius-packaged-runtime-'))
  const appPath = createFixture(fixtureRoot, 'arm64')
  rmSync(
    path.join(
      appPath,
      'Contents',
      'Resources',
      'app.asar.unpacked',
      'out',
      'radius-core-extension',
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
  assert.match(result.stderr, /Radius Core extension.*missing/)
})

test('packaged runtime verifier rejects a Radius WebUI page with a missing referenced script', () => {
  const fixtureRoot = mkdtempSync(path.join(tmpdir(), 'radius-packaged-runtime-'))
  const appPath = createFixture(fixtureRoot, 'arm64')
  rmSync(
    path.join(
      appPath,
      'Contents',
      'Resources',
      'app.asar.unpacked',
      'out',
      'radius-webui-resources',
      'pages',
      'chat',
      'assets',
      'index.js',
    ),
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
  assert.match(result.stderr, /Radius WebUI chat page referenced asset.*index\.js.*missing/)
})

test('packaged runtime verifier rejects an app missing the on-demand agent manifest', () => {
  const fixtureRoot = mkdtempSync(path.join(tmpdir(), 'radius-packaged-runtime-'))
  const appPath = createFixture(fixtureRoot, 'arm64')
  rmSync(
    path.join(
      appPath,
      'Contents',
      'Resources',
      'agent-runtimes',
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
  assert.match(result.stderr, /agent runtime manifest.*missing/)
})

test('packaged runtime verifier rejects an agent manifest without executable file integrities', () => {
  const fixtureRoot = mkdtempSync(path.join(tmpdir(), 'radius-packaged-runtime-'))
  const appPath = createFixture(fixtureRoot, 'arm64')
  const manifestPath = path.join(
    appPath,
    'Contents',
    'Resources',
    'agent-runtimes',
    'manifest.yaml',
  )
  const manifest = readFileSync(manifestPath, 'utf8').replace(
    /\n {10}fileIntegrities:\n(?: {12}.+\n)+/gu,
    '\n',
  )
  writeFileSync(manifestPath, manifest)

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
  assert.match(result.stderr, /missing pinned codex executable file integrities/)
})

test('packaged runtime verifier rejects an app missing bundled Radius CLI', () => {
  const fixtureRoot = mkdtempSync(path.join(tmpdir(), 'radius-packaged-runtime-'))
  const appPath = createFixture(fixtureRoot, 'arm64')
  rmSync(path.join(appPath, 'Contents', 'Resources', 'cli'), { recursive: true, force: true })

  const result = spawnSync(process.execPath, [
    scriptPath,
    appPath,
    '--arch',
    'arm64',
    '--skip-execute',
  ], { encoding: 'utf8' })

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /bundled Radius CLI launcher.*missing/)
})

test('packaged runtime verifier rejects an app without baked TCC telemetry env', () => {
  const fixtureRoot = mkdtempSync(path.join(tmpdir(), 'radius-packaged-runtime-'))
  const appPath = createFixture(fixtureRoot, 'arm64')
  const asarPath = path.join(appPath, 'Contents', 'Resources', 'app.asar')
  const asar = readFileSync(asarPath)
  const missingKeyAsar = Buffer.from(
    asar.toString().replace('MAIN_VITE_TCC_API_KEY', 'MAIN_VITE_NOT_API_KEY'),
  )
  writeFileSync(asarPath, missingKeyAsar)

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
  assert.match(result.stderr, /MAIN_VITE_TCC_API_KEY is not baked/)
})

test('packaged runtime verifier rejects a legacy Sol backend URL', () => {
  const fixtureRoot = mkdtempSync(path.join(tmpdir(), 'radius-packaged-runtime-'))
  const appPath = createFixture(fixtureRoot, 'arm64')
  const asarPath = path.join(appPath, 'Contents', 'Resources', 'app.asar')
  const asar = readFileSync(asarPath)
  writeFileSync(asarPath, Buffer.from(
    asar.toString().replace('https://radiusbrowser.com', 'https://solbrowser.com///'),
  ))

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
  assert.match(result.stderr, /must be baked as https:\/\/radiusbrowser\.com/)
})

test('packaged runtime verifier rejects the legacy Sol auth callback protocol', () => {
  const fixtureRoot = mkdtempSync(path.join(tmpdir(), 'radius-packaged-runtime-'))
  const appPath = createFixture(fixtureRoot, 'arm64')
  const asarPath = path.join(appPath, 'Contents', 'Resources', 'app.asar')
  const asar = readFileSync(asarPath)
  writeFileSync(asarPath, Buffer.from(
    asar.toString().replace('radius-workos-auth://callback', 'sol-workos-auth://callback///'),
  ))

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
  assert.match(result.stderr, /radius-workos-auth callback protocol is not baked/)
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
