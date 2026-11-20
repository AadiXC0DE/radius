/**
 * Page content reaches the agent whichever runtime answers the chat: it is
 * attached to the turn once, and each runner adds the same block to the
 * message it sends.
 */

import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'

import { setRendererTransport } from '../../../src/main/lib/content-fetch/content-fetch-controller.ts'
import { resetTabReadCache } from '../../../src/main/lib/content-fetch/content-fetch-cache.ts'
import { forgetProvidedTabContext } from '../../../src/main/lib/content-fetch/provided-tab-context.ts'
import { attachTabContextForTurn } from '../../../src/main/lib/content-fetch/resolve-tab-attachments.ts'
import { withFullTabContext } from '../../../src/main/lib/content-fetch/tab-context-prompt.ts'
import { buildClaudeCodeTurnInput } from '../../../src/main/lib/claude-code/session-manager.ts'
import { buildCodexTurnInput } from '../../../src/main/lib/codex/codex-bridge-runner.ts'
import type { BrowserShellChatStartRequest } from '../../../src/shared/chat/contracts.ts'

const PAGE_URL = 'https://example.test/article'
const PAGE_TEXT = 'The quarterly figures are in the table below.'
const FULL = /\[Tab Context\]\n.*\n1\. Article — https:\/\/example\.test\/article\n```markdown\nThe quarterly figures are in the table below\.\n```/
const NAMED = /1\. Article — https:\/\/example\.test\/article \[unchanged since it was provided earlier in this conversation\]/

type Runtime = 'claude-code' | 'codex' | 'cursor'

function chatRequest(userMessageIds: string[], provider: Runtime = 'claude-code'): BrowserShellChatStartRequest {
  const history = userMessageIds.flatMap((id) => [
    { id, role: 'user' as const, parts: [{ type: 'text' as const, text: `Question ${id}` }] },
    { id: `${id}-reply`, role: 'assistant' as const, parts: [{ type: 'text' as const, text: 'Answer' }] },
  ]).slice(0, -1)
  return {
    requestId: `rq-${userMessageIds.length}`,
    conversationId: 'conv-1',
    sessionId: 'sess-1',
    context: {
      identity: {
        browserTabId: 1,
        conversationId: 'conv-1',
        sessionId: 'sess-1',
        scopeId: 'scope:default',
        persistenceRootPath: '/tmp/root',
      },
      runtime: {
        provider,
        model: 'm',
        intelligenceLevel: 'xhigh',
        speed: 'standard',
        agentExecutionMode: 'no-project-browsing',
      },
      openBrowserTabs: [],
    },
    request: {
      scopeId: 'scope:default',
      messages: history.slice(-1),
      historyMessages: history,
      tabAttachments: [{ kind: 'browser-tab', tabId: 'tab:42', tabIds: ['tab:42'], url: PAGE_URL, title: 'Article' }],
    },
  } as BrowserShellChatStartRequest
}

function servePage(): void {
  setRendererTransport(async (request) => ({
    ok: true,
    requestId: request.requestId,
    tabId: request.tabId,
    url: PAGE_URL,
    title: 'Article',
    payload: request.mode === 'fingerprint' ? '' : PAGE_TEXT,
    payloadKind: request.mode === 'fingerprint' ? 'fingerprint' : 'markdown',
    payloadBytes: PAGE_TEXT.length,
    fingerprint: PAGE_TEXT,
    readyState: 'complete',
    conversionStrategy: 'convertHTMLToMarkdown',
    linkStyle: 'text',
    durationMs: 1,
  }))
}

/** Run one Claude Code turn to its end and return the message it would send. */
async function claudeTurn(
  userMessageIds: string[],
  outcome: { ok?: boolean; events?: Array<{ payload?: unknown }> } = {},
): Promise<string> {
  const request = chatRequest(userMessageIds)
  const tabContext = await attachTabContextForTurn(request)
  const input = await buildClaudeCodeTurnInput(request)
  tabContext.observe(outcome.events ?? [{ payload: { tool: { kind: 'read' } } }])
  tabContext.end(outcome.ok ?? true)
  return input.text
}

afterEach(() => {
  forgetProvidedTabContext()
  setRendererTransport(null)
  resetTabReadCache()
})

test('a Claude Code message carries the text of the attached page', async () => {
  servePage()
  const request = chatRequest(['u1'])
  await attachTabContextForTurn(request)

  const input = await buildClaudeCodeTurnInput(request)

  assert.match(input.text, /^Question u1\n\n\[Tab Context\]\n/)
  assert.match(input.text, FULL)
})

test('a Codex message carries the text of the attached page', async () => {
  servePage()
  const request = chatRequest(['u1'], 'codex')
  await attachTabContextForTurn(request)

  const prepared = await buildCodexTurnInput({ request })

  assert.equal(prepared.input.length, 2)
  assert.deepEqual(prepared.input[0], { type: 'text', text: 'Question u1', text_elements: [] })
  assert.equal(prepared.input[1]?.type, 'text')
  assert.match(String(prepared.input[1]?.text), FULL)
})

test('a Cursor message carries the text of the attached page', async () => {
  const { buildCursorUserMessage } = await import('../../../src/main/lib/cursor/cursor-agent-runner.ts')
  servePage()
  const request = chatRequest(['u1'], 'cursor')
  await attachTabContextForTurn(request)

  const message = await buildCursorUserMessage(request)

  assert.match(message.text, /^Question u1\n\n\[Tab Context\]\n/)
  assert.match(message.text, FULL)
})

test('a message with no page attached is sent as it was', async () => {
  const request = chatRequest(['u1'])
  delete (request.request as { tabAttachments?: unknown }).tabAttachments
  await attachTabContextForTurn(request)

  assert.equal((await buildClaudeCodeTurnInput(request)).text, 'Question u1')
  assert.deepEqual((await buildCodexTurnInput({ request })).input, [
    { type: 'text', text: 'Question u1', text_elements: [] },
  ])
})

test('the next message about the same page names it instead of repeating it', async () => {
  servePage()
  assert.match(await claudeTurn(['u1']), FULL)

  const second = await claudeTurn(['u1', 'u2'])

  assert.match(second, NAMED)
  assert.doesNotMatch(second, /quarterly figures/)
})

test('a turn that failed is not referred back to', async () => {
  servePage()
  await claudeTurn(['u1'], { ok: false })

  assert.match(await claudeTurn(['u1', 'u2']), FULL)
})

test('after the agent compacts its history the page is sent again', async () => {
  servePage()
  await claudeTurn(['u1'])
  const compaction = [{ payload: { toolName: 'Compaction', tool: { kind: 'compaction' } } }]

  // The turn that compacts still names the page: it was built before the
  // compaction. Nothing it sent, or anything before it, is trusted afterwards.
  assert.match(await claudeTurn(['u1', 'u2'], { events: compaction }), NAMED)
  assert.match(await claudeTurn(['u1', 'u2', 'u3']), FULL)
  assert.match(await claudeTurn(['u1', 'u2', 'u3', 'u4']), NAMED)
})

test('another agent taking over the conversation is given the page itself', async () => {
  servePage()
  await claudeTurn(['u1'])

  const request = chatRequest(['u1', 'u2'], 'codex')
  await attachTabContextForTurn(request)
  const prepared = await buildCodexTurnInput({ request })

  assert.match(String(prepared.input[1]?.text), FULL)
})

test('an agent that starts without the earlier history is given the page itself', async () => {
  servePage()
  await claudeTurn(['u1'])
  const request = chatRequest(['u1', 'u2'])
  await attachTabContextForTurn(request)
  const built = (await buildClaudeCodeTurnInput(request)).text
  assert.match(built, NAMED)

  // The runner found no session to resume: what the message names, this agent never saw.
  const rewritten = withFullTabContext(built, request)

  assert.match(rewritten, /^Question u2\n\n\[Tab Context\]\n/)
  assert.match(rewritten, FULL)
  assert.doesNotMatch(rewritten, /unchanged since/)
})

test('a message that already carries its pages in full, or carries none, is left alone', async () => {
  servePage()
  const first = chatRequest(['u1'])
  await attachTabContextForTurn(first)
  const built = (await buildClaudeCodeTurnInput(first)).text
  assert.equal(withFullTabContext(built, first), built)

  const bare = chatRequest(['u1'])
  delete (bare.request as { tabAttachments?: unknown }).tabAttachments
  assert.equal(withFullTabContext('Question u1', bare), 'Question u1')
  // Text the block is not part of (an image caption, a file list) is not touched.
  assert.equal(withFullTabContext('Referenced files:\n- a.ts', first), 'Referenced files:\n- a.ts')
})
