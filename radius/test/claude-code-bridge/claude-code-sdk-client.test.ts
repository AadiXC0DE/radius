import assert from 'node:assert/strict'
import test from 'node:test'
import { claudeCodeUserMessage } from '../../src/main/lib/claude-code/sdk-client.ts'

test('composer messages carry human provenance and unique IDs for native steering and result correlation', () => {
  const first = claudeCodeUserMessage('Initial prompt')
  const steer = claudeCodeUserMessage('Inspect this image', [{ mimeType: 'image/png', data: 'aW1hZ2U=' }], 'now')
  assert.deepEqual(first.origin, { kind: 'human' })
  assert.deepEqual(steer.origin, { kind: 'human' })
  assert.match(first.uuid!, /^[a-f0-9-]{36}$/)
  assert.notEqual(first.uuid, steer.uuid)
  assert.equal(steer.priority, 'now')
  assert.deepEqual(steer.message.content, [
    { type: 'text', text: 'Inspect this image' },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aW1hZ2U=' } },
  ])
})
