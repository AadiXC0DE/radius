// Synthetic stdio server: no Codex home, credentials, or model requests.
import { setTimeout as delay } from 'node:timers/promises'
import process from 'node:process'
import { Buffer } from 'node:buffer'

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
let duplexId
let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  input += chunk
  let end
  while ((end = input.indexOf('\n')) !== -1) {
    const line = input.slice(0, end)
    input = input.slice(end + 1)
    void handle(JSON.parse(line))
  }
})

async function handle(message) {
  const { id, method, params } = message
  if (id === 'server-request') {
    send({ id: duplexId, result: message.result })
    return
  }
  if (id === undefined) return
  if (process.env.TRANSPORT_FIXTURE_STALL === method || method === 'wait') {
    send({ method: 'fixture/waiting', params: { method } })
    return
  }
  switch (method) {
    case 'fixture/notify':
      send(params)
      send({ id, result: {} })
      return
    case 'thread/read':
      send({ id, result: { thread: { id: params.threadId, parentThreadId: 'parent', turns: [{
        id: 'child-turn', status: 'completed', items: [{ id: 'answer', type: 'agentMessage', text: 'FALLBACK_CHILD_OUTPUT', phase: 'final_answer' }],
      }] } } })
      return
    case 'echo':
      process.stdout.write(`${JSON.stringify({ id, result: params })}\r\n`)
      return
    case 'chunked':
      for (const byte of Buffer.from(`${JSON.stringify({ id, result: params })}\n`)) {
        process.stdout.write(Buffer.from([byte]))
        await delay(2)
      }
      return
    case 'duplex':
      duplexId = id
      process.stdout.write([
        JSON.stringify({ method: 'fixture/progress', params }),
        JSON.stringify({ id: 'server-request', method: 'fixture/approval', params }),
        '',
      ].join('\n'))
      return
    case 'malformed':
      process.stdout.write('private-conversation-content: invalid JSON\n')
      return
    case 'invalid-envelope':
      process.stdout.write(`${params}\n`)
      return
    case 'partial-eof':
      process.stdout.end('{"id":')
      return
    case 'eof':
      process.stdout.end()
      return
    case 'reply-and-exit':
      process.stdout.end(`${JSON.stringify({ id, result: params })}\n`, () => process.exit(0))
      return
    case 'rpc-error':
      send({ id, error: { code: -32000, message: 'Fixture RPC failed' } })
      return
    default:
      send({ id, result: {} })
  }
}
