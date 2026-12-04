import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { LoadSessionResponse, ToolCallUpdate } from '@agentclientprotocol/sdk'
import type { BrowserShellPermissionMode } from '@shared/chat/contracts'
import type { RuntimeAgentTurnStartInput } from '@main/lib/agent-runtime/extensions/types'
import { requestAntigravityPermission, type PermissionReply } from '@main/lib/antigravity/permissions.ts'
import { applyAntigravityApprovalMode } from '@main/lib/antigravity/session-config.ts'
import { AntigravityTranscript } from '@main/lib/antigravity/transcript.ts'

test('native Auto uses ACP Auto only when advertised, and switching to edits restores default CLI mode', async () => {
  const writes: string[] = []
  const acp = {
    async setSessionConfigOption() { assert.fail('This CLI advertises only session modes') },
    async setSessionMode({ modeId }: { modeId: string }) { writes.push(modeId); return {} },
  }
  const session: LoadSessionResponse = {
    modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }] },
  }
  await applyAntigravityApprovalMode(acp, 'session', session, 'auto-approve')
  assert.deepEqual(writes, [])
  session.modes?.availableModes.push({ id: 'auto', name: 'Auto' })
  const auto = await applyAntigravityApprovalMode(acp, 'session', session, 'auto-approve')
  await applyAntigravityApprovalMode(acp, 'session', auto, 'auto-accept-edits')
  assert.deepEqual(writes, ['auto', 'default'])
})

test('the permission modes distinguish reads, workspace edits, native Auto requests, and Full access', async t => {
  const root = await mkdtemp(join(tmpdir(), 'radius-agy-permissions-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  const cwd = join(root, 'workspace')
  const outside = join(root, 'outside')
  await mkdir(cwd)
  await mkdir(outside)
  await symlink(outside, join(cwd, 'escape'))

  const edit: ToolCallUpdate = { toolCallId: 'edit', kind: 'edit', locations: [{ path: 'new.txt' }] }
  const shell: ToolCallUpdate = { toolCallId: 'shell', kind: 'execute' }
  async function automatic(mode: BrowserShellPermissionMode, toolCall: ToolCallUpdate, isActive = () => true) {
    const pending = new Map<string, PermissionReply>()
    const input = {
      cwd, requestId: 'test', request: { context: { runtime: { model: 'antigravity-default', permissionMode: mode } } },
      sink: {
        emitCanonicalEvents(events: { kind: string }[]) {
          if (events.some(event => event.kind === 'permission.requested')) {
            for (const resolve of pending.values()) resolve()
          }
        },
      },
    } as unknown as RuntimeAgentTurnStartInput
    const transcript = new AntigravityTranscript(input, 'run')
    const reply = await requestAntigravityPermission({
      sessionId: 'session', toolCall,
      options: [{ optionId: 'yes', kind: 'allow_once', name: 'Allow once' }],
    }, input, transcript, pending, isActive)
    return reply.outcome.outcome === 'selected'
  }

  assert.equal(await automatic('default', { toolCallId: 'read', kind: 'read' }), true)
  assert.equal(await automatic('default', edit), false)
  assert.equal(await automatic('auto-accept-edits', edit), true)
  assert.equal(await automatic('auto-accept-edits', shell), false)
  assert.equal(await automatic('auto-accept-edits', { ...edit, locations: [{ path: 'escape/file.txt' }] }), false)
  assert.equal(await automatic('auto-accept-edits', { ...edit, locations: [{ path: 'escape/../file.txt' }] }), false)
  assert.equal(await automatic('auto-accept-edits', { ...edit, locations: [{ path: 'new.txt' }, { path: outside }] }), false)
  assert.equal(await automatic('auto-accept-edits', edit, () => false), false)
  assert.equal(await automatic('auto-approve', shell), false)
  assert.equal(await automatic('bypass', shell), true)
  assert.equal(await automatic('bypass', { ...shell, toolCallId: 'interaction_question' }), false)
})
