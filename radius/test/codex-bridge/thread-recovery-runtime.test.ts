import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { CodexAppServerClient, type CodexJsonRpcMessage } from '../../src/main/lib/codex/app-server-client.ts'
import { readCodexRecoveryHistory, readCodexStagedRecoveryHistory, recoveryHistoryInput } from '../../src/main/lib/codex/thread-recovery.ts'

// Opt in with the exact bundled binary. No user credentials or provider calls:
// an isolated Codex home points only at this loopback Responses fixture.
const binary = process.env.RADIUS_CODEX_RECOVERY_TEST_BINARY
test('bundled app-server persists readable recovery seeds across process restart', {
  skip: !binary,
  timeout: 60_000,
}, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'radius-codex-recovery-runtime-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const requests: Record<string, unknown>[] = []
  const server = createServer(async (request, response) => {
    if (!request.url?.endsWith('/responses')) {
      response.writeHead(404).end()
      return
    }
    let body = ''
    for await (const chunk of request) body += chunk
    requests.push(JSON.parse(body))
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const item = requests.length === 1
      ? { type: 'function_call', id: 'synthetic-tool', call_id: 'synthetic-tool', name: 'history_probe', arguments: '{}' }
      : { id: `message-${requests.length}`, type: 'message', role: 'assistant', status: 'completed',
      content: [{ type: 'output_text', text: 'Synthetic preserved answer', annotations: [] }] }
    const events = [
      { type: 'response.created', response: { id: `response-${requests.length}`, status: 'in_progress', output: [] } },
      { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response: { id: `response-${requests.length}`, status: 'completed', output: [item],
        usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } } },
    ]
    for (const event of events) response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    response.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const codexHome = join(root, 'codex-home')
  await mkdir(codexHome)
  await writeFile(join(codexHome, 'config.toml'), `model = "gpt-5.4"
model_provider = "recovery-fixture"
[model_providers.recovery-fixture]
name = "Recovery fixture"
base_url = "http://127.0.0.1:${address.port}/v1"
wire_api = "responses"
requires_openai_auth = false
supports_websockets = false
`)
  const clients: CodexAppServerClient[] = []
  t.after(() => { for (const client of clients) client.close() })
  const startClient = async () => {
    const client = new CodexAppServerClient({ command: binary, cwd: root, env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      CODEX_HOME: codexHome,
      RADIUS_HOME: join(root, 'radius-home'),
      OTEL_SDK_DISABLED: 'true',
    } })
    clients.push(client)
    client.on('error', () => {})
    client.onServerRequest('item/tool/call', () => ({ success: true, contentItems: [{ type: 'inputText', text: 'Synthetic completed tool result' }] }))
    await client.initialize()
    return client
  }
  const runTurn = async (client: CodexAppServerClient, threadId: string, clientId: string, text: string) => {
    const completed = new Promise<CodexJsonRpcMessage>((resolve) => {
      const onNotification = (event: CodexJsonRpcMessage) => {
        if (event.method !== 'turn/completed') return
        client.off('notification', onNotification)
        resolve(event)
      }
      client.on('notification', onNotification)
    })
    await client.request('turn/start', { threadId, clientUserMessageId: clientId,
      input: [{ type: 'text', text, text_elements: [] }] })
    const event = await completed
    assert.equal((event.params as { turn: { status: string } }).turn.status, 'completed')
  }
  const first = await startClient()
  const source = await first.request<{ thread: { id: string } }>('thread/start', {
    dynamicTools: [{ name: 'history_probe', description: 'Synthetic read-only history test', inputSchema: { type: 'object', properties: {} } }],
    cwd: root, approvalPolicy: 'never', sandbox: 'read-only',
  })
  await runTurn(first, source.thread.id, 'original-message', 'Synthetic original request')
  const history = await readCodexRecoveryHistory(first, source.thread.id)
  assert.ok(history.text.includes('Synthetic original request'))
  assert.ok(history.text.includes('Synthetic preserved answer'))
  assert.ok(history.text.includes('Synthetic completed tool result'))
  const replacement = await first.request<{ thread: { id: string } }>('thread/start', {
    cwd: root, approvalPolicy: 'never', sandbox: 'read-only',
  })
  const unseeded = await first.request<{ thread: { id: string } }>('thread/start', {
    cwd: root, approvalPolicy: 'never', sandbox: 'read-only',
  })
  await runTurn(first, replacement.thread.id, 'recovery-seed', recoveryHistoryInput(history.text).text)
  const exit = once(first, 'exit')
  first.close()
  await exit
  const restarted = await startClient()
  assert.equal(await readCodexStagedRecoveryHistory(restarted, unseeded.thread.id, { cwd: root, approvalPolicy: 'never', sandbox: 'read-only' }), null, 'a never-seeded replacement has no persisted rollout after restart')
  const recovered = await readCodexRecoveryHistory(restarted, replacement.thread.id)
  assert.ok(recovered.items.some((item) => item.type === 'userMessage' && item.clientId === 'recovery-seed'),
    'the seed identity must survive restart before Radius can safely avoid replay')
  assert.ok(recovered.text.includes('Synthetic original request'))
  const sourceAfterRestart = await readCodexRecoveryHistory(restarted, source.thread.id)
  assert.ok(sourceAfterRestart.text.includes('Synthetic completed tool result'), 'tool results must be readable from persisted native history')
  assert.equal(requests.length, 3)
})
