import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import test from 'node:test'
import { listenersForPort, ownedBackendPid, selectDevSlot } from '../../scripts/dev-ports.mjs'

const own = { pid: 100, cwd: '/repo/website', owned: true }
const foreign = { pid: 200, cwd: '/other-project', owned: false }
const inspect = entries => port => entries[port] || []

test('selects a free pair past foreign backend and occupied Vite ports', () => {
  assert.equal(selectDevSlot(0, '/repo/website', inspect({
    3000: [foreign], 5190: [foreign],
  })), 2)
  assert.equal(selectDevSlot(7, '/repo/website', inspect({})), 7)
})

test('can reuse this checkout backend, but never a mixed IPv4/IPv6 port', () => {
  assert.equal(selectDevSlot(0, '/repo/website', inspect({ 3000: [own] })), 0)
  assert.equal(selectDevSlot(0, '/repo/website', inspect({ 3000: [own, foreign] })), 1)
  assert.equal(ownedBackendPid(3000, '/repo/website', inspect({ 3000: [own] })), own.pid)
  assert.throws(() => ownedBackendPid(3000, '/repo/website', inspect({ 3000: [own, foreign] })),
    /another service: pid 200 \(\/other-project\)/)
})

test('port search is bounded and rejects invalid slots', () => {
  assert.throws(() => selectDevSlot(0, '/repo/website', () => [foreign]), /No free dev port pair/)
  for (const slot of [-1, 0.5, NaN, 6001]) assert.throws(() => selectDevSlot(slot), /Invalid dev SLOT/)
})

test('discovers an actual IPv4 listener without claiming another process as Next', async t => {
  const server = createServer()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const listeners = listenersForPort(server.address().port, process.cwd())
  assert.ok(listeners.some(listener => listener.pid === process.pid))
  assert.ok(listeners.every(listener => !listener.owned))
})
