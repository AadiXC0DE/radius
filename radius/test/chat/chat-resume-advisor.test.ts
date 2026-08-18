import assert from 'node:assert/strict'
import test from 'node:test'

import {
  adviseChatResume,
  type ChatResumeAdvisorConversation,
  type ChatResumeAdvisorDependencies,
} from '../../src/main/lib/chat/chat-resume-advisor.ts'
import type { RuntimeAgentResumeCapability } from '../../src/main/lib/agent-runtime/extensions/types.ts'

const NOW = 1_800_000_000_000
const MINUTE = 60_000

function capability(overrides: Partial<RuntimeAgentResumeCapability> = {}): RuntimeAgentResumeCapability {
  return {
    policy: { staleAfterMinutes: 70, minEstimatedTokens: 100_000 },
    billsAgainstUsageLimits: () => true,
    summarizeCommand: '/compact',
    ...overrides,
  }
}

function conversation(overrides: Partial<ChatResumeAdvisorConversation> = {}): ChatResumeAdvisorConversation {
  return {
    sessionId: 'session-1',
    scopeId: 'scope-1',
    persistenceRootPath: '/tmp/scope-1',
    lastMessageAt: NOW - 120 * MINUTE,
    ...overrides,
  }
}

function dependencies(overrides: Partial<ChatResumeAdvisorDependencies> = {}): ChatResumeAdvisorDependencies {
  return {
    getResumeCapability: () => capability(),
    getConversation: () => conversation(),
    // 600k chars ≈ 150k tokens: over the default 100k threshold.
    estimateTranscriptChars: () => 600_000,
    isWarningDismissed: () => false,
    now: () => NOW,
    ...overrides,
  }
}

const REQUEST = { conversationId: 'conversation-1', provider: 'claude-code' }

test('warns for a stale, large, subscription-billed conversation', async () => {
  const advice = await adviseChatResume(REQUEST, dependencies())
  assert.equal(advice.warn, true)
  assert.equal(advice.idleMinutes, 120)
  assert.equal(advice.estimatedTokens, 150_000)
  assert.equal(advice.summarizeCommand, '/compact')
})

test('omits the summarize command when the harness has none', async () => {
  const advice = await adviseChatResume(REQUEST, dependencies({
    getResumeCapability: () => capability({ summarizeCommand: undefined }),
  }))
  assert.equal(advice.warn, true)
  assert.equal(advice.summarizeCommand, undefined)
})

test('never warns for a provider without the resume capability', async () => {
  const advice = await adviseChatResume(REQUEST, dependencies({
    getResumeCapability: () => null,
  }))
  assert.deepEqual(advice, { warn: false })
})

test('respects a persisted dismissal', async () => {
  const advice = await adviseChatResume(REQUEST, dependencies({
    isWarningDismissed: () => true,
  }))
  assert.deepEqual(advice, { warn: false })
})

test('does not warn before the staleness threshold', async () => {
  const advice = await adviseChatResume(REQUEST, dependencies({
    getConversation: () => conversation({ lastMessageAt: NOW - 69 * MINUTE }),
  }))
  assert.deepEqual(advice, { warn: false })
})

test('does not warn when the resume is not billed against usage limits', async () => {
  let estimated = false
  const advice = await adviseChatResume(REQUEST, dependencies({
    getResumeCapability: () => capability({ billsAgainstUsageLimits: () => false }),
    estimateTranscriptChars: () => {
      estimated = true
      return 600_000
    },
  }))
  assert.deepEqual(advice, { warn: false })
  assert.equal(estimated, false, 'transcript scan must not run for API-key lanes')
})

test('does not warn below the token threshold', async () => {
  const advice = await adviseChatResume(REQUEST, dependencies({
    // 200k chars ≈ 50k tokens: under the default 100k threshold.
    estimateTranscriptChars: () => 200_000,
  }))
  assert.deepEqual(advice, { warn: false })
})

test('does not warn for unknown or message-less conversations', async () => {
  assert.deepEqual(
    await adviseChatResume(REQUEST, dependencies({ getConversation: () => null })),
    { warn: false },
  )
  assert.deepEqual(
    await adviseChatResume(REQUEST, dependencies({
      getConversation: () => {
        const entry = conversation()
        delete entry.lastMessageAt
        return entry
      },
    })),
    { warn: false },
  )
})

test('does not warn without a conversation or provider', async () => {
  const shouldNotBeCalled = () => {
    throw new Error('dependency must not be called')
  }
  const inert = dependencies({
    getResumeCapability: shouldNotBeCalled,
    getConversation: shouldNotBeCalled,
  })
  assert.deepEqual(await adviseChatResume({ conversationId: '', provider: 'claude-code' }, inert), { warn: false })
  assert.deepEqual(await adviseChatResume({ conversationId: 'conversation-1', provider: '' }, inert), { warn: false })
})

test('the transcript scan runs only after the cheap checks pass', async () => {
  const calls: string[] = []
  await adviseChatResume(REQUEST, dependencies({
    getResumeCapability: () => {
      calls.push('capability')
      return capability()
    },
    isWarningDismissed: () => {
      calls.push('dismissed')
      return false
    },
    getConversation: () => {
      calls.push('conversation')
      return conversation()
    },
    estimateTranscriptChars: () => {
      calls.push('estimate')
      return 600_000
    },
  }))
  assert.deepEqual(calls, ['capability', 'dismissed', 'conversation', 'estimate'])
})
