import test from 'node:test'
import assert from 'node:assert/strict'

import {
  applyPageZoom,
  nextPageZoomFactor,
  zoomFactorToLevel,
  zoomFactorToPercent,
  zoomLevelToFactor,
} from '../../src/shared/page-zoom.ts'

test('page zoom steps through browser zoom presets', () => {
  assert.equal(nextPageZoomFactor(1, 'in'), 1.1)
  assert.equal(nextPageZoomFactor(1.1, 'in'), 1.25)
  assert.equal(nextPageZoomFactor(1, 'out'), 0.9)
  assert.equal(nextPageZoomFactor(0.9, 'out'), 0.8)
  assert.equal(nextPageZoomFactor(Number.NaN, 'in'), 1.1)
})

test('page zoom applies factor changes to the active web contents target', () => {
  let factor = 1
  const target = {
    getZoomFactor: () => factor,
    setZoomFactor: (next: number) => {
      factor = next
    },
  }

  assert.equal(applyPageZoom(target, 'in'), true)
  assert.equal(factor, 1.1)
  assert.equal(applyPageZoom(target, 'out'), true)
  assert.equal(factor, 1)
  assert.equal(applyPageZoom(target, 'reset'), true)
  assert.equal(factor, 1)
})

test('page zoom formats factors as percentages', () => {
  assert.equal(zoomFactorToPercent(1), 100)
  assert.equal(zoomFactorToPercent(1.25), 125)
  assert.equal(zoomFactorToPercent(Number.NaN), 100)
})

test('reset prefers the native operation that also clears pinch magnification', () => {
  let resets = 0
  const target = {
    resetZoom: () => { resets++ },
    setZoomFactor: () => { assert.fail('layout-only reset leaves pinch zoom behind') },
    setZoomLevel: () => { assert.fail('layout-only reset leaves pinch zoom behind') },
  }
  assert.equal(applyPageZoom(target, 'reset'), true)
  assert.equal(resets, 1)
})

test('page zoom falls back to zoom levels when factor APIs are unavailable', () => {
  let level = 0
  const target = {
    getZoomLevel: () => level,
    setZoomLevel: (next: number) => {
      level = next
    },
  }

  assert.equal(applyPageZoom(target, 'in'), true)
  assert.ok(Math.abs(level - zoomFactorToLevel(1.1)) < 0.000001)
  assert.ok(Math.abs(zoomLevelToFactor(level) - 1.1) < 0.000001)
  assert.equal(applyPageZoom(target, 'out'), true)
  assert.ok(Math.abs(level) < 0.000001)
  assert.equal(applyPageZoom(target, 'reset'), true)
  assert.equal(level, 0)
})
