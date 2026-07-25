import assert from 'node:assert/strict'
import test from 'node:test'

import {
  analyzeSidebarDragFrameRun,
  evaluateSidebarDragFrameBudgets,
  mapWallUnixNsToHostContinuousNs,
  percentile,
} from '../../scripts/lib/sidebar-drag-frame-metrics.mjs'

test('sidebar drag frame benchmark maps renderer wall time onto host continuous time', () => {
  assert.equal(
    mapWallUnixNsToHostContinuousNs(1_500_000_000n, [
      { wallUnixNs: '1000000000', hostContinuousNs: '4000000000' },
      { wallUnixNs: '2000000000', hostContinuousNs: '5000000000' },
    ]),
    4_500_000_000n,
  )
})

test('sidebar drag frame benchmark correlates React ownership with changed and settled frames', () => {
  const result = analyzeSidebarDragFrameRun({
    anchors: [{ wallUnixNs: '1000000000000', hostContinuousNs: '5000000000000' }],
    rendererTimeOriginMs: 1_000_000,
    diagnostics: {
      events: [
        {
          name: 'sidebarDrag.pinnedSurfaceEntered',
          atMs: 10,
          detail: { iteration: 0 },
        },
        {
          name: 'sidebarDrag.pointerToDecision',
          atMs: 11,
          durationMs: 4,
          detail: { iteration: 0 },
        },
        {
          name: 'sidebarDrag.decision',
          atMs: 15,
          durationMs: 3,
          detail: { iteration: 0 },
        },
        {
          name: 'sidebarDrag.pinnedRuntimeMiss',
          atMs: 16,
          detail: { iteration: 0 },
        },
        {
          name: 'sidebarDrag.pointerToReactCommit',
          atMs: 20,
          durationMs: 10,
          detail: { iteration: 0 },
        },
        {
          name: 'sidebarDrag.reactCommit',
          atMs: 20,
          detail: { iteration: 0 },
        },
      ],
    },
    frames: [
      { frame: 1, displayTimeNs: '5000019000000', status: 'complete', contentHash: 'a' },
      { frame: 2, displayTimeNs: '5000025000000', status: 'complete', contentHash: 'b' },
      { frame: 3, displayTimeNs: '5000040000000', status: 'complete', contentHash: 'c' },
      { frame: 4, displayTimeNs: '5000060000000', status: 'complete', contentHash: 'c' },
    ],
  })

  assert.equal(result.samples.length, 1)
  assert.equal(result.samples[0]?.path, 'react-fallback')
  assert.equal(result.samples[0]?.runtimeMissCount, 1)
  assert.equal(result.samples[0]?.capturedChangeFrame, 2)
  assert.equal(result.samples[0]?.settledFrame, 3)
})

test('sidebar drag frame benchmark evaluates explicit latency and fallback budgets', () => {
  assert.equal(percentile([1, 2, 3, 4], 0.95), 4)
  const failures = evaluateSidebarDragFrameBudgets({
    decision: { p95Ms: 5 },
    pointerToCapturedChange: { p95Ms: 45 },
    pointerToDecision: { p95Ms: 12 },
    pointerToVisualSettle: { p95Ms: 190 },
    reactFallbackCount: 3,
  }, {
    maxDecisionP95Ms: 8,
    maxPointerToCapturedChangeP95Ms: 40,
    maxPointerToDecisionP95Ms: 16,
    maxPointerToVisualSettleP95Ms: 200,
    maxReactFallbacks: 0,
  })
  assert.deepEqual(failures, [
    'pointer-to-captured-change p95 45.0ms > 40.0ms',
    'React fallbacks 3 > 0',
  ])
})
