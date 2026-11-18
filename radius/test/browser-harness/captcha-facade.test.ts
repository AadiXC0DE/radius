import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import {
  buildDragPath,
  captchaClickTarget,
  captchaHoldDuration,
  captchaHoldTarget,
  createCaptchaFacade,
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

// captcha.hold, driven with a fake pointer and clock.
function holdHarness(input: { clearsAfterMs?: number; probeMs?: number; signal?: AbortSignal; refuseHeldMovesAfterMs?: number; refuseRelease?: boolean } = {}) {
  const events: string[] = []
  let clock = 0
  let pressedAt: number | null = null
  let releasedAt: number | null = null
  let observed = 0
  const facade = createCaptchaFacade({
    wc: {} as never,
    getObservation: async () => { observed += 1; return {} },
    captureScreenshot: async () => ({}),
    sleep: async (ms) => { clock += ms },
    now: () => clock,
    signal: input.signal,
    pointer: {
      move: async (point, pressed) => {
        if (pressed && input.refuseHeldMovesAfterMs !== undefined && pressedAt !== null && clock - pressedAt >= input.refuseHeldMovesAfterMs) {
          throw new Error('browser_run cell ended; pending input was canceled.')
        }
        events.push(`move ${pressed ? 'held' : 'free'} ${Math.round(point.x)},${Math.round(point.y)}`)
      },
      press: async (point) => { pressedAt = clock; events.push(`press ${point.x},${point.y}`) },
      release: async (point) => {
        if (input.refuseRelease) throw new Error('browser_run cell ended; pending input was canceled.')
        releasedAt = clock; events.push(`release ${point.x},${point.y}`)
      },
      releaseHeld: async () => { releasedAt = clock; events.push('cleanup release') },
    },
    challengePresent: async () => {
      clock += input.probeMs ?? 0
      return input.clearsAfterMs === undefined || pressedAt === null || clock - pressedAt < input.clearsAfterMs
    },
  }) as { hold: (...args: unknown[]) => Promise<{ heldMs: number; cleared: boolean }> }
  return { facade, events, held: () => (releasedAt ?? 0) - (pressedAt ?? 0), observed: () => observed, advance: (ms: number) => { clock += ms } }
}

test('captcha.hold targets the centre of bounds and clamps the duration', () => {
  assert.deepEqual(captchaHoldTarget({ x: 206, y: 488, width: 232, height: 56 }), { x: 322, y: 516 })
  assert.deepEqual(captchaHoldTarget({ x: 280, y: 448 }), { x: 280, y: 448 })
  assert.equal(captchaHoldTarget('button'), null)
  assert.equal(captchaHoldDuration(undefined), 15_000)
  assert.equal(captchaHoldDuration(200), 1_000)
  assert.equal(captchaHoldDuration(90_000), 20_000)
})

test('captcha.hold approaches, presses, holds the full time and releases when the challenge stays', async () => {
  const { facade, events, held, observed } = holdHarness()
  const result = await facade.hold({ x: 200, y: 400, width: 200, height: 60 })
  assert.deepEqual(result, { heldMs: 15_000, cleared: false })
  assert.equal(held(), 15_000)
  const press = events.indexOf('press 300,430')
  assert.ok(press >= 3, 'the pointer moves onto the button before pressing')
  assert.ok(events.slice(0, press).every((event) => event.startsWith('move free')))
  assert.equal(events.at(-1), 'release 300,430')
  assert.ok(events.slice(press + 1, -1).every((event) => event.startsWith('move held')), 'moves during the hold keep the button down')
  // The helper must not read the tree: that would move the diff baseline past
  // a page the model has not seen.
  assert.equal(observed(), 0)
})

test('captcha.hold releases early once the challenge leaves the page', async () => {
  const { facade, held } = holdHarness({ clearsAfterMs: 4_000 })
  const result = await facade.hold({}, { x: 280, y: 448 }, { ms: 15_000 })
  assert.deepEqual(result, { heldMs: 4_000, cleared: true })
  assert.equal(held(), 4_000)
})

test('captcha.hold counts probe time toward the hold, so slow probes cannot stretch it', async () => {
  const { facade, held } = holdHarness({ probeMs: 1_500 })
  const result = await facade.hold({ x: 280, y: 448 }, { ms: 6_000 })
  assert.equal(result.cleared, false)
  assert.ok(held() >= 6_000 && held() < 6_000 + 1_500 + 500, `held ${held()} ms`)
})

test('captcha.hold stops and releases when its cell ends', async () => {
  const aborted = new AbortController()
  const first = holdHarness({ signal: aborted.signal })
  // The cell ends 3 s into the hold.
  const originalHold = first.facade.hold({ x: 280, y: 448 })
  aborted.abort(new Error('browser_run timed out after 8000ms.'))
  await assert.rejects(originalHold, /timed out after 8000ms/)
  assert.equal(first.events.at(-1), 'release 280,448')
  assert.ok(first.held() < 1_000, 'the hold ends at once, not after the full 15 s')

  // Without a signal, the first refused input ends the hold.
  const refused = holdHarness({ refuseHeldMovesAfterMs: 3_000 })
  await assert.rejects(refused.facade.hold({ x: 280, y: 448 }), /cell ended/)
  assert.deepEqual(refused.events.slice(-2), ['release 280,448', 'cleanup release'])
  assert.equal(refused.held(), 3_000)
})

test('captcha.hold rejects a target that is neither bounds nor a point', async () => {
  await assert.rejects(holdHarness().facade.hold('the button'), /captcha\.hold expects/)
})

// Once the cell has ended, the operation lease refuses every input, the
// ordinary release included. The button must still come up.
test('captcha.hold falls back to the cleanup release when the ordinary release is refused', async () => {
  const ended = holdHarness({ refuseHeldMovesAfterMs: 3_000, refuseRelease: true })
  await assert.rejects(ended.facade.hold({ x: 280, y: 448 }), /cell ended/)
  assert.equal(ended.events.at(-1), 'cleanup release')
  assert.equal(ended.events.filter((event) => event === 'cleanup release').length, 1)

  // An ordinary release that works needs no cleanup.
  const normal = holdHarness()
  await normal.facade.hold({ x: 280, y: 448 })
  assert.ok(!normal.events.includes('cleanup release'))
})

test('captcha.hold cleans up when the press itself fails or times out', async () => {
  const events: string[] = []
  const facade = createCaptchaFacade({
    wc: {} as never,
    getObservation: async () => ({}),
    captureScreenshot: async () => ({}),
    sleep: async () => {},
    now: () => 0,
    pointer: {
      move: async () => {},
      press: async () => { events.push('press'); throw new Error('captcha.hold timed out after 8000ms') },
      release: async () => { events.push('release') },
      releaseHeld: async () => { events.push('cleanup release') },
    },
    challengePresent: async () => true,
  }) as { hold: (...args: unknown[]) => Promise<unknown> }
  await assert.rejects(facade.hold({ x: 280, y: 448 }), /timed out after 8000ms/)
  assert.deepEqual(events, ['press', 'release', 'cleanup release'])
})
