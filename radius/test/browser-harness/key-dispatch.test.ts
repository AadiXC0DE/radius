import test from 'node:test'
import assert from 'node:assert/strict'

import { dispatchKeypress, editingCommandsFor, keyDefinition } from '../../src/main/features/browser-harness/page-session/input-dispatch.ts'

test('key definitions carry the virtual key code Chromium needs for default actions and text for printable keys', () => {
  assert.deepEqual(keyDefinition('Enter'), { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' })
  assert.deepEqual(keyDefinition(' '), { key: ' ', code: 'Space', keyCode: 32, text: ' ' })
  assert.deepEqual(keyDefinition('a'), { key: 'a', code: 'KeyA', keyCode: 65, text: 'a' })
  assert.deepEqual(keyDefinition('A'), { key: 'A', code: 'KeyA', keyCode: 65, text: 'A' })
  assert.deepEqual(keyDefinition('?'), { key: '?', code: 'Slash', keyCode: 191, text: '?' })
  assert.deepEqual(keyDefinition('F5'), { key: 'F5', code: 'F5', keyCode: 116 })
  assert.equal(keyDefinition('ArrowDown').keyCode, 40)
})

test('dispatchKeypress sends keyDown with text for printable keys and rawKeyDown for shortcuts', async () => {
  const sent: Array<{ method: string; params: Record<string, unknown> }> = []
  const sendJson = async (method: string, params: Record<string, unknown>) => { sent.push({ method, params }); return {} }

  await dispatchKeypress(sendJson as never, { key: ' ', modifiers: [] })
  assert.equal(sent[0].params.type, 'keyDown')
  assert.equal(sent[0].params.text, ' ')
  assert.equal(sent[0].params.windowsVirtualKeyCode, 32)
  assert.equal(sent[1].params.type, 'keyUp')

  sent.length = 0
  await dispatchKeypress(sendJson as never, { key: 'a', modifiers: ['meta'] })
  assert.equal(sent[0].params.type, 'rawKeyDown')
  assert.equal(sent[0].params.text, undefined)
  assert.equal(sent[0].params.modifiers, 4)

  sent.length = 0
  await dispatchKeypress(sendJson as never, { key: 'Enter', modifiers: [] })
  assert.equal(sent[0].params.text, '\r')
  assert.equal(sent[0].params.windowsVirtualKeyCode, 13)
})

test('Meta/Control editing shortcuts carry Chromium editor commands', async () => {
  assert.deepEqual(editingCommandsFor('a', 4, 'darwin'), ['selectAll'])
  assert.deepEqual(editingCommandsFor('A', 4, 'darwin'), ['selectAll'])
  assert.deepEqual(editingCommandsFor('a', 2, 'darwin'), [])
  assert.deepEqual(editingCommandsFor('a', 2, 'linux'), ['selectAll'])
  assert.deepEqual(editingCommandsFor('z', 4 | 8, 'darwin'), ['redo'])
  assert.deepEqual(editingCommandsFor('v', 4 | 1, 'darwin'), [])
  const sent: Array<{ method: string; params: Record<string, unknown> }> = []
  const sendJson = async (method: string, params: Record<string, unknown>) => { sent.push({ method, params }); return {} }
  await dispatchKeypress(sendJson as never, { key: 'a', modifiers: [process.platform === 'darwin' ? 'meta' : 'control'] })
  assert.deepEqual(sent[0].params.commands, ['selectAll'])
})
