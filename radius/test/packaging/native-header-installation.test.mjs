import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const appRoot = fileURLToPath(new URL('../..', import.meta.url))

test('parallel addon builds consume one private header install without re-extracting tarballs', {
  skip: process.platform !== 'darwin',
}, t => {
  const root = mkdtempSync(path.join(tmpdir(), 'radius-header-install-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(path.join(root, 'scripts/lib'), { recursive: true })
  for (const file of ['rebuild-native-addons.cjs', 'lib/local-electron-headers.cjs', 'lib/native-header-download.cjs', 'lib/build-concurrency.cjs', 'lib/dev-build-lock.cjs']) {
    cpSync(path.join(appRoot, 'scripts', file), path.join(root, 'scripts', file))
  }
  mkdirSync(path.join(root, 'node_modules/electron'), { recursive: true })
  writeFileSync(path.join(root, 'node_modules/electron/package.json'), JSON.stringify({
    version: '44.2.0-sandbox.1.0.16', electronUpstream: '44.2.0',
    releaseKitElectronMirror: 'file:///unused-test-mirror',
  }))
  mkdirSync(path.join(root, 'node_modules/.bin'), { recursive: true })
  const log = path.join(root, 'gyp.log')
  writeFileSync(path.join(root, 'headers.tar.gz'), 'test headers')
  writeFileSync(path.join(root, 'node_modules/.bin/node-gyp'), `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const option = name => args.find(arg => arg.startsWith(name + '='))?.slice(name.length + 1);
fs.appendFileSync(process.env.RADIUS_TEST_GYP_LOG, JSON.stringify(args) + '\\n');
if (args[0] === 'install') {
  const devdir = option('--devdir');
  if (!devdir) throw new Error('header installation must not mutate the shared node-gyp cache');
  const dir = path.join(devdir, option('--target'), 'include/node');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'common.gypi'), 'complete');
} else {
  if (process.env.RADIUS_TEST_GYP_FAIL_BUILD === '1') throw new Error('test compiler failure');
  if (option('--tarball')) throw new Error('parallel rebuild would re-extract shared headers');
  const nodedir = option('--nodedir');
  if (!nodedir) throw new Error('parallel rebuild must use preinstalled headers');
  if (fs.readFileSync(path.join(nodedir, 'include/node/common.gypi'), 'utf8') !== 'complete') {
    throw new Error('incomplete headers');
  }
  const addon = args[args.indexOf('--directory') + 1];
  const out = path.join(addon, 'build/Release');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'fixture.node'), 'fixture');
}
`, { mode: 0o755 })
  for (const addon of ['one', 'two']) {
    const dir = path.join(root, 'native', addon)
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, 'binding.gyp'), "{'targets':[{'target_name':'fixture'}]}")
  }
  const installs = []
  for (let run = 0; run < 2; run++) {
    const result = spawnSync(process.execPath, [path.join(root, 'scripts/rebuild-native-addons.cjs')], {
      encoding: 'utf8',
      env: {
        ...process.env, RADIUS_FORCE_REBUILD_NATIVE: '1',
        RADIUS_ELECTRON_HEADERS_VERSION: '44.2.0',
        RADIUS_ELECTRON_HEADERS_TARBALL: path.join(root, 'headers.tar.gz'),
        RADIUS_TEST_GYP_LOG: log,
      },
    })
    assert.equal(result.status, 0, result.stdout + result.stderr)
    const calls = readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse).slice(run * 3)
    assert.equal(calls.length, 3)
    assert.equal(calls[0][0], 'install')
    const devdir = calls[0].find(arg => arg.startsWith('--devdir=')).slice('--devdir='.length)
    installs.push(devdir)
    for (const args of calls.slice(1)) {
      assert.equal(args[0], 'rebuild')
      assert.ok(args.includes('--nodedir=' + path.join(devdir, '44.2.0')))
      assert.ok(!args.some(arg => arg.startsWith('--tarball=')))
    }
    assert.equal(existsSync(devdir), false, 'temporary headers must be cleaned after all compilers exit')
  }
  assert.notEqual(installs[0], installs[1], 'concurrent invocations must not share a writable header directory')
  const failed = spawnSync(process.execPath, [path.join(root, 'scripts/rebuild-native-addons.cjs')], {
    encoding: 'utf8',
    env: {
      ...process.env, RADIUS_FORCE_REBUILD_NATIVE: '1',
      RADIUS_ELECTRON_HEADERS_VERSION: '44.2.0',
      RADIUS_ELECTRON_HEADERS_TARBALL: path.join(root, 'headers.tar.gz'),
      RADIUS_TEST_GYP_LOG: log, RADIUS_TEST_GYP_FAIL_BUILD: '1',
    },
  })
  assert.notEqual(failed.status, 0)
  const failedInstall = readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse)[6]
  const failedDevdir = failedInstall.find(arg => arg.startsWith('--devdir=')).slice('--devdir='.length)
  assert.equal(existsSync(failedDevdir), false, 'failed compilers must not leak their private headers')
})
