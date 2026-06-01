import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import {
  buildDragPath,
  captchaClickTarget,
} from '../../src/main/features/browser-harness/user-runtime/facades/captcha.ts'
import {
  aggregateOcrResponseText,
  resolveVisualModel,
  runVisualOcr,
  CAPTCHA_OCR_PROMPT,
} from '../../src/main/features/browser-harness/user-runtime/captcha-ocr.ts'

test('captchaClickTarget clicks 15% in from the left at vertical center', () => {
  const target = captchaClickTarget({ x: 100, y: 200, width: 200, height: 60 })
  assert.equal(target.x, 100 + 200 * 0.15)
  assert.equal(target.y, 200 + 60 / 2)
})

test('buildDragPath produces steps+1 linearly interpolated points anchored at the endpoints', () => {
  const path20 = buildDragPath({ x: 0, y: 0 }, { x: 100, y: 50 }, 20)
  assert.equal(path20.length, 21)
  assert.deepEqual(path20[0], { x: 0, y: 0 })
  assert.deepEqual(path20[20], { x: 100, y: 50 })
  // midpoint
  assert.deepEqual(path20[10], { x: 50, y: 25 })
})

test('buildDragPath honors a custom step count', () => {
  const path = buildDragPath({ x: 10, y: 10 }, { x: 110, y: 10 }, 40)
  assert.equal(path.length, 41)
  assert.deepEqual(path[0], { x: 10, y: 10 })
  assert.deepEqual(path[40], { x: 110, y: 10 })
})

test('buildDragPath clamps non-finite or non-positive step counts to 1 segment', () => {
  const fallback = buildDragPath({ x: 0, y: 0 }, { x: 4, y: 4 }, 0)
  assert.equal(fallback.length, 2)
  assert.deepEqual(fallback[0], { x: 0, y: 0 })
  assert.deepEqual(fallback[1], { x: 4, y: 4 })
})

test('resolveVisualModel honors the INSPECTOR_CAPTCHA_VISUAL_MODEL env override', () => {
  const original = process.env.INSPECTOR_CAPTCHA_VISUAL_MODEL
  try {
    process.env.INSPECTOR_CAPTCHA_VISUAL_MODEL = 'gpt-4o'
    assert.equal(resolveVisualModel(), 'gpt-4o')
    delete process.env.INSPECTOR_CAPTCHA_VISUAL_MODEL
    assert.equal(typeof resolveVisualModel(), 'string')
    assert.ok(resolveVisualModel().length > 0)
  } finally {
    if (original === undefined) delete process.env.INSPECTOR_CAPTCHA_VISUAL_MODEL
    else process.env.INSPECTOR_CAPTCHA_VISUAL_MODEL = original
  }
})

test('aggregateOcrResponseText concatenates response.output_text.delta events', () => {
  const events = [
    { type: 'response.created' },
    { type: 'response.output_text.delta', delta: 'xK' },
    { type: 'response.output_text.delta', delta: '7m' },
    { type: 'response.output_text.delta', delta: '2' },
    { type: 'response.output_text.done', text: 'xK7m2' },
  ]
  assert.equal(aggregateOcrResponseText(events), 'xK7m2')
})

test('aggregateOcrResponseText falls back to output_text.done text when no deltas were seen', () => {
  const events = [
    { type: 'response.created' },
    { type: 'response.output_text.done', text: 'fallback' },
  ]
  assert.equal(aggregateOcrResponseText(events), 'fallback')
})

test('runVisualOcr returns null when no Codex credential is available', async () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'captcha-ocr-no-cred-'))
  const originalAgentDir = process.env.PI_CODING_AGENT_DIR
  const originalWarn = console.warn
  console.warn = () => {}
  try {
    process.env.PI_CODING_AGENT_DIR = tmp
    const result = await runVisualOcr({ mimeType: 'image/png', base64: 'AAAA' })
    assert.equal(result, null)
  } finally {
    console.warn = originalWarn
    if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = originalAgentDir
  }
})

test('CAPTCHA_OCR_PROMPT matches the Aside prompt verbatim', () => {
  assert.equal(
    CAPTCHA_OCR_PROMPT,
    'Read the distorted/styled text in this image from left to right.\nRespond with ONLY the characters in order. No quotes, no explanation.',
  )
})
