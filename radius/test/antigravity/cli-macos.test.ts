import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable, Writable } from 'node:stream'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { ClientSideConnection, PROTOCOL_VERSION, ndJsonStream } from '@agentclientprotocol/sdk'

import { ensureAgentRuntimeExecutable } from '../../src/main/lib/agent-runtime/binary-installer.ts'
import { ANTIGRAVITY_ACP_APP_DATA_DIRECTORY, launchAntigravityAcp } from '../../src/main/lib/antigravity/launch.ts'

test('the pinned Antigravity CLI loads a session created by a previous process', {
  skip: process.platform !== 'darwin' || !['arm64', 'x64'].includes(process.arch),
  timeout: 180_000,
}, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'radius-antigravity-cli-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const executable = await ensureAgentRuntimeExecutable({
    agentId: 'antigravity',
    manifestPath: fileURLToPath(new URL('../../resources/agent-binaries.yaml', import.meta.url)),
    runtimeRoot: join(root, 'runtimes'),
    fetchImpl: (input, init) => fetch(input, {
      ...init,
      signal: AbortSignal.any([t.signal, ...(init?.signal ? [init.signal] : [])]),
    }),
  })
  const profile = join(root, 'profile')
  const cwd = join(root, 'workspace')
  const configDirectory = join(profile, ANTIGRAVITY_ACP_APP_DATA_DIRECTORY)
  await mkdir(cwd)
  await mkdir(configDirectory, { recursive: true })
  // API-key mode can create and load sessions locally without a Google login.
  await writeFile(join(configDirectory, 'settings.json'), JSON.stringify({
    auth: { type: 'gemini-api-key' },
  }))
  const environment = { HOME: root, GEMINI_API_KEY: 'radius-session-test-key' }

  async function withAcp<T>(use: (acp: ClientSideConnection) => Promise<T>): Promise<T> {
    const child = await launchAntigravityAcp(executable, cwd, profile, environment, AbortSignal.timeout(20_000))
    let stderr = ''
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk })
    const closed = once(child, 'close')
    const acp = new ClientSideConnection(() => ({
      async sessionUpdate() {},
      async requestPermission() { return { outcome: { outcome: 'cancelled' } } },
    }), ndJsonStream(
      Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
      Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
    ))
    void acp.closed.catch(() => {})
    try {
      return await Promise.race([
        (async () => {
          const initialized = await acp.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
          assert.equal(initialized.protocolVersion, PROTOCOL_VERSION)
          assert.equal(initialized.agentCapabilities?.loadSession, true)
          return await use(acp)
        })(),
        closed.then(() => { throw new Error(`Antigravity exited during an ACP request. ${stderr}`) }),
      ])
    } finally {
      child.stdin.end()
      const [exitCode] = await closed
      assert.equal(exitCode, 0, stderr)
    }
  }

  const params = { cwd, mcpServers: [] }
  const { sessionId } = await withAcp((acp) => acp.newSession(params))
  assert.ok(sessionId)
  const loaded = await withAcp((acp) => acp.loadSession({ ...params, sessionId }))
  assert.ok(loaded)
})
