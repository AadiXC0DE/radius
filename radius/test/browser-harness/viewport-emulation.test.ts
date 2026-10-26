import test from 'node:test'
import assert from 'node:assert/strict'

import {
  AGENT_DESKTOP_VIEWPORT,
  computeDesktopViewportPlan,
  documentScreenshotClip,
  isDesktopViewportEnabled,
  letterboxScreenshotClip,
  paneSizeFrom,
  scaleInputParams,
  surfaceScreenshotRect,
} from '../../src/main/features/browser-harness/page-session/viewport-emulation.ts'

test('a docked-chat pane (616x778) gets a 1024x640 letterbox scaled to the pane width', () => {
  const plan = computeDesktopViewportPlan({ width: 616, height: 778 })
  assert.ok(plan)
  assert.equal(plan.params.width, AGENT_DESKTOP_VIEWPORT.width)
  assert.equal(plan.params.height, AGENT_DESKTOP_VIEWPORT.height)
  assert.equal(plan.params.mobile, false)
  assert.equal(plan.params.deviceScaleFactor, 0)
  assert.equal(plan.params.screenWidth, 1024)
  assert.equal(plan.params.screenHeight, 640)
  assert.equal(plan.params.scale, 616 / 1024)
  // The native view must keep the pane's size; only Blink's layout viewport changes.
  assert.equal(plan.params.dontSetVisibleSize, true)
  assert.equal(plan.inputScale, 616 / 1024)
  // Rendered frame: 616 wide, ~385 tall, top-aligned in the pane.
  assert.equal(Math.round(1024 * plan.inputScale), 616)
  assert.equal(Math.round(640 * plan.inputScale), 385)
})

test('letterbox screenshots are clipped to the emulated viewport and scaled to the pane', () => {
  const plan = computeDesktopViewportPlan({ width: 616, height: 778 })
  assert.ok(plan)
  // Whole emulated viewport, scaled so Chromium sizes the capture view to 616×385 (fits the pane).
  assert.deepEqual(letterboxScreenshotClip(plan.params, plan.inputScale), {
    x: 0, y: 0, width: 1024, height: 640, scale: 616 / 1024,
  })
  // A crop keeps its CSS-pixel rectangle and picks up the same scale.
  assert.deepEqual(letterboxScreenshotClip(plan.params, plan.inputScale, { x: 100, y: 50, width: 400, height: 300 }), {
    x: 100, y: 50, width: 400, height: 300, scale: 616 / 1024,
  })
  // No scaled override (plain page, or background emulation at scale 1): default capture path.
  assert.equal(letterboxScreenshotClip(null, 1), null)
  assert.equal(letterboxScreenshotClip({ width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, 1), null)
})

test('a pane that is already desktop width is left alone', () => {
  assert.equal(computeDesktopViewportPlan({ width: 1024, height: 700 }), null)
  assert.equal(computeDesktopViewportPlan({ width: 1440, height: 900 }), null)
})

test('scrolled screenshots use document coordinates for full letterbox and viewport crops', () => {
  const plan = computeDesktopViewportPlan({ width: 616, height: 778 })!
  const scroll = { scrollX: 45.5, scrollY: 1036.25 }
  assert.deepEqual(letterboxScreenshotClip(plan.params, plan.inputScale, undefined, scroll), {
    x: 45.5, y: 1036.25, width: 1024, height: 640, scale: 616 / 1024,
  })
  const crop = { x: 100, y: 50, width: 400, height: 300 }
  assert.deepEqual(letterboxScreenshotClip(plan.params, plan.inputScale, crop, scroll), {
    x: 145.5, y: 1086.25, width: 400, height: 300, scale: 616 / 1024,
  })
  assert.deepEqual(documentScreenshotClip(crop, scroll), {
    x: 145.5, y: 1086.25, width: 400, height: 300, scale: 1,
  })
})

test('surface copies stay viewport-relative and scale both crop edges to widget DIPs', () => {
  const scale = 616 / 1024
  assert.deepEqual(surfaceScreenshotRect({ x: 0, y: 0, width: 1024, height: 640 }, scale), {
    x: 0, y: 0, width: 616, height: 385,
  })
  assert.deepEqual(surfaceScreenshotRect({ x: 579, y: 262, width: 100, height: 100 }, scale), {
    x: 348, y: 158, width: 60, height: 60,
  })
  assert.deepEqual(surfaceScreenshotRect({ x: 23, y: 45, width: 100, height: 80 }, 1), {
    x: 23, y: 45, width: 100, height: 80,
  })
  assert.deepEqual(surfaceScreenshotRect({ x: 1.1, y: 1.1, width: 0.1, height: 0.1 }, 0.5), {
    x: 1, y: 1, width: 1, height: 1,
  })
})

test('a short pane fits by height instead of width', () => {
  const plan = computeDesktopViewportPlan({ width: 616, height: 300 })
  assert.ok(plan)
  assert.equal(plan.inputScale, 300 / 640)
})

test('unmeasurable panes produce no plan', () => {
  assert.equal(computeDesktopViewportPlan(null), null)
  assert.equal(computeDesktopViewportPlan({ width: 0, height: 778 }), null)
  assert.equal(paneSizeFrom('https://example.com/'), null)
  assert.equal(paneSizeFrom({ width: 'x', height: 10 }), null)
  assert.deepEqual(paneSizeFrom({ width: 616.4, height: 777.6 }), { width: 616, height: 778 })
})

test('mouse coordinates are rescaled to widget pixels; deltas and other methods pass through', () => {
  const scale = 0.5
  assert.deepEqual(
    scaleInputParams('Input.dispatchMouseEvent', { type: 'mousePressed', x: 950, y: 590, button: 'left' }, scale),
    { type: 'mousePressed', x: 475, y: 295, button: 'left' },
  )
  assert.deepEqual(
    scaleInputParams('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 300, y: 200, deltaX: 0, deltaY: 100 }, scale),
    { type: 'mouseWheel', x: 150, y: 100, deltaX: 0, deltaY: 100 },
  )
  const key = { type: 'keyDown', key: 'a', text: 'a' }
  assert.equal(scaleInputParams('Input.dispatchKeyEvent', key, scale), key)
  assert.deepEqual(
    scaleInputParams('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 10, y: 20 }] }, scale),
    { type: 'touchStart', touchPoints: [{ x: 5, y: 10 }] },
  )
  const untouched = { type: 'mousePressed', x: 1, y: 2 }
  assert.equal(scaleInputParams('Input.dispatchMouseEvent', untouched, 1), untouched)
})

test('desktop viewport emulation requires explicit opt-in', () => {
  assert.equal(isDesktopViewportEnabled({}), false)
  assert.equal(isDesktopViewportEnabled({ INSPECTOR_AGENT_DESKTOP_VIEWPORT: '1' }), true)
  assert.equal(isDesktopViewportEnabled({ INSPECTOR_AGENT_DESKTOP_VIEWPORT: '0' }), false)
  assert.equal(isDesktopViewportEnabled({ INSPECTOR_AGENT_DESKTOP_VIEWPORT: 'off' }), false)
  for (const value of ['', 'false', 'unexpected']) assert.equal(isDesktopViewportEnabled({ INSPECTOR_AGENT_DESKTOP_VIEWPORT: value }), false)
  for (const value of ['true', 'on', ' ON ']) assert.equal(isDesktopViewportEnabled({ INSPECTOR_AGENT_DESKTOP_VIEWPORT: value }), true)
})
