import test from 'node:test'
import assert from 'node:assert/strict'

import {
  getActiveTrayDownload,
  getVisibleTrayDownloads,
  shouldShowDownloadsButton,
  DOWNLOADS_BUTTON_COMPLETED_AFFORDANCE_MS,
  DOWNLOADS_TRAY_RECENCY_MS,
} from '../../src/shared/downloads/visibility.ts'
import type {
  DownloadRecord,
  DownloadSnapshotState,
  DownloadStatus,
} from '../../src/shared/downloads/types.ts'

const NOW = Date.UTC(2026, 5, 1, 12, 0, 0)

function statusForState(state: DownloadSnapshotState): DownloadStatus {
  return state === 'active' ? 'progressing' : state
}

function record(
  id: string,
  state: DownloadSnapshotState,
  startedAt: number,
  overrides: Partial<DownloadRecord> = {},
): DownloadRecord {
  const receivedBytes = overrides.receivedBytes ?? (state === 'completed' ? 100 : 50)
  const totalBytes = overrides.totalBytes ?? 100
  const progressTotalBytes = totalBytes > 0 ? totalBytes : null
  const fraction = progressTotalBytes === null
    ? null
    : state === 'completed'
      ? 1
      : Math.max(0, Math.min(1, receivedBytes / progressTotalBytes))

  return {
    id,
    url: `https://example.test/${id}`,
    filename: `${id}.bin`,
    savePath: `/tmp/${id}.bin`,
    state,
    progress: {
      receivedBytes,
      totalBytes: progressTotalBytes,
      bytesPerSecond: state === 'active' ? 10 : 0,
      fraction,
    },
    capabilities: {
      canPause: state === 'active',
      canResume: state === 'paused',
      canCancel: state === 'active' || state === 'paused',
      canOpen: state === 'completed',
      canShowInFolder: state === 'completed',
    },
    lifecycleStage: state === 'active'
      ? 'downloading'
      : state === 'completed'
        ? 'completed'
        : state,
    receivedBytes,
    totalBytes,
    bytesPerSecond: state === 'active' ? 10 : 0,
    status: statusForState(state),
    startedAt,
    ...(state === 'completed' ? { completedAt: startedAt } : {}),
    ...overrides,
  }
}

test('tray hides terminal downloads outside the 24 hour recent window', () => {
  const oldCompleted = record(
    'old-complete',
    'completed',
    NOW - DOWNLOADS_TRAY_RECENCY_MS - 1,
  )
  const visible = getVisibleTrayDownloads([oldCompleted], NOW)

  assert.deepEqual(visible, [])
  assert.equal(shouldShowDownloadsButton([oldCompleted], NOW), false)
  assert.equal(getActiveTrayDownload(visible), null)
})

test('toolbar button follows the tray recent terminal history window', () => {
  const recentCompleted = record(
    'recent-complete',
    'completed',
    NOW - DOWNLOADS_TRAY_RECENCY_MS + 1,
  )
  const visible = getVisibleTrayDownloads([recentCompleted], NOW)

  assert.deepEqual(visible.map((item) => item.id), ['recent-complete'])
  assert.equal(shouldShowDownloadsButton([recentCompleted], NOW), true)
})

test('completed downloads keep the toolbar affordance while they are tray-recent', () => {
  const completed = record(
    'complete',
    'completed',
    NOW - DOWNLOADS_BUTTON_COMPLETED_AFFORDANCE_MS + 1,
  )

  assert.deepEqual(getVisibleTrayDownloads([completed], NOW).map((item) => item.id), ['complete'])
  assert.equal(shouldShowDownloadsButton([completed], NOW), true)
})

test('failed and cancelled recent downloads keep the toolbar button available', () => {
  const failed = record('failed', 'failed', NOW - 10_000)
  const cancelled = record('cancelled', 'cancelled', NOW - 20_000)

  assert.deepEqual(
    getVisibleTrayDownloads([failed, cancelled], NOW).map((item) => item.id),
    ['failed', 'cancelled'],
  )
  assert.equal(shouldShowDownloadsButton([failed, cancelled], NOW), true)
})

test('freshly imported terminal downloads stay recent without rewriting completion time', () => {
  const oldImported = record(
    'old-imported',
    'completed',
    NOW - DOWNLOADS_TRAY_RECENCY_MS - 7 * 24 * 60 * 60 * 1000,
    {
      completedAt: NOW - DOWNLOADS_TRAY_RECENCY_MS - 7 * 24 * 60 * 60 * 1000,
      importedAt: NOW - 10_000,
    },
  )
  const visible = getVisibleTrayDownloads([oldImported], NOW)

  assert.deepEqual(visible.map((item) => item.id), ['old-imported'])
  assert.equal(visible[0]?.completedAt, oldImported.completedAt)
  assert.equal(shouldShowDownloadsButton([oldImported], NOW), true)
})

test('downloads trigger does not derive completion from byte progress', () => {
  const activeFullBytes = record('active-full-bytes', 'active', NOW, {
    receivedBytes: 100,
    totalBytes: 100,
    progress: {
      receivedBytes: 100,
      totalBytes: 100,
      bytesPerSecond: 10,
      fraction: 1,
    },
  })
  const visible = getVisibleTrayDownloads([activeFullBytes], NOW)

  assert.deepEqual(visible.map((item) => item.id), ['active-full-bytes'])
  assert.equal(shouldShowDownloadsButton([activeFullBytes], NOW), true)
  assert.equal(getActiveTrayDownload(visible)?.id, 'active-full-bytes')
})

test('unknown total bytes never imply completion', () => {
  const activeUnknownTotal = record('active-unknown-total', 'active', NOW, {
    receivedBytes: 4096,
    totalBytes: 0,
    progress: {
      receivedBytes: 4096,
      totalBytes: null,
      bytesPerSecond: 0,
      fraction: null,
    },
  })

  assert.deepEqual(getVisibleTrayDownloads([activeUnknownTotal], NOW).map((item) => item.id), ['active-unknown-total'])
  assert.equal(shouldShowDownloadsButton([activeUnknownTotal], NOW), true)
})

test('active downloads stay surfaced ahead of recent terminal items', () => {
  const active = record('active', 'active', NOW - 2000)
  const completed = record('complete', 'completed', NOW - 1000)
  const visible = getVisibleTrayDownloads([completed, active], NOW)

  assert.deepEqual(visible.map((item) => item.id), ['active', 'complete'])
  assert.equal(getActiveTrayDownload(visible)?.id, 'active')
})

test('prompted downloads stay hidden until the user confirms a target path', () => {
  const awaitingConfirmation = record('prompt-pending', 'active', NOW, {
    filename: 'suggested-name.png',
    savePath: '',
    file: {
      filename: 'suggested-name.png',
      displayFilename: 'suggested-name.png',
      savePath: '',
      targetPath: '',
      targetDisposition: 'prompt',
    },
  })
  const cancelledBeforeConfirmation = record('prompt-cancelled', 'cancelled', NOW + 1, {
    savePath: '',
    file: {
      filename: 'suggested-name.png',
      displayFilename: 'suggested-name.png',
      savePath: '',
      targetPath: '',
      targetDisposition: 'prompt',
    },
  })
  const confirmed = record('prompt-confirmed', 'active', NOW + 2, {
    filename: 'chosen-name.png',
    savePath: '/tmp/chosen-name.png',
    file: {
      filename: 'chosen-name.png',
      displayFilename: 'chosen-name.png',
      savePath: '/tmp/chosen-name.png',
      targetPath: '/tmp/chosen-name.png',
      targetDisposition: 'prompt',
    },
  })

  assert.deepEqual(getVisibleTrayDownloads([awaitingConfirmation], NOW), [])
  assert.equal(getActiveTrayDownload([awaitingConfirmation]), null)
  assert.equal(shouldShowDownloadsButton([awaitingConfirmation], NOW), false)
  assert.deepEqual(getVisibleTrayDownloads([cancelledBeforeConfirmation], NOW), [])
  assert.deepEqual(
    getVisibleTrayDownloads([awaitingConfirmation, cancelledBeforeConfirmation, confirmed], NOW)
      .map((item) => item.id),
    ['prompt-confirmed'],
  )
  assert.equal(getActiveTrayDownload([awaitingConfirmation, confirmed])?.id, 'prompt-confirmed')
})

test('resumable interrupted downloads stay visible until handled', () => {
  const interrupted = record('resume-me', 'interrupted', NOW - DOWNLOADS_TRAY_RECENCY_MS - 1, {
    capabilities: {
      canPause: false,
      canResume: true,
      canCancel: true,
      canOpen: false,
      canShowInFolder: false,
      canRetry: true,
    },
    lifecycleStage: 'interrupted-resumable',
  })
  const active = record('active', 'active', NOW - 1000)
  const paused = record('paused', 'paused', NOW - 500)

  assert.deepEqual(
    getVisibleTrayDownloads([interrupted], NOW).map((item) => item.id),
    ['resume-me'],
  )
  assert.equal(shouldShowDownloadsButton([interrupted], NOW), true)
  assert.deepEqual(
    getVisibleTrayDownloads([interrupted, paused, active], NOW).map((item) => item.id),
    ['active', 'paused', 'resume-me'],
  )
})
