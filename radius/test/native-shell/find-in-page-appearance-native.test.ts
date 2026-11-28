import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

test('Find native chrome: Swift and legacy views retain appearance, controls and backing scale', {
  skip: process.platform !== 'darwin', timeout: 600_000,
}, () => {
  const root = resolve(import.meta.dirname, '../..')
  const scratch = process.env.RADIUS_FIND_TEST_SCRATCH || mkdtempSync(join(tmpdir(), 'radius-find-native-'))
  const cache = join(homedir(), 'Library/Caches/node-gyp')
  const headers = [process.env.RADIUS_NODE_HEADERS,
    resolve(process.execPath, '../../include/node'),
    ...(existsSync(cache) ? readdirSync(cache).map(version => join(cache, version, 'include/node')) : []),
  ].find(path => path && existsSync(join(path, 'node_api.h')))
  assert(headers, 'RADIUS_NODE_HEADERS must contain node_api.h')
  const run = (command: string, args: string[]) => {
    const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', timeout: 580_000, maxBuffer: 20 * 1024 * 1024 })
    assert.equal(result.status, 0, `${command}: ${result.error || ''}\n${result.stdout}\n${result.stderr}`)
    process.stdout.write(result.stdout)
  }
  try {
    run('xcrun', ['swift', 'test', '--package-path', 'native/macos-native-browser-shell/src/swift',
      // Debug: the same six XCTest cases pass, and the package compiles in ~35 s
      // instead of ~2.5 min with whole-module release optimization (this one
      // test held the macOS CI job for over three minutes).
      '--scratch-path', scratch, '--configuration', 'debug',
      '--filter', 'RadiusNativeFindInPageTests'])
    const binary = join(scratch, 'legacy-appearance')
    run('clang++', ['-std=c++20', '-fobjc-arc', '-DNAPI_VERSION=8', '-I', headers,
      '-framework', 'AppKit', '-framework', 'QuartzCore', '-Wl,-undefined,dynamic_lookup',
      'native/macos-find-in-page/test/appearance-test.mm', '-o', binary])
    run(binary, [])
  } finally {
    if (!process.env.RADIUS_FIND_TEST_SCRATCH) rmSync(scratch, { recursive: true, force: true })
  }
})
