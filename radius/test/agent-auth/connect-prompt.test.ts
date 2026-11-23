import assert from 'node:assert/strict'
import test from 'node:test'

import {
  agentConnectPromptForProvider,
  isAgentProviderDisconnected,
} from '../../src/shared/agent-auth/connect-prompt.ts'

const disconnected = false
const connected = true

test('a disconnected Codex asks for the ChatGPT plan and signs in from the banner', () => {
  assert.deepEqual(agentConnectPromptForProvider('codex-bridge', { 'codex-bridge': disconnected }), {
    provider: 'codex-bridge',
    title: 'Connect your ChatGPT plan',
    description: 'Use your ChatGPT plan in Radius.',
    actionLabel: 'Continue with ChatGPT',
    action: 'sign-in',
  })
})

test('a disconnected Claude Code asks for the Claude plan', () => {
  const prompt = agentConnectPromptForProvider('claude-code', { 'claude-code': disconnected })
  assert.equal(prompt?.title, 'Connect your Claude plan')
  assert.equal(prompt?.action, 'sign-in')
})

test('Cursor only takes an API key, so its prompt goes to Settings', () => {
  const prompt = agentConnectPromptForProvider('cursor', { cursor: disconnected })
  assert.equal(prompt?.title, 'Add your Cursor API key')
  assert.equal(prompt?.action, 'settings')
})

test('a provider without its own copy still gets a prompt that leads to Settings', () => {
  const prompt = agentConnectPromptForProvider('pi', { pi: disconnected })
  assert.equal(prompt?.provider, 'pi')
  assert.equal(prompt?.action, 'settings')
})

test('a connected provider is never prompted', () => {
  assert.equal(agentConnectPromptForProvider('codex-bridge', { 'codex-bridge': connected }), null)
})

test('unknown status never holds a message', () => {
  // Before the first status payload, and for a provider the feed does not list.
  assert.equal(agentConnectPromptForProvider('codex-bridge', null), null)
  assert.equal(agentConnectPromptForProvider('codex-bridge', undefined), null)
  assert.equal(agentConnectPromptForProvider('codex-bridge', {}), null)
  assert.equal(agentConnectPromptForProvider('codex-bridge', { 'codex-bridge': null }), null)
  assert.equal(agentConnectPromptForProvider('codex-bridge', { 'claude-code': disconnected }), null)
  assert.equal(agentConnectPromptForProvider('', { 'codex-bridge': disconnected }), null)
  assert.equal(isAgentProviderDisconnected(null, { 'codex-bridge': disconnected }), false)
})
