import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import console from 'node:console'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import test from 'node:test'
import { clearTimeout, setTimeout } from 'node:timers'

test('pinned favicon pixels survive a process restart without activating dormant pins', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH,
  timeout: 60_000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const dir = process.env.RADIUS_FAVICON_RESTORE_RUN_DIR || await mkdtemp(join(tmpdir(), 'radius-pinned-favicons-'))
  await mkdir(dir, { recursive: true })
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
  await esbuild.build({ absWorkingDir: radius, bundle: true, platform: 'browser', format: 'iife',
    globalName: 'faviconRestore', tsconfig: 'tsconfig.web.json', outfile: join(dir, 'renderer.js'),
    loader: { '.svg': 'dataurl', '.png': 'dataurl' },
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"test"' },
    entryPoints: [join(import.meta.dirname, 'fixtures/restored-pinned-favicons-renderer.ts')],
  })
  for (const phase of ['seed', 'restore']) {
    const env = { ...process.env, RADIUS_FAVICON_RESTORE_RUN_DIR: dir,
      RADIUS_FAVICON_RESTORE_PHASE: phase, BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION: '1',
      ELECTRON_EARLY_REGISTER_SCHEMES: '[{"scheme":"radius","privileges":{"standard":true,"secure":true}}]' }
    delete env.ELECTRON_RUN_AS_NODE
    const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [
      join(import.meta.dirname, 'fixtures/restored-pinned-favicons-electron.cjs'),
      '--use-mock-keychain', '--disable-background-networking',
    ], { cwd: radius, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => { output += chunk })
    const timer = setTimeout(() => child.kill('SIGKILL'), 25_000)
    let code
    try { code = await new Promise((done, fail) => { child.once('error', fail); child.once('exit', done) }) }
    finally { clearTimeout(timer) }
    await writeFile(join(dir, `${phase}.log`), output)
    assert.equal(code, 0, `Evidence: ${dir}\n${output.slice(-5000)}`)
  }
  const result = JSON.parse(await readFile(join(dir, 'restore.json'), 'utf8'))
  assert.equal(result.hydrationNetworkRequests, 0)
  assert.equal(result.windowsShown, 0)
  assert.equal(result.runs.length, 2)
  for (const run of result.runs) {
    assert.deepEqual(run.iconPresent, [true, true, false, false])
    assert.equal(run.distinctPinnedImages, true)
    assert.equal(run.sameNativeTopology, true)
    assert.equal(run.warmCalls, 1)
    assert.equal(run.selectedRestoredPins, false)
    assert.equal(run.dormantPinsPreserved, true)
  }
  console.log(`Pinned favicon restart evidence: ${dir}`)
})
