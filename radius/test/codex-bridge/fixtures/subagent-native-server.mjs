#!/usr/bin/env node
// Pinned-protocol boundary fixture, not a model/provider simulation claim.
import assert from 'node:assert/strict'
import { appendFileSync, closeSync, fsyncSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { createInterface } from 'node:readline'

const root = process.env.RADIUS_CHILD_WIRE_ROOT
const missingReceipt = process.env.RADIUS_CHILD_WIRE_MODE === 'missing-receipt'
const history = path.join(root, 'native-history.json')
const trace = path.join(root, 'native-wire.jsonl')
let turns = []
const send = value => process.stdout.write(`${JSON.stringify(value)}\n`)
const notify = (method, params) => send({ method, params })
const persist = () => {
  writeFileSync(history, JSON.stringify(turns))
  const fd = openSync(history, 'r')
  try { fsyncSync(fd) } finally { closeSync(fd) }
}
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line)
  appendFileSync(trace, `${JSON.stringify({ ...message, nativeHome: process.env.CODEX_HOME })}\n`)
  if (message.id === 'native-approval' && !message.method) {
    assert.deepEqual(message.result, { decision: 'decline' })
    turns[0].status = 'completed'; persist()
    notify('item/completed', { threadId: 'child', turnId: 'followup', item: { type: 'agentMessage', id: 'answer', text: 'Native child completed after denied command.' } })
    notify('turn/completed', { threadId: 'child', turn: { id: 'followup', status: 'completed' } })
    continue
  }
  if (!message.method || message.id === undefined) continue
  const p = message.params ?? {}
  let result
  switch (message.method) {
    case 'initialize': result = { userAgent: 'pinned-child-wire-fixture' }; break
    case 'thread/read':
      assert.ok(['parent', 'child'].includes(p.threadId))
      result = { thread: p.threadId === 'parent'
        ? { id: 'parent', turns: [{ id: 'parent-turn', status: 'completed', items: [{ id: 'receipt', type: 'subAgentActivity', kind: 'completed', agentThreadId: 'child' }] }] }
        : { id: 'child', parentThreadId: 'parent', turns: turns.length ? JSON.parse(readFileSync(history, 'utf8')) : [] } }
      break
    case 'thread/resume':
      assert.deepEqual(p, { threadId: 'child' })
      result = { thread: { id: 'child', parentThreadId: 'parent', turns } }
      break
    case 'turn/start':
      assert.deepEqual(Object.keys(p).sort(), ['clientUserMessageId', 'input', 'threadId'])
      assert.equal(p.threadId, 'child')
      assert.match(p.clientUserMessageId, /^radius-child-[a-f0-9]{64}$/)
      assert.deepEqual(p.input, [{ type: 'text', text: 'Follow up', text_elements: [] }])
      turns = [{ id: 'followup', status: 'inProgress', items: missingReceipt ? [] : [
        { type: 'userMessage', id: 'native-user', clientId: p.clientUserMessageId, content: p.input },
      ] }]
      persist()
      result = { turn: { id: 'followup' } }
      notify('turn/started', { threadId: 'child', turn: { id: 'followup', status: 'inProgress' } })
      break
    case 'turn/interrupt':
      assert.deepEqual(p, { threadId: 'child', turnId: 'followup' })
      turns[0].status = 'interrupted'; persist(); result = {}
      break
    default: throw new Error(`Unexpected native mutation: ${message.method}`)
  }
  send({ id: message.id, result })
  if (message.method === 'turn/start' && !missingReceipt) send({ id: 'native-approval', method: 'item/commandExecution/requestApproval',
    params: { threadId: 'child', turnId: 'followup', itemId: 'command', command: 'pwd' } })
}
