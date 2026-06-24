import test from 'node:test'
import assert from 'node:assert/strict'

import type { ChatMessage } from '@inspector/contracts'

import {
  buildAttachmentNote,
  buildModelChangeEvents,
  buildPendingPermissionSurface,
  buildProviderConnectionStatus,
  buildUserMessageEntryRecords,
  buildUserMessageEntries,
  getLastUserText,
  shouldOfferCompletedPlanReply,
} from '../../src/renderer/features/chat/components/chat-surface.helpers.ts'

test('buildUserMessageEntries skips non-user messages and keeps text from text parts', () => {
  const entries = buildUserMessageEntries([
    {
      id: 'a',
      role: 'assistant',
      parts: [{ type: 'text', text: 'hello from assistant' } as never],
    } as never,
    {
      id: 'u1',
      role: 'user',
      parts: [{ type: 'text', text: 'first' } as never, { type: 'text', text: 'second' } as never],
    } as never,
    {
      id: 'u2',
      role: 'user',
      parts: [],
      metadata: { provider: 'pi', model: 'openai-codex/gpt-5.5' },
    } as never,
  ])

  assert.equal(entries.length, 2)
  assert.deepEqual(
    entries.map((entry) => entry.text),
    ['first\nsecond', ''],
  )
  assert.deepEqual(
    entries.map((entry) => ({ provider: entry.providerId, model: entry.modelId })),
    [
      { provider: undefined, model: undefined },
      { provider: 'pi', model: 'openai-codex/gpt-5.5' },
    ],
  )
  assert.deepEqual(
    entries.map((entry) => entry.turnIndex),
    [0, 1],
  )
})

test('buildUserMessageEntries surfaces htmlContent metadata when present', () => {
  const entries = buildUserMessageEntries([
    {
      id: 'u1',
      role: 'user',
      parts: [{ type: 'text', text: 'fallback text' } as never],
      metadata: { htmlContent: '<p>hello</p>' },
    } as never,
  ])

  assert.equal(entries.length, 1)
  assert.equal(entries[0].htmlContent, '<p>hello</p>')
  assert.equal(entries[0].contentAsHTML, true)
  assert.equal(entries[0].text, '<p>hello</p>')
})

test('buildUserMessageEntries surfaces page reference metadata when present', () => {
  const entries = buildUserMessageEntries([
    {
      id: 'u1',
      role: 'user',
      parts: [{ type: 'text', text: 'look here' } as never],
      metadata: {
        pageReferences: [
          {
            id: 'tab:4',
            path: 'browser-tab',
            kind: 'browser-tab',
            tabId: 'tab:4',
            label: 'X Home',
            url: 'https://x.com/home',
            favicon: 'data:image/png;base64,page',
          },
          { id: 123, path: 'browser-tab', label: 'bad' },
        ],
      },
    } as never,
  ])

  assert.equal(entries.length, 1)
  assert.deepEqual(entries[0].pageReferences, [
    {
      id: 'tab:4',
      path: 'browser-tab',
      kind: 'browser-tab',
      tabId: 'tab:4',
      label: 'X Home',
      url: 'https://x.com/home',
      favicon: 'data:image/png;base64,page',
    },
  ])
})

test('buildUserMessageEntryRecords reuses unchanged entries when a follow-up is appended', () => {
  const firstUser = {
    id: 'u1',
    role: 'user',
    parts: [{ type: 'text', text: 'first' } as never],
  } as never
  const assistant = {
    id: 'a1',
    role: 'assistant',
    parts: [{ type: 'text', text: 'reply' } as never],
  } as never
  const secondUser = {
    id: 'u2',
    role: 'user',
    parts: [{ type: 'text', text: 'follow up' } as never],
  } as never

  const initialRecords = buildUserMessageEntryRecords([firstUser, assistant])
  const followUpRecords = buildUserMessageEntryRecords(
    [firstUser, assistant, secondUser],
    initialRecords,
  )

  assert.equal(followUpRecords.length, 2)
  assert.equal(followUpRecords[0].entry, initialRecords[0].entry)
  assert.equal(followUpRecords[1].entry.text, 'follow up')
})

test('buildUserMessageEntryRecords refreshes cached entries when runtime metadata changes', () => {
  const firstUser: ChatMessage = {
    id: 'u1',
    role: 'user',
    parts: [{ type: 'text', text: 'first' }],
    metadata: { provider: 'pi', model: 'openai-codex/gpt-5.5' },
  }
  const secondUser: ChatMessage = {
    id: 'u2',
    role: 'user',
    parts: [{ type: 'text', text: 'second' }],
    metadata: { provider: 'pi', model: 'openai-codex/gpt-5.5' },
  }

  const initialRecords = buildUserMessageEntryRecords([firstUser, secondUser])
  secondUser.metadata = {
    ...secondUser.metadata,
    model: 'openai-codex/gpt-5.4',
  }
  const refreshedRecords = buildUserMessageEntryRecords([firstUser, secondUser], initialRecords)
  const events = buildModelChangeEvents(refreshedRecords.map((record) => record.entry))

  assert.equal(refreshedRecords[0].entry, initialRecords[0].entry)
  assert.notEqual(refreshedRecords[1].entry, initialRecords[1].entry)
  assert.equal(refreshedRecords[1].entry.modelId, 'openai-codex/gpt-5.4')
  assert.deepEqual(
    events.map((event) => ({
      beforeUserMessageKey: event.beforeUserMessageKey,
      fromModelId: event.fromModelId,
      toModelId: event.toModelId,
    })),
    [
      {
        beforeUserMessageKey: 'u2',
        fromModelId: 'openai-codex/gpt-5.5',
        toModelId: 'openai-codex/gpt-5.4',
      },
    ],
  )
})

test('buildUserMessageEntryRecords refreshes cached entries when message ids change', () => {
  const user: ChatMessage = {
    id: 'original-user-id',
    role: 'user',
    parts: [{ type: 'text', text: 'hello' }],
    metadata: { provider: 'pi', model: 'openai-codex/gpt-5.5' },
  }

  const initialRecords = buildUserMessageEntryRecords([user])
  user.id = 'reconciled-user-id'
  const refreshedRecords = buildUserMessageEntryRecords([user], initialRecords)

  assert.notEqual(refreshedRecords[0].entry, initialRecords[0].entry)
  assert.equal(refreshedRecords[0].entry.key, 'reconciled-user-id')
})

test('buildUserMessageEntryRecords refreshes cached entries when attachment metadata mutates in place', () => {
  const attachment = {
    id: 'attachment-1',
    originalName: 'before.png',
    absolutePath: '/tmp/before.png',
    mimeType: 'image/png',
  }
  const attachments = [attachment]
  const user: ChatMessage = {
    id: 'u1',
    role: 'user',
    parts: [{ type: 'text', text: 'image' }],
    metadata: { imageAttachments: attachments },
  }

  const initialRecords = buildUserMessageEntryRecords([user])
  attachment.originalName = 'after.png'
  attachment.absolutePath = '/tmp/after.png'
  const refreshedRecords = buildUserMessageEntryRecords([user], initialRecords)

  assert.notEqual(refreshedRecords[0].entry, initialRecords[0].entry)
  assert.notEqual(initialRecords[0].entry.imageAttachments, attachments)
  assert.notEqual(initialRecords[0].entry.imageAttachments[0], attachment)
  assert.equal(initialRecords[0].entry.imageAttachments[0].originalName, 'before.png')
  assert.equal(refreshedRecords[0].entry.imageAttachments[0].originalName, 'after.png')
  assert.equal(refreshedRecords[0].entry.imageAttachments[0].absolutePath, '/tmp/after.png')
})

test('buildModelChangeEvents marks top-level user messages that switch models', () => {
  const events = buildModelChangeEvents([
    {
      key: 'u1',
      turnIndex: 0,
      messageIndex: 0,
      text: 'first',
      contentAsHTML: false,
      modelId: 'openai-codex/gpt-5.5',
      imageAttachments: [],
    },
    {
      key: 'steer-1',
      turnIndex: 0,
      messageIndex: 1,
      text: 'steer',
      contentAsHTML: false,
      delivery: 'steer',
      modelId: 'openai-codex/gpt-5.4',
      imageAttachments: [],
    },
    {
      key: 'u2',
      turnIndex: 1,
      messageIndex: 2,
      text: 'second',
      contentAsHTML: false,
      modelId: 'openai-codex/gpt-5.4',
      imageAttachments: [],
    },
    {
      key: 'u3',
      turnIndex: 2,
      messageIndex: 3,
      text: 'third',
      contentAsHTML: false,
      modelId: 'openai-codex/gpt-5.4',
      imageAttachments: [],
    },
  ], (modelId) => modelId.split('/').pop()?.toUpperCase() ?? modelId)

  assert.deepEqual(events, [
    {
      key: 'model-change-u2',
      beforeUserMessageKey: 'u2',
      fromModelId: 'openai-codex/gpt-5.5',
      toModelId: 'openai-codex/gpt-5.4',
      fromModelLabel: 'GPT-5.5',
      toModelLabel: 'GPT-5.4',
    },
  ])
})

test('buildProviderConnectionStatus reports nulls for missing statuses and bool for known ones', () => {
  assert.deepEqual(buildProviderConnectionStatus(null), {
    pi: true,
  })

  assert.deepEqual(
    buildProviderConnectionStatus({
      pi: { connected: false },
    } as never),
    {
      pi: false,
    },
  )
})

test('buildPendingPermissionSurface hoists the latest permission tool out of transcript runs', () => {
  const firstPermissionTool = {
    kind: 'tool',
    key: 'tool-first',
    runId: 'run-1',
    callId: 'call-first',
    label: 'Run command',
    toolName: 'CodexCommandExec',
    status: 'pending',
      permissionRequest: {
        permissionId: 'perm-first',
        requestId: 'request-1',
        provider: 'pi',
        summary: 'Run first command',
        decisions: [{ id: 'allow_once', label: 'Allow once' }],
      },
  } as const
  const latestPermissionTool = {
    kind: 'tool',
    key: 'tool-latest',
    runId: 'run-1',
    callId: 'call-latest',
    label: 'Run command',
    toolName: 'CodexCommandExec',
    status: 'pending',
      permissionRequest: {
        permissionId: 'perm-latest',
        requestId: 'request-1',
        provider: 'pi',
        summary: 'Run latest command',
        decisions: [{ id: 'allow_once', label: 'Allow once' }],
      },
  } as const
  const completedTool = {
    kind: 'tool',
    key: 'tool-done',
    runId: 'run-1',
    callId: 'call-done',
    label: 'Read',
    toolName: 'Read',
    status: 'completed',
  } as const

  const runs = [{
    key: 'entry-1',
    turnIndex: 0,
    runId: 'run-1',
    items: [
      firstPermissionTool,
      completedTool,
      {
        kind: 'interleaved-explore',
        key: 'interleaved-1',
        runId: 'run-1',
        isActive: true,
        items: [
          { kind: 'thinking-segment', key: 'thinking-1', text: 'checking' },
          latestPermissionTool,
        ],
      },
    ],
  }] as never

  const surface = buildPendingPermissionSurface(runs)

  assert.equal(surface.pendingPermissionItem, latestPermissionTool)
  assert.notEqual(surface.transcriptAgentRuns, runs)
  assert.deepEqual(
    surface.transcriptAgentRuns[0].items.map((item) => item.key),
    ['tool-done', 'interleaved-1'],
  )
  assert.deepEqual(
    (surface.transcriptAgentRuns[0].items[1] as { items: Array<{ key: string }> }).items.map((item) => item.key),
    ['thinking-1'],
  )
})

test('buildPendingPermissionSurface strips resolved synthetic permission lifecycle rows', () => {
  const syntheticPermissionTool = {
    kind: 'tool',
    key: 'tool-permission',
    runId: 'run-1',
    callId: 'permission-perm-1',
    label: 'Run command',
    toolName: 'CodexCommandExec',
    status: 'cancelled',
  } as const
  const realCommandTool = {
    kind: 'tool',
    key: 'tool-real-command',
    runId: 'run-1',
    callId: 'cmd-1',
    label: 'Ran touch /tmp/example',
    toolName: 'CodexCommandExec',
    status: 'completed',
  } as const
  const runs = [{
    key: 'entry-1',
    turnIndex: 0,
    runId: 'run-1',
    items: [{
      kind: 'interleaved-explore',
      key: 'interleaved-1',
      runId: 'run-1',
      isActive: false,
      items: [
        syntheticPermissionTool,
        realCommandTool,
      ],
    }],
  }] as never

  const surface = buildPendingPermissionSurface(runs)

  assert.equal(surface.pendingPermissionItem, null)
  assert.notEqual(surface.transcriptAgentRuns, runs)
  const interleaved = surface.transcriptAgentRuns[0].items[0] as { items: Array<{ key: string }> }
  assert.deepEqual(
    interleaved.items.map((item) => item.key),
    ['tool-real-command'],
  )
})

test('buildPendingPermissionSurface preserves run identity when no approval is pending', () => {
  const runs = [{
    key: 'entry-1',
    turnIndex: 0,
    runId: 'run-1',
    items: [{
      kind: 'assistant',
      key: 'assistant-1',
      runId: 'run-1',
      segmentId: 'segment-1',
      text: 'Done.',
      isFinal: true,
    }],
  }] as never

  const surface = buildPendingPermissionSurface(runs)

  assert.equal(surface.pendingPermissionItem, null)
  assert.equal(surface.transcriptAgentRuns, runs)
})

test('shouldOfferCompletedPlanReply suppresses cancelled completed plans', () => {
  const latestCompletedPlan = {
    item: {
      kind: 'tool',
      key: 'plan-tool-1',
      runId: 'run-1',
      callId: 'plan-1',
      label: 'Plan',
      toolName: 'codexplan',
      status: 'completed',
    },
    markdown: '# Plan',
    title: 'Plan',
    turnIndex: 0,
  } as const

  assert.equal(
    shouldOfferCompletedPlanReply({
      isStreaming: false,
      latestCompletedPlan,
      latestUserTurnIndex: 0,
      handledPlanKey: undefined,
      lastTurnEnd: { ok: true, reason: 'completed' },
    }),
    true,
  )
  assert.equal(
    shouldOfferCompletedPlanReply({
      isStreaming: false,
      latestCompletedPlan,
      latestUserTurnIndex: 0,
      handledPlanKey: undefined,
      lastTurnEnd: { ok: false, reason: 'aborted' },
    }),
    false,
  )
})

test('buildAttachmentNote pluralizes and lists each name', () => {
  assert.equal(buildAttachmentNote([]), '')
  assert.equal(
    buildAttachmentNote([{ originalName: 'one.png' }]),
    'Attached image:\n1. one.png',
  )
  assert.equal(
    buildAttachmentNote([{ originalName: 'a.png' }, { originalName: 'b.png' }]),
    'Attached images:\n1. a.png\n2. b.png',
  )
  assert.equal(
    buildAttachmentNote([{ originalName: 'notes.pdf' }]),
    'Attached file:\n1. notes.pdf',
  )
})

test('getLastUserText finds the last user message and concatenates its text parts', () => {
  const last = getLastUserText([
    { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'first' } as never] } as never,
    { id: 'a1', role: 'assistant', parts: [{ type: 'text', text: 'reply' } as never] } as never,
    {
      id: 'u2',
      role: 'user',
      parts: [
        { type: 'text', text: 'line one' } as never,
        { type: 'text', text: 'line two' } as never,
      ],
    } as never,
    { id: 'a2', role: 'assistant', parts: [] } as never,
  ])
  assert.deepEqual(last, { index: 2, text: 'line one\nline two' })
})

test('getLastUserText returns null when there is no user message', () => {
  assert.equal(getLastUserText([]), null)
  assert.equal(
    getLastUserText([{ id: 'a', role: 'assistant', parts: [] } as never]),
    null,
  )
})

test('getLastUserText returns empty text when the last user message has no text parts', () => {
  const last = getLastUserText([
    { id: 'u', role: 'user', parts: [{ type: 'tool', name: 'Read' } as never] } as never,
  ])
  assert.deepEqual(last, { index: 0, text: '' })
})
