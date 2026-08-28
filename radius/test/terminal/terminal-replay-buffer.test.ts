import assert from 'node:assert/strict'
import test from 'node:test'

import { TerminalReplayBuffer } from '../../src/main/lib/terminal/terminal-replay-buffer.ts'

test('terminal replay cursor returns output emitted after the start snapshot', () => {
  const replay = new TerminalReplayBuffer(1024)
  replay.append('startup')
  const startSnapshot = replay.snapshot()

  replay.append('-during-subscribe')

  assert.deepEqual(startSnapshot, { cursor: 7, data: 'startup' })
  assert.equal(replay.dataSince(startSnapshot.cursor), '-during-subscribe')
})

test('terminal replay cursor returns the retained tail when the gap exceeds capacity', () => {
  const replay = new TerminalReplayBuffer(8)
  replay.append('1234')
  const startCursor = replay.snapshot().cursor

  replay.append('567890abcdef')

  assert.deepEqual(replay.snapshot(), { cursor: 16, data: '90abcdef' })
  assert.equal(replay.dataSince(startCursor), '90abcdef')
})
