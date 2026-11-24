import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import console from 'node:console'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'
import test from 'node:test'
import ts from 'typescript'

test('real WebContents release terminal subscriptions and closed-page caches', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH,
  timeout: 45_000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const runDir = await mkdtemp(join(tmpdir(), 'radius-listener-lifecycle-'))
  const require = createRequire(import.meta.url)
  const esbuild = require(require.resolve('esbuild', { paths: [require.resolve('tsx')] }))
  // Bundle production code. Only the cache-size probe is test instrumentation;
  // no lifecycle callbacks are replaced or simulated in the Electron fixture.
  await esbuild.build({
    stdin: {
      contents: [
        "export * from './src/main/lib/terminal/terminal-event-subscribers.ts'",
        "export * from './src/main/features/browser-harness/page-session/browser-page-session.ts'",
        "export * from './src/main/features/browser-harness/session/web-contents-tracker.ts'",
      ].join('\n'),
      resolveDir: radius,
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    // Main-process path aliases (@shared/...); stdin has no tsconfig of its own.
    tsconfig: join(radius, 'tsconfig.node.json'),
    external: ['electron'],
    outfile: join(runDir, 'lifecycle.cjs'),
    plugins: [{
      name: 'inspect-retained-pages',
      setup(build) {
        build.onLoad({ filter: /web-contents-tracker\.ts$/ }, async ({ path }) => ({
          contents: `${await readFile(path, 'utf8')}\nexport const retainedPageCount = () => trackedWebContents.size`,
          loader: 'ts',
        }))
      },
    }],
  })
  // Include the real terminal IPC helper and broadcast bodies without starting
  // PTYs or importing unrelated project/agent services.
  const terminalSource = await readFile(join(radius, 'src/main/lib/terminal/terminal-session.ts'), 'utf8')
  // Subscriber publish (formerly `broadcast`) through subscribe/unsubscribe;
  // the per-target data batcher after them needs session constants, so stop there.
  const start = terminalSource.indexOf('function publishToTerminalSubscribers<T>')
  const end = terminalSource.indexOf('export function publishTerminalDataToSubscriber', start)
  assert(start >= 0 && end > start, 'terminal-session.ts subscriber helpers moved')
  const terminalCode = terminalSource.slice(start, end).replaceAll('export ', '')
  await writeFile(join(runDir, 'terminal-api.cjs'), ts.transpileModule([
    "const { BrowserWindow, webContents } = require('electron')",
    "const { TerminalEventSubscribers } = require('./lifecycle.cjs')",
    'const terminalEventSubscribers = new TerminalEventSubscribers()',
    terminalCode,
    'module.exports = { subscribeTerminalEvent, unsubscribeTerminalEvent, broadcast: publishToTerminalSubscribers, terminalEventSubscribers }',
  ].join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)
  const env = { ...process.env, RADIUS_LISTENER_TEST_DIR: runDir }
  delete env.ELECTRON_RUN_AS_NODE
  env.ELECTRON_EARLY_REGISTER_SCHEMES = JSON.stringify([
    { scheme: 'radius', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  ])
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [
    join(import.meta.dirname, 'fixtures/terminal-subscription-lifecycle-electron.mjs'), '--use-mock-keychain',
  ], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM') }, 35_000)
  let status
  try {
    status = await new Promise((resolveExit, reject) => {
      child.once('error', reject)
      child.once('exit', resolveExit)
    })
  } finally {
    clearTimeout(timer)
  }
  await writeFile(join(runDir, 'electron.log'), output)
  assert.equal(timedOut, false, `${runDir}\nTimed out:\n${output.slice(-3000)}`)
  assert.equal(status, 0, `${runDir}\n${output.slice(-3000)}`)
  const result = JSON.parse(await readFile(join(runDir, 'result.json'), 'utf8'))
  assert.equal(result.passed, true)
  assert.equal(result.warningCount, 0)
  console.log(JSON.stringify({ runDir, ...result }))
})
