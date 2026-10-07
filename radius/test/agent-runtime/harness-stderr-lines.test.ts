import assert from 'node:assert/strict'
import { once } from 'node:events'
import { PassThrough } from 'node:stream'
import test from 'node:test'

import {
  MAX_HARNESS_STDERR_LINE_BYTES as LIMIT,
  readHarnessStderrLines,
} from '../../src/main/lib/agent-runtime/extensions/harness-stderr-lines.ts'

function captureLines() {
  const input = new PassThrough()
  const lines: string[] = []
  const result = { input, lines, dropped: 0 }
  readHarnessStderrLines(input, (line) => lines.push(line), () => { result.dropped += 1 })
  return result
}

async function finish(input: PassThrough) {
  const ended = once(input, 'end')
  input.end()
  await ended
}

test('stderr accepts the byte limit and drops a line one byte over it', async () => {
  const result = captureLines()
  result.input.write(Buffer.alloc(LIMIT, 'a'))
  assert.deepEqual(result.lines, [])
  result.input.write('\r')
  result.input.write('\n')
  result.input.write(Buffer.alloc(LIMIT + 1, 'b'))
  result.input.write('\nrecovered\n')
  await finish(result.input)
  assert.deepEqual(result.lines, ['a'.repeat(LIMIT), 'recovered'])
  assert.equal(result.dropped, 1)
})

test('stderr bounds UTF-8 bytes and preserves characters split between chunks', async () => {
  const result = captureLines()
  const exact = Buffer.from('é'.repeat(LIMIT / 2))
  result.input.write(exact.subarray(0, exact.length - 1))
  result.input.write(exact.subarray(exact.length - 1))
  result.input.write('\n')
  result.input.write(Buffer.from('é'.repeat(LIMIT / 2) + 'é'))
  result.input.write('\nrecovered')
  await finish(result.input)
  assert.deepEqual(result.lines, [exact.toString('utf8'), 'recovered'])
  assert.equal(result.dropped, 1)
})

test('stderr discards an ongoing oversized line once and resumes only after its delimiter', async () => {
  const result = captureLines()
  const chunk = Buffer.alloc(LIMIT, 'x')
  for (let index = 0; index < 256; index += 1) result.input.write(chunk)
  assert.equal(result.dropped, 1, 'detect overflow before a newline or EOF arrives')
  assert.deepEqual(result.lines, [])
  result.input.write('Authorization: Bearer synthetic-secret')
  assert.deepEqual(result.lines, [])
  result.input.write('\r')
  result.input.write('\nrecovered\n')
  await finish(result.input)
  assert.deepEqual(result.lines, ['recovered'])
  assert.equal(result.dropped, 1)
})

test('stderr limits individual lines rather than the aggregate chunk size', async () => {
  const result = captureLines()
  const lines = ['a', 'b', 'c', 'd'].map((char) => char.repeat(LIMIT / 2))
  result.input.write(Buffer.from(lines.join('\n') + '\n'))
  await finish(result.input)
  assert.deepEqual(result.lines, lines)
  assert.equal(result.dropped, 0)
})

test('stderr handles mixed delimiters and flushes a complete UTF-8 tail at EOF', async () => {
  const result = captureLines()
  result.input.write('one\r')
  result.input.write('\ntwo\rthree\n')
  const tail = Buffer.from('café')
  result.input.write(tail.subarray(0, tail.length - 1))
  result.input.write(tail.subarray(tail.length - 1))
  await finish(result.input)
  assert.deepEqual(result.lines, ['one', 'two', 'three', 'café'])
  assert.equal(result.dropped, 0)
})

test('stderr never flushes an oversized final line at EOF', async () => {
  const result = captureLines()
  result.input.write(Buffer.alloc(LIMIT + 1, 'x'))
  result.input.write('Authorization: Bearer synthetic-secret')
  await finish(result.input)
  assert.deepEqual(result.lines, [])
  assert.equal(result.dropped, 1)
})
