import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'

import type { SolAutomationRequest, SolAutomationResponse } from '../src/protocol.js'

const execFileAsync = promisify(execFile)
const cli = resolve(import.meta.dirname, '../dist/sol')
const packageVersion = JSON.parse(readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8')).version as string

test('prints the embedded CLI package version without connecting to Radius', async () => {
  const result = await execFileAsync(cli, ['--version'])
  assert.equal(result.stdout, `${packageVersion}\n`)
  assert.equal(result.stderr, '')
})

async function withFakeSol(
  handler: (request: SolAutomationRequest) => SolAutomationResponse,
  run: (environment: NodeJS.ProcessEnv) => Promise<void>,
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'sol-cli-test-'))
  const endpoint = join(directory, 'automation.sock')
  const server = createServer((socket) => {
    socket.setEncoding('utf8')
    let buffer = ''
    socket.on('data', (chunk) => {
      buffer += chunk
      const newline = buffer.indexOf('\n')
      if (newline < 0) return
      const request = JSON.parse(buffer.slice(0, newline)) as SolAutomationRequest
      socket.end(`${JSON.stringify(handler(request))}\n`)
    })
  })
  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject)
    server.listen(endpoint, resolveListen)
  })
  try {
    await run({
      ...process.env,
      SOL_AUTOMATION_ENDPOINT: endpoint,
      SOL_AUTOMATION_TOKEN: 'test-token',
      SOL_GROUP_ID: 'group_test',
      SOL_WINDOW_ID: 'window_1',
    })
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()))
    await rm(directory, { recursive: true, force: true })
  }
}

test('tab open prints one capture-safe ID after a compatible handshake', async () => {
  await withFakeSol((request) => request.method === 'handshake'
    ? {
        id: request.id,
        ok: true,
        value: {
          appVersion: 'test',
          capabilities: { 'tabs.open': 1 },
          channel: 'development',
          instanceId: 'fake',
          protocol: 1,
        },
      }
    : { id: request.id, ok: true, value: { id: 'tab_42', workspaceRevision: 2, nativeRevision: 4 } }, async (env) => {
    const result = await execFileAsync(cli, ['tab', 'open', 'https://example.com'], { env })
    assert.equal(result.stdout, 'tab_42\n')
    assert.equal(result.stderr, '')
  })
})

test('typed conflicts use exit status 4 and remain machine-readable', async () => {
  await withFakeSol((request) => request.method === 'handshake'
    ? {
        id: request.id,
        ok: true,
        value: {
          appVersion: 'test',
          capabilities: { 'groups.rename': 1 },
          channel: 'development',
          instanceId: 'fake',
          protocol: 1,
        },
      }
    : {
        id: request.id,
        ok: false,
        error: { code: 'REVISION_CONFLICT', message: 'stale workspace' },
      }, async (env) => {
    await assert.rejects(
      execFileAsync(cli, ['group', 'rename', 'group_test', 'Renamed', '--json'], { env }),
      (error: Error & { code?: number; stderr?: string }) => {
        assert.equal(error.code, 4)
        assert.deepEqual(JSON.parse(error.stderr ?? ''), {
          error: { code: 'REVISION_CONFLICT', message: 'stale workspace' },
        })
        return true
      },
    )
  })
})

test('doctor reports CLI distribution and negotiated compatibility', async () => {
  let handshakeVersion = ''
  await withFakeSol((request) => {
    if (request.method === 'handshake') {
      handshakeVersion = String(request.params?.clientVersion ?? '')
      return {
        id: request.id,
        ok: true,
        value: {
          appVersion: '0.1.63',
          capabilities: {},
          channel: 'stable',
          instanceId: 'fake',
          protocol: 1,
        },
      }
    }
    return {
      id: request.id,
      ok: true,
      value: { appVersion: '0.1.63', channel: 'stable', windows: [] },
    }
  }, async (env) => {
    const result = await execFileAsync(cli, ['doctor', '--json'], {
      env: { ...env, SOL_CLI_DISTRIBUTION: 'app' },
    })
    assert.equal(handshakeVersion, packageVersion)
    assert.deepEqual(JSON.parse(result.stdout), {
      appVersion: '0.1.63',
      channel: 'stable',
      windows: [],
      cliVersion: packageVersion,
      distribution: 'app',
      protocol: 1,
      compatible: true,
    })
  })
})
