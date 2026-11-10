// Test-only process/RESP plumbing. No production credentials or shared database.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { connect } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { setTimeout, clearTimeout } from 'node:timers'
import { Buffer } from 'node:buffer'

export function redisCommand(socketPath, command) {
  return new Promise((resolve, reject) => {
    const socket = connect(socketPath)
    let data = Buffer.alloc(0), settled = false
    const finish = (error, value) => { if (settled) return; settled = true; socket.destroy(); if (error) reject(error); else resolve(value) }
    socket.setTimeout(5000, () => finish(new Error('Local database command timed out')))
    socket.on('error', error => finish(error))
    socket.on('close', () => { if (!settled) finish(new Error('Database closed the connection')) })
    socket.on('connect', () => socket.write(Buffer.concat([
      Buffer.from(`*${command.length}\r\n`),
      ...command.flatMap(value => { const b = Buffer.from(String(value)); return [Buffer.from(`$${b.length}\r\n`), b, Buffer.from('\r\n')] }),
    ])))
    function parse(offset) {
      const end = data.indexOf('\r\n', offset)
      if (end < 0) return null
      const type = String.fromCharCode(data[offset]), body = data.toString('utf8', offset + 1, end)
      let next = end + 2
      if (type === '-') throw new Error(body)
      if (type === '+') return [body, next]
      if (type === ':') return [Number(body), next]
      const length = Number(body)
      if (length === -1) return [null, next]
      if (type === '$') return data.length < next + length + 2 ? null : [data.toString('utf8', next, next + length), next + length + 2]
      assert.equal(type, '*')
      const values = []
      for (let i = 0; i < length; i++) { const item = parse(next); if (!item) return null; values.push(item[0]); next = item[1] }
      return [values, next]
    }
    socket.on('data', chunk => {
      data = Buffer.concat([data, chunk])
      try { const result = parse(0); if (result) finish(null, result[0]) } catch (error) { finish(error) }
    })
  })
}

export async function waitFor(check, message, timeout = 10000) {
  const until = Date.now() + timeout
  while (Date.now() < until) { if (await check()) return; await delay(50) }
  throw new Error(message)
}

export function launch(executable, args, env) {
  const child = spawn(executable, args, { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
  let output = '', next = 0
  const pending = new Map()
  child.stdout.on('data', chunk => { output = (output + chunk).slice(-12000) })
  child.stderr.on('data', chunk => { output = (output + chunk).slice(-12000) })
  const rejectAll = error => { for (const entry of pending.values()) entry.reject(error); pending.clear() }
  child.on('error', rejectAll)
  child.on('exit', code => rejectAll(new Error(`Fixture exited (${code}): ${output}`)))
  child.on('message', message => {
    const entry = pending.get(message.id)
    if (!entry) return
    pending.delete(message.id)
    if (message.error) entry.reject(new Error(`${message.error}\n${output}`)); else entry.resolve(message.result)
  })
  return {
    child,
    output: () => output,
    async call(command, args = {}) {
      assert.equal(child.exitCode, null, output)
      const id = ++next
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Timed out: ${command}\n${output}`)) }, 30000)
        pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value) }, reject: error => { clearTimeout(timer); reject(error) } })
        child.send({ id, command, args })
      })
    },
    async stop() {
      if (child.exitCode !== null || child.signalCode) return
      const exited = new Promise(resolve => child.once('exit', resolve))
      child.kill('SIGTERM')
      const timer = setTimeout(() => child.kill('SIGKILL'), 5000)
      await exited
      clearTimeout(timer)
    },
  }
}
