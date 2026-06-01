import test from 'node:test'
import assert from 'node:assert/strict'

import {
  getBrowserShellConversationScopeId,
  getBrowserShellConversationScopeKind,
} from '../../src/shared/chat/conversation-scope.ts'

test('conversation scope prefers project path when attached', () => {
  const request = {
    browserTabId: 7,
    profileId: 'default',
    projectPath: '/Users/me/project/',
  }

  assert.equal(getBrowserShellConversationScopeKind(request), 'project')
  assert.equal(getBrowserShellConversationScopeId(request), 'scope:project:/Users/me/project')
})

test('conversation scope uses no-project profile tab scope before project attachment', () => {
  const request = {
    browserTabId: 7,
    profileId: 'default',
  }

  assert.equal(getBrowserShellConversationScopeKind(request), 'no-project')
  assert.equal(getBrowserShellConversationScopeId(request), 'no-project:default:7')
})

test('conversation scope falls back to ephemeral tab scope without profile or project', () => {
  const request = {
    browserTabId: 7,
  }

  assert.equal(getBrowserShellConversationScopeKind(request), 'ephemeral')
  assert.equal(getBrowserShellConversationScopeId(request), 'ephemeral:7')
})
