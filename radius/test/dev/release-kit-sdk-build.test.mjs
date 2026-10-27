import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

test('release builds recompile workspace SDK even when older dist files exist', () => {
  const calls = []
  const exit = Symbol('exit')
  let status
  const script = path.resolve(__dirname, '../../scripts/build-release-kit-sdk.cjs')
  try {
    vm.runInNewContext(readFileSync(script, 'utf8'), {
      __dirname: path.dirname(script), console: { log() {}, error() {} },
      process: { env: {}, exit(code) { status = code; throw exit } },
      require(name) {
        if (name === 'node:path') return path
        if (name === 'node:fs') return { existsSync: () => true }
        if (name === 'node:child_process') return { spawnSync: (...args) => { calls.push(args); return { status: 0 } } }
        throw new Error(`Unexpected dependency ${name}`)
      },
    })
  } catch (error) { if (error !== exit) throw error }
  assert.equal(status, 0)
  assert.equal(calls.length, 1, 'Existing dist does not prove it matches the current SDK source')
  assert.equal(calls[0][0], 'pnpm')
  assert.deepEqual(Array.from(calls[0][1]), ['build:sdk'])
})

test('predev SDK cache includes its actual TypeScript source and compiler configuration', () => {
  const source = readFileSync(path.resolve(__dirname, '../../scripts/prepare-dev-runtime.mjs'), 'utf8')
  const task = source.slice(source.indexOf('function prepareReleaseKitSdk()'), source.indexOf('\nfunction main()'))
  assert.match(task, /path\.join\(releaseKitRoot, 'packages', 'desktop-updates', 'src'\)/)
  assert.match(task, /path\.join\(cliRoot, 'tsconfig\.sdk\.json'\)/)
})
