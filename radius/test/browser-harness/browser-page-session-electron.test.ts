import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import test from 'node:test'

test('Electron page-session teardown never reads a destroyed zoom controller', {
  skip: process.platform !== 'darwin' || !process.env.RADIUS_ELECTRON_EXEC_PATH,
  timeout: 120_000,
}, async (t) => {
  const radius = resolve(import.meta.dirname, '../..')
  const output = await mkdtemp(join(tmpdir(), 'radius-page-session-teardown-'))
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
  const runtime = join(output, 'runtime.cjs')
  await esbuild.build({
    absWorkingDir: radius, bundle: true, platform: 'node', format: 'cjs',
    external: ['electron'], tsconfig: 'tsconfig.test.json', outfile: runtime,
    entryPoints: [join(import.meta.dirname, 'fixtures/page-session-teardown.ts')],
  })
  for (const mode of ['destroy', 'quit', 'explicit-detach', 'reattach']) {
    await t.test(mode, async () => {
      const env = { ...process.env, RADIUS_TEARDOWN_OUTPUT: output, RADIUS_TEARDOWN_MODE: mode }
      delete env.ELECTRON_RUN_AS_NODE
      const child = spawnSync(resolve(process.env.RADIUS_ELECTRON_EXEC_PATH!), [runtime,
        '--use-mock-keychain', '--disable-background-networking'], {
        cwd: radius, env, encoding: 'utf8', timeout: 25_000, killSignal: 'SIGKILL',
      })
      const logPath = join(output, `${mode}.log`)
      await writeFile(logPath, `${child.stdout ?? ''}${child.stderr ?? ''}`)
      assert.equal(child.error, undefined, `Electron launch failed; see ${logPath}`)
      assert.equal(child.status, 0, `Electron exited with ${child.signal ?? child.status}; see ${logPath}`)
      const result = JSON.parse(await readFile(join(output, `${mode}.json`), 'utf8'))
      assert.equal(result.passed, true, result.error)
      assert.equal(result.zoomReadsDuringClose, 0)
      assert.equal(result.destroyed, true)
      assert.ok(result.gapNotifications > 0)
      t.diagnostic(`${mode}: Electron ${result.electron}; evidence ${output}`)
    })
  }
})
