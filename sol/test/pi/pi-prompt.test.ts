import assert from 'node:assert/strict'
import test from 'node:test'

import { preparePiPrompt } from '../../src/main/lib/pi/pi-prompt-builder.ts'
import { buildPiPrompt } from '../../src/main/lib/pi/pi-prompt.ts'
import type { BrowserShellChatStartRequest } from '../../src/shared/chat/contracts.ts'

test('Pi prompt includes browser harness context without global skills wrapper', () => {
  const prompt = buildPiPrompt(
    {
      system: '',
      parts: [{ type: 'text', text: 'audit this page' }],
    },
    [
      '## Browser Harness',
      'Use the browser harness when the user asks you to inspect or operate the active Sol browser tab.',
    ].join('\n'),
  )

  assert.match(prompt, /## Browser Harness/)
  assert.match(prompt, /\[User Request\]\naudit this page/)
  assert.doesNotMatch(prompt, /\[Skills\]/)
  assert.doesNotMatch(prompt, /## Available Skills/)
  assert.doesNotMatch(prompt, /\.codex\/skills/)
  assert.doesNotMatch(prompt, /\.inspector\/skills/)
})

test('Pi prompt keeps explicitly selected skill context from the prepared system block', () => {
  const prompt = buildPiPrompt({
    system: [
      '[Selected Skill Context]',
      '',
      '## /explicit-browser-flow',
      'Use this only because the user selected it.',
    ].join('\n'),
    parts: [{ type: 'text', text: 'run the selected workflow' }],
  })

  assert.match(prompt, /\[Selected Skill Context\]/)
  assert.match(prompt, /## \/explicit-browser-flow/)
  assert.match(prompt, /\[User Request\]\nrun the selected workflow/)
  assert.doesNotMatch(prompt, /\[Skills\]/)
  assert.doesNotMatch(prompt, /## Available Skills/)
})

test('Pi prompt keeps bare /skill commands parseable after adding Sol context', async () => {
  const prepared = await preparePiPrompt({
    requestId: 'rq-skill',
    conversationId: 'conv-skill',
    sessionId: 'sess-skill',
    context: {
      identity: {
        browserTabId: 1,
        conversationId: 'conv-skill',
        sessionId: 'sess-skill',
        scopeId: 'scope:default',
        persistenceRootPath: '/tmp/root',
      },
      runtime: {
        provider: 'pi',
        model: 'm',
        intelligenceLevel: 'xhigh',
        speed: 'standard',
        agentExecutionMode: 'no-project-browsing',
      },
      browserUrl: 'https://example.com',
      openBrowserTabs: [],
    },
    request: {
      scopeId: 'scope:default',
      messages: [
        { id: 'u1', role: 'user', parts: [{ type: 'text', text: '/skill:visual-debug' }] },
      ],
      browserUrl: 'https://example.com',
      openBrowserTabs: [],
    },
  } satisfies BrowserShellChatStartRequest, '/tmp/root')

  assert.ok(prepared)
  const text = prepared.parts.find((part) => part.type === 'text')?.text ?? ''
  assert.match(text, /^\/skill:visual-debug \n\n\[Browser Context\]/)
})
