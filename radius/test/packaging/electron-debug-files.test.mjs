import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, '../..')
const scriptPath = path.join(projectRoot, 'scripts/download-electron-debug-files.mjs')
const testVersion = '43.0.0-sandbox.1.0.9'
const testMirror = 'https://electron.example.invalid/'

test('Electron debug-file downloader extracts a local archive and records its identity', () => {
  const fixture = createArchive(true)
  const outputDir = path.join(fixture.root, 'output')

  const result = runDownloader([
    outputDir,
    '--arch', 'arm64',
    '--electron-version', testVersion,
    '--mirror', testMirror,
    '--archive', fixture.archivePath,
  ])

  assert.equal(result.status, 0, result.stderr)
  assert.equal(existsSync(path.join(outputDir, 'Electron Framework.dSYM', 'Contents', 'Resources', 'DWARF', 'Electron Framework')), true)
  const receipt = JSON.parse(readFileSync(path.join(outputDir, 'electron-debug-files.json'), 'utf8'))
  assert.equal(receipt.version, testVersion)
  assert.equal(receipt.arch, 'arm64')
  assert.match(receipt.artifactName, /darwin-arm64-dsym\.tar\.xz$/)
  assert.match(receipt.sha256, /^[a-f0-9]{64}$/)
})

test('Electron debug-file downloader rejects archives without the Framework dSYM', () => {
  const fixture = createArchive(false)
  const outputDir = path.join(fixture.root, 'output')

  const result = runDownloader([
    outputDir,
    '--arch', 'x64',
    '--electron-version', testVersion,
    '--mirror', testMirror,
    '--archive', fixture.archivePath,
  ])

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /archive is missing Electron Framework\.dSYM/)
})

test('Electron debug-file downloader resolves the versioned mirror artifact without downloading it', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'radius-electron-debug-dry-run-'))
  const result = runDownloader([
    path.join(root, 'output'),
    '--arch', 'x64',
    '--electron-version', testVersion,
    '--mirror', testMirror,
    '--dry-run',
  ])

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, new RegExp(`v${testVersion}/electron-v${testVersion}-darwin-x64-dsym\\.tar\\.xz`))
})

function createArchive(includeFramework) {
  const root = mkdtempSync(path.join(tmpdir(), 'radius-electron-debug-archive-'))
  const payloadRoot = path.join(root, 'payload')
  const bundleName = includeFramework ? 'Electron Framework.dSYM' : 'Other.dSYM'
  const dwarfName = includeFramework ? 'Electron Framework' : 'Other'
  const dwarfPath = path.join(payloadRoot, bundleName, 'Contents', 'Resources', 'DWARF', dwarfName)
  mkdirSync(path.dirname(dwarfPath), { recursive: true })
  writeFileSync(dwarfPath, 'debug-info')

  const archivePath = path.join(root, 'symbols.tar.xz')
  const result = spawnSync('tar', ['-cJf', archivePath, '-C', payloadRoot, bundleName], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  return { archivePath, root }
}

function runDownloader(args) {
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: projectRoot,
    env: { PATH: process.env.PATH },
    encoding: 'utf8',
  })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}
