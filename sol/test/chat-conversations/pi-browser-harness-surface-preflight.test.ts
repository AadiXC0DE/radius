import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  isExplicitPiBrowserHarnessTask,
  isPiBrowserHarnessChatTarget,
} from '../../src/renderer/features/chat/lib/pi-browser-harness-surface-preflight.ts'

const repoRoot = resolve(import.meta.dirname, '../..')

function readSolSource(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

test('Pi browser harness detects chat-page targets without preparing navigation on send', () => {
  assert.equal(
    isPiBrowserHarnessChatTarget({
      provider: 'pi',
      currentBrowserTab: {
        tabId: '7',
        title: 'Chat',
        url: 'browser-shell://chat/?id=chat%3Aabc',
      },
    }),
    true,
  )
  assert.equal(
    isPiBrowserHarnessChatTarget({
      provider: 'pi',
      currentBrowserTab: {
        tabId: '7',
        title: 'Chat',
        url: 'browser-shell://chat/?id=chat%3Aabc',
      },
    }),
    true,
  )
  assert.equal(
    isPiBrowserHarnessChatTarget({
      provider: 'codex',
      currentBrowserTab: {
        tabId: '7',
        title: 'Chat',
        url: 'browser-shell://chat/?id=chat%3Aabc',
      },
    }),
    false,
  )
  assert.equal(
    isPiBrowserHarnessChatTarget({
      provider: 'pi',
      currentBrowserTab: {
        tabId: '7',
        title: 'Example',
        url: 'https://example.com/',
      },
    }),
    false,
  )
})

test('explicit Pi browser harness task detection is narrow enough for project chats', () => {
  assert.equal(isExplicitPiBrowserHarnessTask('Use browser_run to inspect the active tab'), true)
  assert.equal(isExplicitPiBrowserHarnessTask('Call browser_navigate to open https://example.com'), true)
  assert.equal(isExplicitPiBrowserHarnessTask('Open Degree Works and check the audit'), true)
  assert.equal(isExplicitPiBrowserHarnessTask('Refactor the chat surface component'), false)
})

test('Pi browser harness does not move fullscreen chat to side chat on browser_navigate', () => {
  const surfaceSource = readSolSource('src/renderer/features/chat/components/chat-surface.tsx')

  assert.doesNotMatch(surfaceSource, /toolName \|\| ''\)\.toLowerCase\(\) === 'browser_navigate'/)
  assert.doesNotMatch(surfaceSource, /browserNavigateTransitionCallIdsRef/)
  assert.doesNotMatch(surfaceSource, /hostActions\.openDocked\(undefined, activeConversation\.browserTabId\)/)
  assert.doesNotMatch(surfaceSource, /prepareSend:\s*piBrowserHarnessChatTarget/)
  assert.doesNotMatch(surfaceSource, /shouldPreparePiBrowserHarnessSurface/)
  assert.doesNotMatch(surfaceSource, /buildPiBrowserHarnessNewtabBodyPatch/)
})
