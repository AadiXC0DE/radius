import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { buildConcurrency, mapLimited } from '../../scripts/lib/build-concurrency.cjs'
import { runCachedTask } from '../../scripts/lib/predev-task-cache.mjs'

const waitForDevBackendUrl = new URL('../../scripts/wait-for-dev-backend.mjs', import.meta.url)
const hasWaitForDevBackend = existsSync(waitForDevBackendUrl)
const { waitForDevBackend } = hasWaitForDevBackend
  ? await import(waitForDevBackendUrl.href)
  : { waitForDevBackend: null }

test('build queue overlaps independent work, respects the limit, and drains work on failure', async () => {
  let active = 0
  let peak = 0
  const output = await mapLimited([1, 2, 3, 4], 2, async number => {
    active++
    peak = Math.max(peak, active)
    await delay(5)
    active--
    return number * 2
  })
  assert.equal(peak, 2)
  assert.deepEqual(output, [2, 4, 6, 8])
  let drained = false
  const started = []
  await assert.rejects(mapLimited([1, 2, 3], 2, async number => {
    started.push(number)
    if (number === 1) throw Error('compiler failed')
    await delay(10)
    drained = true
  }), /compiler failed/)
  assert.ok(drained)
  assert.deepEqual(started, [1, 2])
  for (const value of ['0', '-1', 'no', '1.5']) assert.throws(() => buildConcurrency(value))
})

test('async predev cache stamps only completed successful work', async t => {
  const root = mkdtempSync(path.join(tmpdir(), 'radius-async-predev-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const input = path.join(root, 'input')
  const output = path.join(root, 'output')
  const stampPath = path.join(root, 'stamp.json')
  writeFileSync(input, 'source')
  const options = { name: 'async-fixture', stampPath, inputs: [input], outputs: [output] }
  let finish
  const run = runCachedTask({ ...options, run: async () => {
    await new Promise(resolve => { finish = resolve })
    writeFileSync(output, 'compiled')
  } })
  assert.equal(existsSync(stampPath), false)
  finish()
  assert.equal(await run, 'built')
  assert.equal(await runCachedTask({ ...options, run: () => assert.fail('must skip') }), 'skipped')
  await assert.rejects(runCachedTask({ ...options, force: true, run: async () => {
    writeFileSync(output, 'partial output')
    throw Error('compiler failed')
  } }), /compiler failed/)
  assert.equal(existsSync(stampPath), false)
})

async function serverFor(t, handler) {
  const server = createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  return `http://127.0.0.1:${server.address().port}`
}

test('backend readiness retries a slow existing server and checks its Radius identity', { skip: !hasWaitForDevBackend && 'wait-for-dev-backend.mjs is monorepo-only' }, async t => {
  let requests = 0
  const url = await serverFor(t, (_req, res) => {
    requests++
    res.end(JSON.stringify(requests < 3 ? { status: 'ok', endpoint: '/wrong-service' }
      : { status: 'ok', endpoint: '/api/anthropic/v1/messages' }))
  })
  const result = await waitForDevBackend(url, { timeoutMs: 1000, intervalMs: 5 })
  assert.equal(result.attempts, 3)
})

test('backend deadline covers hung responses, and preparation can cancel the wait', { skip: !hasWaitForDevBackend && 'wait-for-dev-backend.mjs is monorepo-only' }, async t => {
  const url = await serverFor(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.write('{')
  })
  const start = performance.now()
  await assert.rejects(waitForDevBackend(url, {
    timeoutMs: 100, requestTimeoutMs: 25, intervalMs: 5,
  }), /within 100ms/)
  assert.ok(performance.now() - start < 500)
  const controller = new AbortController()
  const waiting = waitForDevBackend(url, { signal: controller.signal })
  controller.abort(new Error('preparation failed'))
  await assert.rejects(waiting, /preparation failed/)
})

test('backend timeout identifies an unrelated HTTP server instead of hiding its 404', { skip: !hasWaitForDevBackend && 'wait-for-dev-backend.mjs is monorepo-only' }, async t => {
  const url = await serverFor(t, (_req, res) => {
    res.writeHead(404)
    res.end('not a Radius backend')
  })
  await assert.rejects(waitForDevBackend(url, { timeoutMs: 100, intervalMs: 5 }),
    /last failure: HTTP 404 without the Radius health response/)
})
