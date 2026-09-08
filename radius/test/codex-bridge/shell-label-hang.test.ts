import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import test, { after } from 'node:test'

import { shellSearchRegressions } from '../../../packages/chat-core/src/__tests__/fixtures/shell-search-regressions.mts'

const worker = fileURLToPath(new URL('./fixtures/shell-label-worker.ts', import.meta.url))
const tsconfig = fileURLToPath(new URL('../../tsconfig.test.json', import.meta.url))
const { build } = createRequire(import.meta.resolve('vite'))('esbuild')
let uiWorker: Promise<string> | undefined
let uiWorkerDir: string | undefined

// The production view is a browser bundle; bundle it for this isolated Node
// render too. Stub only the unrelated Claude logo, as the existing view tests
// do, to avoid loading its browser-only icon-library dependencies.
function bundledUiWorker(): Promise<string> {
  return uiWorker ??= (async () => {
    uiWorkerDir = await mkdtemp(join(tmpdir(), 'shell-label-ui-'))
    const outfile = join(uiWorkerDir, 'worker.cjs')
    await build({
      entryPoints: [worker], outfile, bundle: true, platform: 'node', format: 'cjs', tsconfig,
      logLevel: 'silent',
      plugins: [{
        name: 'claude-logo-test-stub',
        setup(build: {
          onResolve(options: { filter: RegExp }, callback: () => { path: string; namespace?: string }): void
          onLoad(options: { filter: RegExp; namespace: string }, callback: () => { contents: string }): void
        }) {
          build.onResolve({ filter: /^react$/ }, () => ({ path: fileURLToPath(import.meta.resolve('react')) }))
          build.onResolve({ filter: /^@lobehub\/icons$/ }, () => ({ path: 'claude-logo', namespace: 'test-stub' }))
          build.onLoad({ filter: /.*/, namespace: 'test-stub' }, () => ({ contents: 'export const Claude = () => null' }))
        },
      }],
    })
    return outfile
  })()
}

after(async () => { if (uiWorkerDir) await rm(uiWorkerDir, { recursive: true, force: true }) })

// node:test/Vitest timeouts cannot interrupt synchronous regex backtracking
// on their own event loop. Kill only this isolated test process on timeout.
async function runLabelWorker(mode: 'extract' | 'codex' | 'ui', command: string): Promise<any> {
  const workerPath = mode === 'ui' ? await bundledUiWorker() : worker
  return new Promise((resolve, reject) => {
    const child = fork(workerPath, [mode], {
      execArgv: mode === 'ui' ? [] : ['--import', import.meta.resolve('tsx')],
      env: { ...process.env, TSX_TSCONFIG_PATH: tsconfig },
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    })
    let diagnostics = ''
    let reply: unknown
    let failure: Error | undefined
    let timer = setTimeout(() => abort(new Error(`${mode}: worker did not initialize`)), 20_000)
    const abort = (error: Error) => {
      failure = error
      child.kill('SIGKILL')
    }
    child.stderr?.on('data', (data) => { diagnostics = (diagnostics + data.toString()).slice(-4000) })
    child.on('error', (error) => { clearTimeout(timer); reject(error) })
    child.on('message', (message: any) => {
      if (message.ready) {
        clearTimeout(timer)
        timer = setTimeout(() => abort(new Error(`${mode}: synchronous shell labeling blocked event delivery for more than 1000 ms`)), 1000)
        child.send({ command })
      } else {
        clearTimeout(timer)
        reply = message.result
      }
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (failure) reject(failure)
      else if (code !== 0 || reply === undefined) reject(new Error(`${mode}: worker exited ${code}: ${diagnostics}`))
      else resolve(reply)
    })
  })
}

for (const fixture of shellSearchRegressions) {
  test(`shell extraction stays responsive: ${fixture.name}`, async () => {
    const result = await runLabelWorker('extract', fixture.command)
    assert.equal(result.query, fixture.query)
    if (fixture.kind === 'command') assert.match(result.summary, /^Running /)
  })

  test(`Codex start/output/completion and the next turn survive: ${fixture.name}`, async () => {
    const { events, next } = await runLabelWorker('codex', fixture.command)
    assert.deepEqual(events.map((event: any) => event.kind), ['tool.started', 'tool.output.delta', 'tool.completed'])
    for (const event of events) {
      assert.equal(event.payload.toolId, 'call-1')
      assert.equal(event.payload.tool.kind, fixture.kind === 'search' ? 'grep' : 'terminal')
      assert.match(event.payload.label, fixture.kind === 'search' ? /^Search/ : /^(Running|Ran) /)
    }
    assert.equal(events[1].payload.text, 'matching output')
    assert.equal(events[2].payload.result.success.stdout, 'matching output')
    assert.equal(events[2].status, 'completed')
    assert.equal(next[0].payload.toolId, 'call-2')
    assert.equal(next[0].kind, 'tool.started')
  })
}

for (const fixture of shellSearchRegressions.filter((item) => item.kind === 'search')) {
  test(`shared React tool rendering stays responsive: ${fixture.name}`, async () => {
    const { html } = await runLabelWorker('ui', fixture.command)
    assert.match(html, /needle/)
    assert.doesNotMatch(html, /Searching for .*import sys/)
  })
}
