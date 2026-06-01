import test from 'node:test'
import assert from 'node:assert/strict'

import {
  getActiveTrayDownload,
  getVisibleTrayDownloads,
} from '../../src/renderer/features/downloads/hooks/useDownloadsHistory.ts'

function record(id: string, status: string, startedAt: number) {
  return {
    id,
    url: `https://example.test/${id}`,
    filename: `${id}.bin`,
    savePath: `/tmp/${id}.bin`,
    receivedBytes: status === 'completed' ? 100 : 50,
    totalBytes: 100,
    bytesPerSecond: status === 'progressing' ? 10 : 0,
    status,
    startedAt,
  }
}

test('downloads trigger hides completed history restored during startup', () => {
  const restoredCompleted = record('old-complete', 'completed', 100)
  const visible = getVisibleTrayDownloads(
    { [restoredCompleted.id]: restoredCompleted },
    new Set(),
  )

  assert.deepEqual(visible, [])
  assert.equal(getActiveTrayDownload(visible), null)
})

test('downloads trigger hides fully received startup records still marked progressing', () => {
  const restoredFinished = record('old-progressing-complete', 'progressing', 100)
  restoredFinished.receivedBytes = restoredFinished.totalBytes
  const visible = getVisibleTrayDownloads(
    { [restoredFinished.id]: restoredFinished },
    new Set(),
  )

  assert.deepEqual(visible, [])
  assert.equal(getActiveTrayDownload(visible), null)
})

test('downloads trigger shows active restored downloads and current-session completions', () => {
  const restoredCompleted = record('old-complete', 'completed', 100)
  const restoredActive = record('active', 'progressing', 200)
  const sessionCompleted = record('new-complete', 'completed', 300)
  const visible = getVisibleTrayDownloads(
    {
      [restoredCompleted.id]: restoredCompleted,
      [restoredActive.id]: restoredActive,
      [sessionCompleted.id]: sessionCompleted,
    },
    new Set([sessionCompleted.id]),
  )

  assert.deepEqual(visible.map((item) => item.id), ['new-complete', 'active'])
  assert.equal(getActiveTrayDownload(visible)?.id, 'active')
})
