import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type { RuntimeAgentCanonicalEventInput, RuntimeAgentTurnStartInput } from '../../src/main/lib/agent-runtime/extensions/types.ts'
import { AgentHarnessRegistryService } from '../../src/main/lib/agent-runtime/extensions/service.ts'
import { runAntigravityTurn } from '../../src/main/lib/antigravity/runner.ts'
import { AntigravityTranscript } from '../../src/main/lib/antigravity/transcript.ts'
import { parseAgentHarnessSettingsConfigSources } from '../../src/shared/agent-runtime/harness-settings-catalog.ts'

test('Antigravity offers its own default model and Google sign-in on supported Macs', () => {
  const registry = new AgentHarnessRegistryService()
  const catalog = registry.listRuntimeCatalogs().antigravity
  const configs = parseAgentHarnessSettingsConfigSources(registry.listSettingsConfigSources())
  assert.equal(registry.getByProvider('gemini-cli'), null)
  assert.equal(configs.some(({ id }) => id === 'gemini-cli'), false)
  const settings = configs.find(({ id }) => id === 'antigravity')
  if (process.platform === 'darwin' && (process.arch === 'arm64' || process.arch === 'x64')) {
    assert.equal(catalog?.defaultModel, 'antigravity-default')
    assert.equal(settings?.setupLanes[0]?.primaryActionId, 'antigravity.login')
    assert.equal(typeof registry.getByProvider('antigravity')?.turn.start, 'function')
  } else {
    assert.equal(catalog, undefined)
    assert.equal(settings, undefined)
  }
})

test('Antigravity chat streams ACP updates and loads the saved session ID', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'radius-antigravity-turn-'))
  const previousHome = process.env.RADIUS_HOME
  process.env.RADIUS_HOME = join(cwd, 'radius-home')
  t.after(() => {
    if (previousHome === undefined) delete process.env.RADIUS_HOME
    else process.env.RADIUS_HOME = previousHome
    rmSync(cwd, { recursive: true, force: true })
  })

  async function send(requestId: string, sessionMethod: 'session/new' | 'session/load') {
    const events: RuntimeAgentCanonicalEventInput[] = []
    let result: Parameters<RuntimeAgentTurnStartInput['sink']['end']>[0] | undefined
    await runAntigravityTurn({
      requestId, cwd, chatId: 'antigravity',
      request: {
        requestId, conversationId: 'antigravity', sessionId: 'radius-session',
        context: {
          identity: { browserTabId: 0, conversationId: 'antigravity', sessionId: 'radius-session', scopeId: 'antigravity', persistenceRootPath: cwd },
          openBrowserTabs: [],
          runtime: {
            provider: 'antigravity', model: 'antigravity-default',
            permissionMode: 'ask', chatMode: 'agent',
            intelligenceLevel: 'off', speed: 'standard', agentExecutionMode: 'project',
          },
        },
        request: { scopeId: 'antigravity', messages: [{ id: requestId, role: 'user', parts: [{ type: 'text', text: 'Hello' }] }] },
      } as RuntimeAgentTurnStartInput['request'],
      sink: {
        emitEvent() {},
        authFallback() {},
        emitCanonicalEvents(batch) { events.push(...batch) },
        end(payload) { result = payload },
      },
    }, {
      spawnAcp: () => spawn(process.execPath, ['--input-type=module', '-e', `
        import { createInterface } from 'node:readline'
        for await (const line of createInterface({ input: process.stdin })) {
          const { id, method, params } = JSON.parse(line)
          const send = (packet) => console.log(JSON.stringify({ jsonrpc: '2.0', ...packet }))
          if (method === 'initialize') {
            send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
          } else if (method === process.argv[1]) {
            if (method === 'session/load' && params.sessionId !== 'agy-session') process.exit(1)
            if (!params.mcpServers.some((server) => server.name === 'radius_browser')) process.exit(1)
            send({ id, result: { sessionId: 'agy-session' } })
          } else if (method === 'session/prompt') {
            send({ method: 'session/update', params: {
              sessionId: params.sessionId,
              update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Antigravity reply' } },
            } })
            send({ id, result: { stopReason: 'end_turn' } })
          } else {
            process.exit(1)
          }
        }
      `, sessionMethod], { stdio: ['pipe', 'pipe', 'pipe'] }),
    })
    assert.equal(result?.ok, true)
    assert(events.some(event => event.source === 'antigravity' &&
      event.kind === 'message.completed' && event.payload?.text === 'Antigravity reply'))
  }

  await send('first', 'session/new')
  await send('follow-up', 'session/load')
})


test('Antigravity reports an emptied file as modified and a removed file as deleted', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'radius-antigravity-diff-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  writeFileSync(join(cwd, 'emptied.txt'), '')
  const patches: unknown[] = []
  const transcript = new AntigravityTranscript({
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
          provider: 'antigravity',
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
