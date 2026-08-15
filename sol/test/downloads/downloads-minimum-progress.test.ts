import test from 'node:test'
import assert from 'node:assert/strict'

import {
  DOWNLOADS_MINIMUM_PROGRESS_MS,
  updateMinimumDownloadProgress,
} from '../../src/renderer/features/downloads/minimum-download-progress.ts'
import type { DownloadRecord, DownloadSnapshotState } from '../../src/shared/downloads/types.ts'

function record(
  id: string,
  state: DownloadSnapshotState,
  fraction: number | null,
): DownloadRecord {
  return {
    id,
    url: `https://example.test/${id}`,
    filename: `${id}.txt`,
    savePath: `/tmp/${id}.txt`,
    state,
    progress: {
      receivedBytes: fraction === null ? 0 : fraction * 100,
      totalBytes: fraction === null ? null : 100,
      bytesPerSecond: state === 'active' ? 100 : 0,
      fraction,
    },
    capabilities: {
      canPause: state === 'active',
      canResume: state === 'paused',
      canCancel: state === 'active' || state === 'paused',
      canOpen: state === 'completed',
      canShowInFolder: state === 'completed',
    },
    lifecycleStage: state === 'active' ? 'downloading' : state,
    receivedBytes: fraction === null ? 0 : fraction * 100,
    totalBytes: fraction === null ? 0 : 100,
    bytesPerSecond: state === 'active' ? 100 : 0,
    status: state === 'active' ? 'progressing' : state,
    startedAt: 1,
  }
}

test('a fast completed download keeps progress visible for the minimum duration', () => {
  const startedAt = 1_000
  const active = updateMinimumDownloadProgress(
    null,
    record('fast', 'active', 0),
    startedAt,
  )
  const completedAt = startedAt + 20
  const completed = updateMinimumDownloadProgress(
    active,
    record('fast', 'completed', 1),
    completedAt,
  )

  assert.equal(completed?.completionStartedAt, completedAt)
  assert.equal(completed?.completionDeadline, startedAt + DOWNLOADS_MINIMUM_PROGRESS_MS)
  assert.equal(completed?.completionStartProgress, 0.1)
})

test('batched progress events do not move the minimum animation start time', () => {
  const startedAt = 2_000
  const initial = updateMinimumDownloadProgress(
    null,
    record('batched', 'active', 0),
    startedAt,
  )
  const progressed = updateMinimumDownloadProgress(
    initial,
    record('batched', 'active', 1),
    startedAt + 10,
  )
  const completed = updateMinimumDownloadProgress(
    progressed,
    record('batched', 'completed', 1),
    startedAt + 20,
  )

  assert.equal(progressed, initial)
  assert.equal(completed?.completionDeadline, startedAt + DOWNLOADS_MINIMUM_PROGRESS_MS)
  assert.equal(completed?.completionStartProgress, 0.1)
})

test('downloads that already exceeded the minimum duration complete immediately', () => {
  const startedAt = 3_000
  const active = updateMinimumDownloadProgress(
    null,
    record('slow', 'active', 0.4),
    startedAt,
  )
  const completedAt = startedAt + DOWNLOADS_MINIMUM_PROGRESS_MS + 1
  const completed = updateMinimumDownloadProgress(
    active,
    record('slow', 'completed', 1),
    completedAt,
  )

  assert.equal(completed?.completionDeadline, completedAt)
})

test('failed downloads do not show a false completion animation', () => {
  const active = updateMinimumDownloadProgress(
    null,
    record('failed', 'active', 0.2),
    4_000,
  )

  assert.equal(
    updateMinimumDownloadProgress(active, record('failed', 'failed', 0.2), 4_010),
    null,
  )
})

test('an unrelated terminal update does not replace an active animation', () => {
  const active = updateMinimumDownloadProgress(
    null,
    record('active', 'active', null),
    5_000,
  )

  assert.equal(
    updateMinimumDownloadProgress(active, record('other', 'completed', 1), 5_010),
    active,
  )
})

test('prompted downloads start progress only after target confirmation', () => {
  const pending = record('prompted', 'active', 0)
  pending.savePath = ''
  pending.file = {
    filename: 'suggested-name.png',
    displayFilename: 'suggested-name.png',
    savePath: '',
    targetPath: '',
    targetDisposition: 'prompt',
  }

  assert.equal(updateMinimumDownloadProgress(null, pending, 6_000), null)

  const confirmed = {
    ...pending,
    savePath: '/tmp/chosen-name.png',
    file: {
      ...pending.file,
      savePath: '/tmp/chosen-name.png',
      targetPath: '/tmp/chosen-name.png',
    },
  }
  const progress = updateMinimumDownloadProgress(null, confirmed, 9_000)

  assert.equal(progress?.downloadId, 'prompted')
  assert.equal(progress?.startedAt, 9_000)
})
