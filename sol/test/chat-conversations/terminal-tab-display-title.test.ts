import assert from 'node:assert/strict'
import test from 'node:test'

import { buildTerminalPopoutPageUrl } from '../../src/shared/internal-pages/urls.ts'
import {
  TERMINAL_PAGE_FAVICON_DATA_URI,
} from '../../src/renderer/features/tabs/lib/chat-page-favicon.ts'
import {
  deriveTerminalTabDisplayMetadata,
  deriveTerminalTabDisplayMetadataForPayload,
} from '../../src/renderer/features/tabs/lib/terminal-tab-display-title.ts'

test('non-terminal tabs do not receive terminal display metadata', () => {
  assert.equal(
    deriveTerminalTabDisplayMetadata('https://example.com'),
    null,
  )
})

test('terminal tab title prefers the project label', () => {
  assert.deepEqual(
    deriveTerminalTabDisplayMetadata(buildTerminalPopoutPageUrl({
      scopeId: 'scope:project:demo',
      conversationId: 'chat:demo',
      terminalInstanceId: 'terminal-1',
      projectPath: '/Users/example/inspector-monorepo',
      projectLabel: 'Inspector',
      allowHomeDirectory: true,
    })),
    {
      displayTitle: 'Inspector',
      displayTitleSource: 'terminal',
      faviconOverride: TERMINAL_PAGE_FAVICON_DATA_URI,
    },
  )
})

test('terminal tab title falls back to the project directory name', () => {
  assert.deepEqual(
    deriveTerminalTabDisplayMetadata(buildTerminalPopoutPageUrl({
      scopeId: 'scope:project:demo',
      conversationId: 'chat:demo',
      terminalInstanceId: 'terminal-1',
      projectPath: '/Users/example/inspector-monorepo/',
    })),
    {
      displayTitle: 'inspector-monorepo',
      displayTitleSource: 'terminal',
      faviconOverride: TERMINAL_PAGE_FAVICON_DATA_URI,
    },
  )
})

test('terminal tab title falls back to Home when no project context is present', () => {
  assert.deepEqual(
    deriveTerminalTabDisplayMetadata(buildTerminalPopoutPageUrl({
      scopeId: 'newtab-terminal',
      conversationId: 'newtab-terminal',
      terminalInstanceId: 'terminal-1',
      allowHomeDirectory: true,
    })),
    {
      displayTitle: 'Home',
      displayTitleSource: 'terminal',
      faviconOverride: TERMINAL_PAGE_FAVICON_DATA_URI,
    },
  )
})

test('terminal tab title follows the live cwd over the original project label', () => {
  assert.deepEqual(
    deriveTerminalTabDisplayMetadataForPayload({
      scopeId: 'scope:project:demo',
      conversationId: 'chat:demo',
      terminalInstanceId: 'terminal-1',
      projectPath: '/Users/example/inspector-monorepo',
      projectLabel: 'Inspector',
      allowHomeDirectory: true,
    }, {
      cwd: '/Users/example/inspector-monorepo/packages/contracts',
      sessionProjectPath: '/Users/example/inspector-monorepo',
    }),
    {
      displayTitle: 'contracts',
      displayTitleSource: 'terminal',
      faviconOverride: TERMINAL_PAGE_FAVICON_DATA_URI,
    },
  )
})

test('terminal tab title keeps Home for an unchanged home-directory session', () => {
  assert.deepEqual(
    deriveTerminalTabDisplayMetadataForPayload({
      scopeId: 'newtab-terminal',
      conversationId: 'newtab-terminal',
      terminalInstanceId: 'terminal-1',
      allowHomeDirectory: true,
    }, {
      cwd: '/Users/example',
      sessionProjectPath: '/Users/example',
    }),
    {
      displayTitle: 'Home',
      displayTitleSource: 'terminal',
      faviconOverride: TERMINAL_PAGE_FAVICON_DATA_URI,
    },
  )
})
