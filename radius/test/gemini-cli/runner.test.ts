import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type { RuntimeAgentCanonicalEventInput, RuntimeAgentTurnStartInput } from '../../src/main/lib/agent-runtime/extensions/types.ts'
import { AgentHarnessRegistryService } from '../../src/main/lib/agent-runtime/extensions/service.ts'
import { GeminiTranscript } from '../../src/main/lib/gemini-cli/transcript.ts'
import { getBrowserShellRuntimeCapabilities } from '../../src/shared/chat/capabilities.ts'
import { detectTerminalCliAppId } from '../../src/shared/terminal/cli-apps.ts'

test('Gemini CLI streams, requests permission, resumes across processes, and cancels', { timeout: 45_000 }, async (t) => {
  const harness = new AgentHarnessRegistryService().getByProvider('gemini-cli')
  assert(harness?.permissions)
  const { turn, permissions } = harness
  const temp = mkdtempSync(join(tmpdir(), 'radius-gemini-cli-'))
  const home = join(temp, 'gemini-home')
  const cwd = join(temp, 'project')
  mkdirSync(join(home, '.gemini'), { recursive: true })
  mkdirSync(cwd)
  writeFileSync(join(home, '.gemini', 'settings.json'), JSON.stringify({
    security: { auth: { selectedType: 'gemini-api-key' }, folderTrust: { enabled: false } },
    telemetry: { enabled: false },
    model: { name: 'gemini-2.5-flash' },
  }))
  const earlierRadiusHome = process.env.RADIUS_HOME
  process.env.RADIUS_HOME = join(temp, 'radius-home')
  const inputs: string[] = []
  const target = join(cwd, 'approved.txt')
  const attachment = join(cwd, 'context.txt')
  writeFileSync(attachment, 'text read through a native Gemini resource link')
  const server = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    inputs.push(body)
    if (body.includes('Hold this turn')) {
      void turn.abort({ requestId: 'cancel' })
      return
    }
    const parts = inputs.length === 1
      ? [{ functionCall: { name: 'write_file', args: { file_path: target, content: 'approved' } } }]
      : [{ text: 'Gemini reply' }]
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    response.end(`data: ${JSON.stringify({
      candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP', index: 0 }],
      usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3, totalTokenCount: 8 },
    })}\n\n`)
  })
  t.after(() => {
    if (earlierRadiusHome === undefined) delete process.env.RADIUS_HOME
    else process.env.RADIUS_HOME = earlierRadiusHome
    server.closeAllConnections()
    server.close()
    rmSync(temp, { recursive: true, force: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  const environment = {
    GEMINI_CLI_HOME: home,
    GEMINI_API_KEY: 'local-fixture-key',
    GOOGLE_GEMINI_BASE_URL: `http://127.0.0.1:${address.port}`,
  }

  async function send(
    requestId: string,
    text: string,
    options?: {
      priorMessages: RuntimeAgentTurnStartInput['request']['request']['messages']
      request: Partial<RuntimeAgentTurnStartInput['request']['request']>
    },
  ) {
    const events: RuntimeAgentCanonicalEventInput[] = []
    let result: Parameters<RuntimeAgentTurnStartInput['sink']['end']>[0] | undefined
    const acknowledgements: Array<Promise<boolean>> = []
    await turn.start({
      requestId,
      chatId: 'gemini-test',
      cwd,
      environment,
      request: {
        requestId,
        conversationId: 'gemini-test',
        sessionId: 'radius-session',
        context: { runtime: {
          provider: 'gemini-cli', model: 'native', permissionMode: 'ask',
          chatMode: requestId === 'retry' ? 'plan' : 'agent',
        } },
        request: {
          scopeId: 'gemini-test',
          messages: [{ id: requestId, role: 'user', parts: [{ type: 'text', text }] }],
          ...(requestId === 'first' ? { attachments: [{ absolutePath: attachment, originalName: 'context.txt', mimeType: 'text/plain' }] } : {}),
          ...(options ? {
            ...options.request,
            historyMessages: [...options.priorMessages, { id: requestId, role: 'user', parts: [{ type: 'text', text }] }],
          } : {}),
        },
      } as RuntimeAgentTurnStartInput['request'],
      sink: {
        emitEvent() {},
        emitCanonicalEvents(batch) {
          for (const event of batch) {
            events.push(event)
            if (event.kind === 'permission.requested') {
              acknowledgements.push(Promise.resolve(permissions.respond({
                requestId,
                decision: 'allow_once',
                permissionId: String(event.payload?.permissionId),
              })))
            }
          }
        },
        end(payload) { result = payload },
        authFallback() {},
      },
    })
    assert((await Promise.all(acknowledgements)).every(Boolean))
    return { events, result }
  }

  const help = await send('help', '/help')
  assert.equal(help.result?.reason, 'completed', help.result?.message)
  assert(help.events.some((event) => event.kind === 'message.delta'))

  const first = await send('first', 'Write the approved test file')
  assert.equal(first.result?.reason, 'completed', first.result?.message)
  assert.equal(readFileSync(target, 'utf8'), 'approved')
  assert(first.events.some((event) => event.kind === 'permission.resolved'))
  assert(first.events.some((event) => event.kind === 'message.delta'))
  assert(inputs[0]?.includes('text read through a native Gemini resource link'))

  const second = await send('second', 'Resume this conversation')
  assert.equal(second.result?.reason, 'completed', second.result?.message)
  assert.equal(second.events.filter((event) => event.kind === 'message.delta').length, 1)
  assert(inputs.at(-1)?.includes('Write the approved test file'))
  assert(inputs.at(-1)?.includes('Resume this conversation'))
  assert(inputs[0]?.includes('browser_run'), 'Gemini can discover Radius browser tools through ACP MCP')

  const pastedText = 'Pasted context with no file path. '.repeat(500)
  const retry = await send('retry', 'Revised follow-up', {
    priorMessages: [
      { id: 'first', role: 'user', parts: [{ type: 'text', text: 'Earlier user request' }] },
      { id: 'first-reply', role: 'assistant', parts: [{ type: 'text', text: 'Earlier assistant answer' }] },
    ],
    request: {
      replacesMessageId: 'second',
      restartPolicy: 'replace-active',
      attachments: [{
        originalName: 'Pasted text.txt',
        mimeType: 'text/plain',
        dataUrl: `data:text/plain;base64,${Buffer.from(pastedText).toString('base64')}`,
      }],
      resolvedTabAttachments: [{
        descriptor: { kind: 'browser-tab', tabId: 'tab:1', tabIds: ['tab:1'], url: 'https://example.com/docs' },
        canonicalUrl: 'https://example.com/docs',
        urlTransformHash: 'fixture',
        title: 'Example docs',
        contentMarkdown: 'Attached page content also available in Plan mode.',
        methods: ['fixture'],
        conversionStrategy: 'convertHTMLToMarkdown',
        linkStyle: 'text',
        fetchedAt: 0,
        alreadyProvided: true,
        truncated: false,
      }],
    },
  })
  assert.equal(retry.result?.reason, 'completed', retry.result?.message)
  const retriedPrompt = inputs.at(-1) ?? ''
  for (const expected of ['Earlier user request', 'Earlier assistant answer', 'Revised follow-up', pastedText,
    'Attached page content also available in Plan mode.']) {
    assert(retriedPrompt.includes(expected), `retry includes ${expected.slice(0, 80)}`)
  }
  assert(!retriedPrompt.includes('Resume this conversation'), 'retry excludes the superseded turn')

  const cancelled = await send('cancel', 'Hold this turn')
  assert.equal(cancelled.result?.reason, 'aborted')
})

test('Gemini CLI is registered in the model picker and terminal', () => {
  const registry = new AgentHarnessRegistryService()
  const catalog = registry.listRuntimeCatalogs()['gemini-cli']
  assert.equal(catalog?.label, 'Gemini CLI')
  assert.equal(catalog?.defaultModel, 'native')
  assert.deepEqual(catalog?.chatModes, ['agent', 'plan'])
  assert.equal(getBrowserShellRuntimeCapabilities('gemini-cli').images, true)
  assert.equal(detectTerminalCliAppId({ commandRunning: true, commandName: 'gemini' }), 'gemini-cli')
})


test('Gemini reports an emptied file as modified and a removed file as deleted', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'radius-gemini-diff-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  writeFileSync(join(cwd, 'emptied.txt'), '')
  const patches: unknown[] = []
  const transcript = new GeminiTranscript({
    cwd,
    requestId: 'diff',
    chatId: 'diff',
    request: {
      requestId: 'diff',
      conversationId: 'diff',
      sessionId: 'diff',
      context: {
        identity: { browserTabId: 0, conversationId: 'diff', sessionId: 'diff', scopeId: 'diff', persistenceRootPath: cwd },
        runtime: {
          provider: 'gemini-cli',
          model: 'native',
          intelligenceLevel: 'off',
          speed: 'standard',
          agentExecutionMode: 'project',
        },
        openBrowserTabs: [],
      },
      request: { scopeId: 'diff', messages: [] },
    },
    sink: {
      emitEvent() {},
      end() {},
      authFallback() {},
      emitCanonicalEvents(events: RuntimeAgentCanonicalEventInput[]) {
        for (const event of events) {
          if (event.kind === 'file.patch.updated') patches.push(event.payload?.file)
        }
      },
    },
  }, 'run')
  for (const path of ['emptied.txt', 'removed.txt']) {
    transcript.update({
      sessionUpdate: 'tool_call',
      toolCallId: path,
      title: 'Edit file',
      kind: 'edit',
      status: 'completed',
      content: [{ type: 'diff', path, oldText: 'before', newText: '' }],
    })
  }
  assert.deepEqual(patches.map((patch) => (patch as { kind: string }).kind), ['modify', 'delete'])
})
