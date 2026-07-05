import assert from 'node:assert/strict'
import test from 'node:test'

import { buildTerminalPopoutPageUrl } from '../../src/shared/internal-pages/urls.ts'
import {
  CLAUDE_CODE_TAB_FAVICON_DATA_URI,
  TERMINAL_PAGE_FAVICON_DATA_URI,
} from '../../src/renderer/features/tabs/lib/chat-page-favicon.ts'
import {
  applyTerminalDisplayToTabMetadata,
  deriveTerminalTabDisplayMetadata,
  deriveTerminalTabDisplayMetadataForPayload,
  deriveTerminalTabDisplayMetadataForTab,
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

test('terminal tab title prefers the live OSC title from the foreground app', () => {
  assert.deepEqual(
    deriveTerminalTabDisplayMetadataForPayload({
      scopeId: 'scope:project:demo',
      conversationId: 'chat:demo',
      terminalInstanceId: 'terminal-1',
      projectPath: '/Users/example/inspector-monorepo',
      projectLabel: 'Inspector',
      allowHomeDirectory: true,
    }, {
      cwd: '/Users/example/inspector-monorepo',
      sessionProjectPath: '/Users/example/inspector-monorepo',
      terminalDisplay: { title: '✳ Fix logout issue on app updates', cliAppId: null },
    }),
    {
      displayTitle: '✳ Fix logout issue on app updates',
      displayTitleSource: 'terminal-osc',
      faviconOverride: TERMINAL_PAGE_FAVICON_DATA_URI,
    },
  )
})

test('terminal tab running Claude Code swaps in the Claude Code favicon', () => {
  assert.deepEqual(
    deriveTerminalTabDisplayMetadataForPayload({
      scopeId: 'scope:project:demo',
      conversationId: 'chat:demo',
      terminalInstanceId: 'terminal-1',
      projectPath: '/Users/example/inspector-monorepo',
      projectLabel: 'Inspector',
      allowHomeDirectory: true,
    }, {
      terminalDisplay: { title: '✳ Fix logout issue on app updates', cliAppId: 'claude-code' },
    }),
    {
      displayTitle: '✳ Fix logout issue on app updates',
      displayTitleSource: 'terminal-osc',
      faviconOverride: CLAUDE_CODE_TAB_FAVICON_DATA_URI,
    },
  )
})

test('terminal tab OSC title overrides a previously derived terminal title', () => {
  const url = buildTerminalPopoutPageUrl({
    scopeId: 'scope:project:demo',
    conversationId: 'chat:demo',
    terminalInstanceId: 'terminal-1',
    projectPath: '/Users/example/inspector-monorepo',
    projectLabel: 'Inspector',
    allowHomeDirectory: true,
  })
  assert.deepEqual(
    deriveTerminalTabDisplayMetadataForTab({
      url,
      displayTitle: 'Inspector',
      displayTitleSource: 'terminal',
    }, {
      terminalDisplay: { title: '✳ Fix logout issue on app updates', cliAppId: 'claude-code' },
    }),
    {
      displayTitle: '✳ Fix logout issue on app updates',
      displayTitleSource: 'terminal-osc',
      faviconOverride: CLAUDE_CODE_TAB_FAVICON_DATA_URI,
    },
  )
})

test('stale OSC title does not outlive the command that set it', () => {
  const url = buildTerminalPopoutPageUrl({
    scopeId: 'scope:project:demo',
    conversationId: 'chat:demo',
    terminalInstanceId: 'terminal-1',
    projectPath: '/Users/example/inspector-monorepo',
    projectLabel: 'Inspector',
    allowHomeDirectory: true,
  })
  // Claude exited: live display state cleared, but the tab still carries the
  // adopted OSC title. The derivation must fall back to the context label
  // instead of re-adopting the stale title.
  assert.deepEqual(
    deriveTerminalTabDisplayMetadataForTab({
      url,
      displayTitle: '✳ Fix logout issue on app updates',
      displayTitleSource: 'terminal-osc',
    }, {}),
    {
      displayTitle: 'Inspector',
      displayTitleSource: 'terminal',
      faviconOverride: TERMINAL_PAGE_FAVICON_DATA_URI,
    },
  )
})

test('context-label terminal titles are still preserved after display state clears', () => {
  const url = buildTerminalPopoutPageUrl({
    scopeId: 'scope:project:demo',
    conversationId: 'chat:demo',
    terminalInstanceId: 'terminal-1',
    projectPath: '/Users/example/inspector-monorepo',
    projectLabel: 'Inspector',
    allowHomeDirectory: true,
  })
  assert.deepEqual(
    deriveTerminalTabDisplayMetadataForTab({
      url,
      displayTitle: 'Home',
      displayTitleSource: 'terminal',
    }, {}),
    {
      displayTitle: 'Home',
      displayTitleSource: 'terminal',
      faviconOverride: TERMINAL_PAGE_FAVICON_DATA_URI,
    },
  )
})

test('fullscreen-dock terminal display overlays chat tab metadata', () => {
  const chatMetadata = {
    displayTitle: 'New Chat',
    displayTitleSource: 'chat' as const,
    faviconOverride: 'data:image/svg+xml,chat',
  }
  assert.deepEqual(
    applyTerminalDisplayToTabMetadata(chatMetadata, {
      title: '✳ Fix logout issue on app updates',
      cliAppId: 'claude-code',
    }),
    {
      displayTitle: '✳ Fix logout issue on app updates',
      displayTitleSource: 'terminal-osc',
      faviconOverride: CLAUDE_CODE_TAB_FAVICON_DATA_URI,
    },
  )

  // Claude detected before it sets a title: favicon swaps, title untouched.
  assert.deepEqual(
    applyTerminalDisplayToTabMetadata(chatMetadata, { title: null, cliAppId: 'claude-code' }),
    {
      displayTitle: 'New Chat',
      displayTitleSource: 'chat',
      faviconOverride: CLAUDE_CODE_TAB_FAVICON_DATA_URI,
    },
  )

  // Cleared display state leaves chat metadata untouched.
  assert.equal(applyTerminalDisplayToTabMetadata(chatMetadata, null), chatMetadata)
  assert.equal(
    applyTerminalDisplayToTabMetadata(chatMetadata, { title: null, cliAppId: null }),
    chatMetadata,
  )
  assert.equal(applyTerminalDisplayToTabMetadata(null, { title: '✳ x', cliAppId: 'claude-code' }), null)
})
