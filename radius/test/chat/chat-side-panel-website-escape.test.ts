import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { shouldCloseChatPanelForWebsiteKeybinding } from '../../src/renderer/features/chat/components/chat-side-panel.helpers.ts'
import {
  hasActiveChatTurn,
  resetActiveChatTurnsForTest,
  retainActiveChatTurn,
} from '../../src/renderer/features/chat/transport/active-chat-turns.ts'

const root = join(import.meta.dirname, '../..')

test('page-forwarded Escape closes the panel only when idle and unconsumed', () => {
  assert.equal(
    shouldCloseChatPanelForWebsiteKeybinding({ accelerator: 'Esc', defaultPrevented: false, conversationTurnActive: false }),
    true,
  )
  assert.equal(
    shouldCloseChatPanelForWebsiteKeybinding({ accelerator: 'Esc', defaultPrevented: true, conversationTurnActive: false }),
    false,
    'a page that consumed Escape (modal dismissed) keeps the panel',
  )
  assert.equal(
    shouldCloseChatPanelForWebsiteKeybinding({ accelerator: 'Esc', defaultPrevented: false, conversationTurnActive: true }),
    false,
    'mid-turn Escape from a page is the agent\'s, not a close request',
  )
  assert.equal(
    shouldCloseChatPanelForWebsiteKeybinding({ accelerator: 'Command+Esc', defaultPrevented: false, conversationTurnActive: false }),
    false,
  )
  assert.equal(
    shouldCloseChatPanelForWebsiteKeybinding({ accelerator: undefined, defaultPrevented: false, conversationTurnActive: false }),
    false,
  )
})

test('active chat turns are reference counted per conversation and turn', () => {
  resetActiveChatTurnsForTest()
  assert.equal(hasActiveChatTurn('c1'), false)
  const releaseA = retainActiveChatTurn('c1', 't1')
  const releaseB = retainActiveChatTurn('c1', 't1')
  const releaseC = retainActiveChatTurn('c1', 't2')
  assert.equal(hasActiveChatTurn('c1'), true)
  releaseA()
  releaseA()
  assert.equal(hasActiveChatTurn('c1'), true, 'double release of one holder must not drop the other holders')
  releaseB()
  assert.equal(hasActiveChatTurn('c1'), true, 'another turn is still observed')
  releaseC()
  assert.equal(hasActiveChatTurn('c1'), false)
  assert.equal(hasActiveChatTurn('other'), false)
  assert.equal(hasActiveChatTurn(null), false)
  resetActiveChatTurnsForTest()
})

test('side panel routes page-forwarded shortcuts through the guarded helper', () => {
  const source = readFileSync(join(root, 'src/renderer/features/chat/components/chat-side-panel.tsx'), 'utf8')
  assert.match(source, /shouldCloseChatPanelForWebsiteKeybinding\(\{/)
  assert.match(source, /conversationTurnActive: hasActiveChatTurn\(/)
  assert.doesNotMatch(
    source,
    /detail\?\.accelerator !== 'Esc'\) return\s*\n\s*closeForEscape\(Boolean\(detail\.defaultPrevented\)\)/,
    'the unguarded Escape close must not come back',
  )
})

test('content viewport drops page-forwarded shortcuts while the harness is injecting keys into that tab', () => {
  const source = readFileSync(join(root, 'src/renderer/features/contentview/components/content-viewport.tsx'), 'utf8')
  const forwardIndex = source.indexOf('new CustomEvent<WebsiteKeybindingEventDetail>(WEBSITE_KEYBINDING_EVENT')
  const guardIndex = source.indexOf('isSyntheticInputActiveFor(webContents.id)')
  assert.ok(guardIndex > 0, 'synthetic-input gate is consulted')
  assert.ok(guardIndex < forwardIndex, 'the gate runs before the website keybinding is re-dispatched')
})

test('every CDP key dispatch path announces its target first', () => {
  const pageSession = readFileSync(join(root, 'src/main/features/browser-harness/page-session/browser-page-session.ts'), 'utf8')
  // The start announce is the first statement of dispatchKeypress, ahead of the
  // settle plumbing and the CDP dispatch itself.
  assert.match(pageSession, /dispatchKeypress\(input: BrowserPageKeypressInput\): Promise<void> \{\s*\n(\s*\/\/[^\n]*\n)*\s*announceSyntheticKeyInput\(this\.wc\)\s*\n\s*let settled = false/)
  // …and settles the mute once the renderer has acknowledged the key.
  assert.match(pageSession, /return dispatchKeypress\([^\n]*\)\.finally\(settle\)/)
  assert.match(pageSession, /const capTimer = setTimeout\(settle, BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MAX_MS\)/)
  assert.match(pageSession, /announceSyntheticKeyInput\(this\.wc, \{ phase: 'end' \}\)/)
  const figma = readFileSync(join(root, 'src/main/features/browser-harness/operations/figma-copy-svg.ts'), 'utf8')
  assert.match(figma, /announceSyntheticKeyInput\(page\.wc\)\s*\n\s*await page\.cdp\.sendJson\('Input\.dispatchKeyEvent'/)
  assert.match(figma, /type: 'keyUp'[^\n]*\n\s*announceSyntheticKeyInput\(page\.wc, \{ phase: 'end' \}\)/)
})
