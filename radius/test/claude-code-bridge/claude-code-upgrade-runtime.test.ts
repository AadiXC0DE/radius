import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { ClaudeCodeSdkClient } from '../../src/main/lib/claude-code/sdk-client.ts'
import { ClaudeCodeCanonicalEventNormalizer } from '../../src/main/lib/claude-code/claude-code-canonical-events.ts'
import type { RuntimeAgentCanonicalEventInput } from '../../src/main/lib/agent-runtime/extensions/types.ts'

// Opt in with the pinned native executable. The real SDK and CLI run against
// loopback with isolated settings; this does not use credentials or live inference.
const binary = process.env.RADIUS_CLAUDE_UPGRADE_TEST_BINARY

test('bundled Claude streams replies, preserves a session and executes native file tools', {
  skip: !binary, timeout: 60_000,
}, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'radius-claude-upgrade-'))
  const config = join(root, '.claude')
  await mkdir(config)
  await writeFile(join(config, 'settings.json'), '{}')
  const probePath = join(root, 'probe.txt')
  await writeFile(probePath, 'NATIVE_FILE_TOOL_MARKER')
  const requests: Array<Record<string, unknown>> = []
  const server = createServer(async (request, response) => {
    if (!request.url?.startsWith('/v1/messages')) {
      response.writeHead(404).end()
      return
    }
    let body = ''
    for await (const chunk of request) body += chunk
    const input = JSON.parse(body)
    if (request.url.includes('count_tokens')) {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"input_tokens":20}')
      return
    }
    requests.push(input)
    const hasToolResult = JSON.stringify(input.messages).includes('NATIVE_FILE_TOOL_MARKER')
    const needsTool = JSON.stringify(input.messages).includes('READ_NATIVE_FILE') && !hasToolResult
    const text = hasToolResult ? 'CLAUDE_TOOL_COMPLETE' : 'CLAUDE_FIRST_REPLY'
    const block = needsTool
      ? { type: 'tool_use', id: 'toolu_native_read', name: 'Read', input: { file_path: probePath } }
      : { type: 'text', text }
    const message = { id: `msg_${requests.length}`, type: 'message', role: 'assistant',
      model: input.model, content: [block], stop_reason: needsTool ? 'tool_use' : 'end_turn',
      stop_sequence: null, usage: { input_tokens: 20, output_tokens: 10 } }
    if (!input.stream) {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(message))
      return
    }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const events = [
      { type: 'message_start', message: { ...message, content: [], stop_reason: null } },
      { type: 'content_block_start', index: 0, content_block: needsTool ? { ...block, input: {} } : { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: needsTool
        ? { type: 'input_json_delta', partial_json: JSON.stringify('input' in block ? block.input : {}) }
        : { type: 'text_delta', text } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: message.stop_reason, stop_sequence: null }, usage: { output_tokens: 10 } },
      { type: 'message_stop' },
    ]
    for (const event of events) response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    response.end()
  })
  const controller = new AbortController()
  const clients: ClaudeCodeSdkClient[] = []
  t.after(async () => {
    controller.abort()
    for (const client of clients) client.close()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const client = new ClaudeCodeSdkClient({ cwd: root, executablePath: binary,
    env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: config,
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${address.port}`, ANTHROPIC_API_KEY: 'local-fixture-key',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_TELEMETRY: '1' },
    sdkOptions: { model: 'claude-opus-5-5', settingSources: [], includePartialMessages: true,
      tools: ['Read'], allowedTools: ['Read'], maxTurns: 3, abortController: controller,
      systemPrompt: 'Use the local test endpoint.' },
  })
  clients.push(client)
  const normalizer = new ClaudeCodeCanonicalEventNormalizer('upgrade-test', true, root)
  const events: RuntimeAgentCanonicalEventInput[] = []
  const messages: SDKMessage[] = []
  let resultCount = 0
  const stream = client.start()
  client.sendUserMessage('FIRST_TURN')
  for await (const message of stream) {
    messages.push(message)
    events.push(...normalizer.normalize(message))
    if (message.type !== 'result') continue
    assert.equal(message.subtype, 'success', JSON.stringify(message))
    resultCount += 1
    if (resultCount === 1) client.sendUserMessage('READ_NATIVE_FILE')
    else break
  }
  assert.equal(resultCount, 2)
  assert.ok(messages.some(message => message.type === 'stream_event'), 'native partial streaming must be delivered')
  assert.ok(events.some(event => event.kind === 'tool.started'), 'native Read must enter the Radius transcript')
  assert.ok(events.some(event => event.kind === 'tool.completed'), 'native Read result must settle in Radius')
  const results = messages.filter(message => message.type === 'result')
  assert.equal(results[0].session_id, results[1].session_id, 'follow-up must reuse the native session')
  assert.match(JSON.stringify(requests.at(-1)?.messages), /CLAUDE_FIRST_REPLY/, 'native follow-up must retain history')
  assert.match(JSON.stringify(requests.at(-1)?.messages), /NATIVE_FILE_TOOL_MARKER/, 'native Read output must reach the model')
  assert.ok(requests.every(request => request.model === 'claude-opus-5-5'))
  assert.match(JSON.stringify(events), /CLAUDE_TOOL_COMPLETE/)
})
