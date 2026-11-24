import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { electronBinarySkipReason } from '../helpers/electron-binary'

const require = createRequire(import.meta.url)
const { buildSync } = createRequire(require.resolve('tsx/package.json'))('esbuild') as {
  buildSync(options: Record<string, unknown>): void
}
for (const disableSdkDrain of [false, true]) {
  test(disableSdkDrain ? 'normal quit delivery fails when the SDK quit integration is removed'
    : 'real Electron SDK drains the final normal-quit logs without an explicit application flush',
  { skip: electronBinarySkipReason(), timeout: 25_000 }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'radius-quit-sentry-'))
    try {
      const sentryMain = require.resolve('@sentry/electron/main')
      buildSync({ entryPoints: ['test/windows/fixtures/quit-sentry-electron.ts'], outfile: join(dir, 'main.cjs'),
        bundle: true, platform: 'node', format: 'cjs', alias: { '@sentry/electron/main': sentryMain },
        external: ['electron', sentryMain] })
      const env: NodeJS.ProcessEnv = { ...process.env, RADIUS_QUIT_TEST_DIR: dir, RADIUS_QUIT_TEST_DISABLE_SDK_DRAIN: String(Number(disableSdkDrain)) }
      delete env.ELECTRON_RUN_AS_NODE
      delete env.ELECTRON_EARLY_REGISTER_SCHEMES
      const child = spawnSync(require('electron'), [join(dir, 'main.cjs'), '--use-mock-keychain', '--disable-background-networking'],
        { cwd: process.cwd(), env, encoding: 'utf8', timeout: 20_000 })
      assert.equal(child.status, disableSdkDrain ? 1 : 0, child.stdout + child.stderr)
      const result = JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8'))
      if (disableSdkDrain) {
        assert.equal(result.passed, false)
        assert.match(result.error, /Electron SDK did not drain the transport before quit/)
      } else {
        assert.equal(result.passed, true)
        assert.equal(result.explicitFlushes, 0)
        assert(result.transportFlushes > 0)
        assert(result.deliveredLogs > 0)
      }
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
}
