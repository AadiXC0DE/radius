import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { guardAutomationSocket } from '../../src/main/features/automation/automation-socket-guard.ts'

test('a client that disconnects before its response is written does not raise an uncaught error', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'radius-automation-guard-'))
  const endpoint = join(directory, 'a.sock')
  const logged: string[] = []
  const accepted = new Promise<Socket>((resolve) => {
    const server = createServer((socket) => {
      guardAutomationSocket(socket, (message) => logged.push(message))
      resolve(socket)
      server.close()
    }).listen(endpoint)
  })
  const client = connect(endpoint)
  const socket = await accepted
  try {
    // The client gives up on its request and closes the connection, as a
    // runner does when a request outlives its deadline.
    client.destroy()
    await new Promise((resolve) => socket.once('close', resolve))
    // The write of the late response fails like this. Without a listener the
    // emit throws, and in the app that ended the main process.
    assert.doesNotThrow(() => socket.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })))
    assert.match(logged.at(-1) ?? '', /client connection failed \(EPIPE\)/)
    assert.equal(socket.destroyed, true)
  } finally {
    client.destroy()
    socket.destroy()
    rmSync(directory, { recursive: true, force: true })
  }
})
