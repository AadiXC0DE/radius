import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildChatPageUrl,
  buildCodexSubagentPageUrl,
  parseCodexSubagentPageUrl,
  hasInitialChatComposerFocus,
  isChatPageUrl,
  parseChatPageUrl,
  stripInitialChatComposerFocus,
  withInitialChatComposerFocus,
} from '../../src/shared/chat/chat-url.ts'
import {
  buildTerminalPopoutPageUrl,
  parseTerminalPopoutPageUrl,
  TERMINAL_URL,
} from '../../src/shared/internal-pages/urls.ts'

test('subagent split routes preserve scoped parent and independent child identities', () => {
  const url = buildCodexSubagentPageUrl('chat:abc 123', 'child/#?1', 'Output check')
  assert.equal(parseChatPageUrl(url), 'chat:abc 123')
  assert.deepEqual(parseCodexSubagentPageUrl(url), { conversationId: 'chat:abc 123', threadId: 'child/#?1', name: 'Output check' })
  assert.deepEqual(parseCodexSubagentPageUrl(buildCodexSubagentPageUrl('parent', null)), { conversationId: 'parent', threadId: null, name: 'Subagents' })
  assert.equal(parseCodexSubagentPageUrl(buildChatPageUrl('parent')), null)
  assert.equal(parseCodexSubagentPageUrl('https://example.com/?id=parent&subagent=child'), null)
})

test('chat page URLs round-trip durable chat ids', () => {
  const url = buildChatPageUrl('chat:abc 123')

  assert.equal(url, 'radius://chat/?id=chat%3Aabc+123')
  assert.equal(parseChatPageUrl(url), 'chat:abc 123')
})

test('chat page parser rejects non-chat URLs and missing ids', () => {
  const retiredUrl = 'sol://chat/?id=chat%3Aabc'
  assert.equal(parseChatPageUrl('https://example.com'), null)
  assert.equal(parseChatPageUrl(retiredUrl), null)
  assert.equal(isChatPageUrl(retiredUrl), false)
  assert.equal(parseChatPageUrl('radius://newtab/'), null)
  assert.equal(parseChatPageUrl('radius://chat/'), null)
})

test('chat page parser rejects the removed browser-shell scheme', () => {
  assert.equal(parseChatPageUrl('browser-shell://chat/?id=chat%3Aabc'), null)
  assert.equal(isChatPageUrl('browser-shell://chat/?id=chat%3Aabc'), false)
  assert.equal(parseTerminalPopoutPageUrl('browser-shell://terminal/?scopeId=s&conversationId=c&terminalInstanceId=t'), null)
})

test('chat page parser skips web URLs without parsing but keeps URL-parser leniency', () => {
  const RealURL = globalThis.URL
  let parses = 0
  globalThis.URL = new Proxy(RealURL, {
    construct(target, args) {
      parses += 1
      return Reflect.construct(target, args)
    },
  })
  try {
    assert.equal(parseChatPageUrl('https://example.com/?id=a'), null)
    assert.equal(isChatPageUrl('https://chat/?id=a'), false)
    assert.equal(parses, 0)
  } finally {
    globalThis.URL = RealURL
  }
  // `new URL` lowercases the scheme, strips leading C0/space, and drops tab/newline.
  for (const raw of ['RADIUS://chat/?id=a', '  radius://chat/?id=a', '\u0001radius://chat/?id=a', 'ra\tdius://chat/?id=a', 'rad\nius://chat/?id=a']) {
    assert.equal(parseChatPageUrl(raw), 'a', JSON.stringify(raw))
  }
  assert.equal(parseChatPageUrl('xradius://chat/?id=a'), null)
  assert.equal(parseChatPageUrl('radius ://chat/?id=a'), null)
})

test('chat page detector accepts chat URLs even before they have ids', () => {
  assert.equal(isChatPageUrl('radius://chat/'), true)
  assert.equal(isChatPageUrl(buildChatPageUrl('chat:abc')), true)
  assert.equal(isChatPageUrl('radius://chat/?projectAttached=1'), true)
  assert.equal(isChatPageUrl('radius://newtab/'), false)
  assert.equal(isChatPageUrl('https://example.com'), false)
})

test('initial composer focus is a one-navigation chat hint', () => {
  const rawUrl = 'radius://chat/?id=chat%3Aabc'
  const focusedUrl = withInitialChatComposerFocus(rawUrl)

  assert.equal(hasInitialChatComposerFocus(focusedUrl), true)
  assert.equal(parseChatPageUrl(focusedUrl), 'chat:abc')
  assert.equal(stripInitialChatComposerFocus(focusedUrl), rawUrl)
  assert.equal(withInitialChatComposerFocus('https://example.com'), 'https://example.com')
})

test('terminal popout URLs round-trip same-session terminal identity', () => {
  const url = buildTerminalPopoutPageUrl({
    scopeId: 'scope:project:demo',
    conversationId: 'chat:abc 123',
    terminalInstanceId: 'terminal-2',
    projectPath: '/Users/example/demo',
    projectLabel: 'Demo',
    allowHomeDirectory: true,
    transferTerminalTabs: true,
  })

  assert.equal(
    url,
    'radius://terminal/?scopeId=scope%3Aproject%3Ademo&conversationId=chat%3Aabc+123&terminalInstanceId=terminal-2&projectPath=%2FUsers%2Fexample%2Fdemo&projectLabel=Demo&allowHomeDirectory=1&transferTerminalTabs=1',
  )
  assert.equal(TERMINAL_URL, 'radius://terminal/')
  assert.equal(isChatPageUrl(url), false)
  assert.equal(parseChatPageUrl(url), null)
  assert.deepEqual(parseTerminalPopoutPageUrl(url), {
    scopeId: 'scope:project:demo',
    conversationId: 'chat:abc 123',
    terminalInstanceId: 'terminal-2',
    projectPath: '/Users/example/demo',
    projectLabel: 'Demo',
    allowHomeDirectory: true,
    transferTerminalTabs: true,
  })
  assert.equal(parseTerminalPopoutPageUrl(buildChatPageUrl('chat:abc')), null)
})
