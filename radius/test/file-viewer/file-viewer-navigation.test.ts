import assert from 'node:assert/strict'
import test from 'node:test'

import { commitFileViewerNavigation } from '../../src/renderer/features/file-viewer/lib/file-viewer-navigation.ts'
import {
  buildFileViewerHistoryUrl,
  parseFileViewerPageUrl,
  type FileViewerPageUrlPayload,
} from '../../src/shared/internal-pages/urls.ts'

const nextPayload: FileViewerPageUrlPayload = {
  filePath: '/repo/src/next file.ts',
  line: 14,
  column: 3,
  workspacePath: '/repo',
}

test('file viewer history keeps the live Radius alias origin and path', () => {
  const url = buildFileViewerHistoryUrl(
    'radius://files/?path=%2Frepo%2FREADME.md&workspacePath=%2Frepo',
    nextPayload,
  )

  assert.equal(
    url,
    'radius://files/?path=%2Frepo%2Fsrc%2Fnext+file.ts&line=14&column=3&workspacePath=%2Frepo',
  )
  assert.deepEqual(parseFileViewerPageUrl(url), nextPayload)
})

test('file viewer history keeps the live extension surface origin and path', () => {
  const url = buildFileViewerHistoryUrl(
    'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/files/index.html?path=%2Frepo%2FREADME.md',
    nextPayload,
  )

  assert.equal(
    url,
    'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/files/index.html?path=%2Frepo%2Fsrc%2Fnext+file.ts&line=14&column=3&workspacePath=%2Frepo',
  )
  assert.deepEqual(parseFileViewerPageUrl(url), nextPayload)
})

test('file selection commits even when browser history rejects the URL', () => {
  const events: string[] = []
  const result = commitFileViewerNavigation({
    currentUrl: 'radius://files/?path=%2Frepo%2FREADME.md',
    history: {
      pushState(_data, _unused, url) {
        events.push(`history:${String(url)}`)
        throw new Error('SecurityError')
      },
    },
    payload: nextPayload,
    setPayload(payload) {
      events.push(`selection:${payload.filePath}`)
    },
  })

  assert.deepEqual(events, [
    'selection:/repo/src/next file.ts',
    `history:${result.url}`,
  ])
  assert.equal(result.historyUpdated, false)
  assert.equal(result.error, 'SecurityError')
})

test('successful file selection writes one history entry after committing state', () => {
  const events: string[] = []
  const result = commitFileViewerNavigation({
    currentUrl: 'radius://files/?path=%2Frepo%2FREADME.md',
    history: {
      pushState(_data, _unused, url) {
        events.push(`history:${String(url)}`)
      },
    },
    payload: nextPayload,
    setPayload(payload) {
      events.push(`selection:${payload.filePath}`)
    },
  })

  assert.deepEqual(events, [
    'selection:/repo/src/next file.ts',
    `history:${result.url}`,
  ])
  assert.equal(result.historyUpdated, true)
  assert.equal(result.error, null)
})
