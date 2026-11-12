import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const radiusRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

function createFixture(context) {
  const root = mkdtempSync(path.join(tmpdir(), 'radius-native-header-test-'))
  context.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(path.join(root, 'scripts'))
  copyFileSync(path.join(radiusRoot, 'scripts', 'rebuild-native-addons.cjs'), path.join(root, 'scripts', 'rebuild-native-addons.cjs'))
  mkdirSync(path.join(root, 'scripts', 'lib'))
  copyFileSync(path.join(radiusRoot, 'scripts', 'lib', 'local-electron-headers.cjs'), path.join(root, 'scripts', 'lib', 'local-electron-headers.cjs'))
  copyFileSync(path.join(radiusRoot, 'scripts', 'lib', 'native-header-download.cjs'), path.join(root, 'scripts', 'lib', 'native-header-download.cjs'))
  copyFileSync(path.join(radiusRoot, 'scripts', 'lib', 'build-concurrency.cjs'), path.join(root, 'scripts', 'lib', 'build-concurrency.cjs'))
  copyFileSync(path.join(radiusRoot, 'scripts', 'lib', 'dev-build-lock.cjs'), path.join(root, 'scripts', 'lib', 'dev-build-lock.cjs'))
  // node-gyp is faked below, but the real header fingerprint reads its input.
  writeFileSync(path.join(root, 'headers.tar.gz'), 'fixture-header-archive')
  mkdirSync(path.join(root, 'node_modules', 'electron'), { recursive: true })
  writeFileSync(path.join(root, 'node_modules', 'electron', 'package.json'), JSON.stringify({
    version: '43.0.0-sandbox.1.0.16',
    electronUpstream: '43.0.0',
    releaseKitElectronMirror: 'https://example.invalid/electron',
  }))
  for (const name of ['first', 'second']) {
    mkdirSync(path.join(root, 'native', name), { recursive: true })
    writeFileSync(path.join(root, 'native', name, 'binding.gyp'), JSON.stringify({ targets: [{ target_name: name }] }))
  }
  mkdirSync(path.join(root, 'node_modules', '.bin'), { recursive: true })
  writeFileSync(path.join(root, 'node_modules', '.bin', 'node-gyp'), `#!/usr/bin/env node
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)
const option = (name) => args.find((argument) => argument.startsWith(name + '='))?.slice(name.length + 1)
fs.appendFileSync(process.env.NATIVE_HEADER_TEST_LOG, JSON.stringify(args) + '\\n')
if (args[0] === 'install') {
  assert.ok(option('--tarball'))
  assert.ok(option('--devdir'), 'header installation must use an isolated cache')
  if (process.env.NATIVE_HEADER_TEST_FAIL === 'install') process.exit(1)
  const include = path.join(option('--devdir'), '43.0.0', 'include', 'node')
  fs.mkdirSync(include, { recursive: true })
  fs.writeFileSync(path.join(include, 'common.gypi'), '{}')
} else {
  assert.equal(args[0], 'rebuild')
  assert.equal(option('--tarball'), undefined, 'parallel rebuilds must not re-extract headers')
  assert.ok(option('--nodedir'), 'parallel rebuilds must use the preinstalled headers')
  assert.equal(fs.readFileSync(path.join(option('--nodedir'), 'include', 'node', 'common.gypi'), 'utf8'), '{}')
  if (process.env.NATIVE_HEADER_TEST_FAIL === 'rebuild') process.exit(1)
  const addon = args[args.indexOf('--directory') + 1]
  const output = path.join(addon, 'build', 'Release')
  fs.mkdirSync(output, { recursive: true })
  fs.writeFileSync(path.join(output, path.basename(addon) + '.node'), 'fixture')
}
`, { mode: 0o755 })
  return root
}

async function runFixture(root, failure = '') {
  return await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'scripts', 'rebuild-native-addons.cjs')], {
      cwd: root,
      env: {
        ...process.env,
        RADIUS_ELECTRON_HEADERS_VERSION: '43.0.0',
        RADIUS_ELECTRON_HEADERS_TARBALL: path.join(root, 'headers.tar.gz'),
        RADIUS_FORCE_REBUILD_NATIVE: '1',
        NATIVE_HEADER_TEST_LOG: path.join(root, 'calls.jsonl'),
        NATIVE_HEADER_TEST_FAIL: failure,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const chunks = []
    child.stdout.on('data', (chunk) => chunks.push(chunk))
    child.stderr.on('data', (chunk) => chunks.push(chunk))
    child.on('error', reject)
    child.on('close', (status) => resolve({ status, output: Buffer.concat(chunks).toString('utf8') }))
  })
}

function readCalls(root) {
  return readFileSync(path.join(root, 'calls.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
}

function option(args, name) {
  return args.find((argument) => argument.startsWith(`${name}=`))?.slice(name.length + 1)
}

test('parallel native rebuilds reuse one isolated header installation per invocation', { skip: process.platform !== 'darwin' }, async (context) => {
  const roots = [createFixture(context), createFixture(context)]
  const results = await Promise.all(roots.map((root) => runFixture(root)))
  const cacheDirectories = []
  for (const [index, root] of roots.entries()) {
    assert.equal(results[index].status, 0, results[index].output)
    const calls = readCalls(root)
    assert.equal(calls.length, 3)
    assert.equal(calls[0][0], 'install')
    const cacheDirectory = option(calls[0], '--devdir')
    cacheDirectories.push(cacheDirectory)
    for (const rebuild of calls.slice(1)) {
      assert.equal(rebuild[0], 'rebuild')
      assert.equal(option(rebuild, '--tarball'), undefined)
      assert.equal(option(rebuild, '--nodedir'), path.join(cacheDirectory, '43.0.0'))
    }
    assert.equal(existsSync(cacheDirectory), false, 'temporary headers must be cleaned up')
  }
  assert.notEqual(cacheDirectories[0], cacheDirectories[1])
})

for (const failure of ['install', 'rebuild']) {
  test(`native header cache is cleaned after ${failure} failure`, { skip: process.platform !== 'darwin' }, async (context) => {
    const root = createFixture(context)
    const result = await runFixture(root, failure)
    assert.equal(result.status, 1, result.output)
    const calls = readCalls(root)
    assert.equal(calls.length, failure === 'install' ? 1 : 3)
    const cacheDirectory = option(calls[0], '--devdir')
    assert.ok(cacheDirectory)
    assert.equal(existsSync(cacheDirectory), false)
    for (const name of ['first', 'second']) {
      assert.equal(existsSync(path.join(root, 'native', name, 'build', '.radius-stamp.json')), false)
    }
  })
}
