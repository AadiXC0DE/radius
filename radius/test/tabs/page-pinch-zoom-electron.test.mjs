import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import console from 'node:console'
import { mkdtemp, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import test from 'node:test'
import { setTimeout, clearTimeout } from 'node:timers'

test('native browser pages support trackpad pinch without zooming the shell', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 90_000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radius-pinch-zoom-'))
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
  await esbuild.build({
    entryPoints: [resolve(import.meta.dirname, '../../src/shared/page-zoom.ts')],
    bundle: true, platform: 'browser', format: 'iife', globalName: 'radiusPageZoom',
    outfile: join(dir, 'page-zoom.js'),
  })
  const env = { ...process.env, RADIUS_PINCH_ZOOM_OUTPUT: dir }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(env.RADIUS_ELECTRON_EXEC_PATH, [
    join(import.meta.dirname, 'fixtures/page-pinch-zoom.cjs'),
    '--use-mock-keychain', '--disable-background-networking',
  ], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', data => { output += data })
  child.stderr.on('data', data => { output += data })
  const timer = setTimeout(() => child.kill('SIGKILL'), 75_000)
  let code
  try {
    code = await new Promise((resolve, reject) => {
      child.once('exit', resolve)
      child.once('error', reject)
    })
  } finally { clearTimeout(timer) }
  console.log(`Pinch zoom evidence: ${dir}`)
  const report = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8').catch(() => {
    throw new Error(`No pinch zoom report: ${output.slice(-6000)}`)
  }))
  assert.equal(code, 0, JSON.stringify(report))
  assert.equal(report.passed, true)
  console.log(report.cases.join('\n'))
})
