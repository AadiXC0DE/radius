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
      'Use the browser harness when the user asks you to inspect or operate the active Radius browser tab.',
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

function baseChatStartRequest(messageText: string): BrowserShellChatStartRequest {
  return {
    requestId: 'rq-test',
    conversationId: 'conv-test',
    sessionId: 'sess-test',
    context: {
      identity: {
        browserTabId: 1,
        conversationId: 'conv-test',
        sessionId: 'sess-test',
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
      openBrowserTabs: [],
    },
    request: {
      scopeId: 'scope:default',
      messages: [
        { id: 'u1', role: 'user', parts: [{ type: 'text', text: messageText }] },
      ],
      openBrowserTabs: [],
    },
  }
}

test('Pi prompt keeps bare /skill commands parseable after adding Radius context', async () => {
  const request = baseChatStartRequest('/skill:visual-debug')
  request.request.browserUrl = 'https://example.com'
  request.context.browserUrl = 'https://example.com'

  const prepared = await preparePiPrompt(request, '/tmp/root')

  assert.ok(prepared)
  const text = prepared.parts.find((part) => part.type === 'text')?.text ?? ''
  assert.match(text, /^\/skill:visual-debug \n\n\[Browser Context\]/)
})

test('Pi prompt loads an explicitly selected bundled skill after main resolves its path', async () => {
  const request = baseChatStartRequest('Show me the Radius CLI workflow.')
  request.request.mentionContexts = [{
    kind: 'skill',
    path: '/trusted/app/assets/default-skills/radius-cli/SKILL.md',
    commandId: 'radius-cli',
    label: 'radius-cli',
  }]

  const prepared = await preparePiPrompt(request, '/tmp/root')

  assert.ok(prepared)
  assert.match(prepared.system, /\[Selected Skill Context\]/)
  assert.match(prepared.system, /## \/radius-cli/)
  assert.match(prepared.system, /# Radius CLI/)
})

test('Pi prompt rasterizes SVG attachments to PNG and includes SVG source text', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10" fill="red"/></svg>'
  const request = baseChatStartRequest('Describe this attachment.\n\nAttached image:\n1. icon.svg')
  request.request.imageAttachments = [
    {
      id: 'svg-1',
      originalName: 'icon.svg',
      mimeType: 'image/svg+xml',
      dataUrl: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`,
    },
  ]

  const prepared = await preparePiPrompt(request, '/tmp/root')

  assert.ok(prepared)
  assert.equal(prepared.images.length, 1)
  assert.equal(prepared.images[0].mimeType, 'image/png')
  assert.equal(prepared.images[0].originalMimeType, 'image/svg+xml')
  assert.match(prepared.images[0].dataUrl, /^data:image\/png;base64,/)
  const filePart = prepared.parts.find((part) => part.type === 'file')
  assert.equal(filePart?.mime, 'image/png')
  const text = prepared.parts.find((part) => part.type === 'text')?.text ?? ''
  assert.match(text, /Attached SVG source for icon\.svg/)
  assert.match(text, /<svg_source>/)
  assert.match(text, /<circle cx="12" cy="12" r="10" fill="red"\/>/)
  assert.doesNotMatch(text, /\[Attached Files\]/)
})
