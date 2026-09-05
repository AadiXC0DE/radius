import assert from 'node:assert/strict'
import test from 'node:test'

import { commitFileViewerNavigation, createFileViewerHistory } from '../../src/renderer/features/file-viewer/lib/file-viewer-navigation.ts'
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

function historyHarness({ nativeIndex = false, initialEntries = ['first'], initialIndex = 0 } = {}) {
  const entries: { url: string; state: unknown }[] = initialEntries.map((url) => ({ url, state: null }))
  let index = initialIndex
  const queued: number[] = []
  const deltas: number[] = []
  let prompts = 0
  let selected = entries[index].url
  const history = {
    get state() { return entries[index].state },
    pushState(state: unknown, _unused: string, url?: string | URL | null) {
      entries.splice(index + 1, entries.length, { url: String(url), state })
      index += 1
    },
    replaceState(state: unknown) { entries[index].state = state },
    go(delta: number) { deltas.push(delta); queued.push(index + delta) },
  }
  const controller = createFileViewerHistory(history, () => nativeIndex ? index : undefined)
  const traverse = (allow: boolean) => {
    const result = controller.traverse(() => { prompts += 1; return allow })
    if (result.accepted) selected = entries[index].url
    return result
  }
  return {
    controller, entries, deltas,
    get index() { return index },
    get prompts() { return prompts },
    get selected() { return selected },
    push(url: string) { controller.pushState(null, '', url); selected = url },
    move(delta: number, allow = false) { index += delta; return traverse(allow) },
    restore() { index = queued.shift()!; return traverse(false) },
  }
}

test('cancelling Back restores the current entry without duplicating or trimming Forward history', () => {
  const history = historyHarness()
  history.push('second')
  history.push('third')
  history.push('fourth')
  history.move(-1, true)
  const snapshot = structuredClone(history.entries)
  const prompts = history.prompts
  for (let attempt = 0; attempt < 3; attempt += 1) {
    assert.equal(history.move(-1).accepted, false)
    assert.equal(history.selected, 'third')
    assert.equal(history.controller.restoring, true)
    assert.equal(history.restore().accepted, false)
    assert.equal(history.controller.restoring, false)
    assert.equal(history.index, 2)
    assert.deepEqual(history.entries, snapshot)
  }
  assert.equal(history.prompts, prompts + 3, 'restoration never asks to discard again')
  assert.equal(history.move(1, true).accepted, true)
  assert.equal(history.selected, 'fourth')
})

test('cancelling Forward and multi-entry traversals restores the exact accepted index', () => {
  const history = historyHarness()
  for (const url of ['second', 'third', 'fourth']) history.push(url)
  history.move(-3, true)
  const snapshot = structuredClone(history.entries)
  history.move(3)
  assert.equal(history.selected, 'first')
  history.restore()
  assert.equal(history.index, 0)
  assert.deepEqual(history.deltas, [-3])
  assert.deepEqual(history.entries, snapshot)
  history.move(3, true)
  history.move(-2)
  history.restore()
  assert.equal(history.index, 3)
  assert.deepEqual(history.deltas, [-3, 2])
})

test('older untagged entries use the browser Navigation API index for rollback', () => {
  const history = historyHarness({ nativeIndex: true, initialEntries: ['old', 'current', 'forward'], initialIndex: 1 })
  const snapshot = structuredClone(history.entries)
  history.move(-1)
  history.restore()
  assert.equal(history.selected, 'current')
  assert.equal(history.index, 1)
  assert.deepEqual(history.entries, snapshot)
})

test('unowned history without a browser index preserves edits and reports the limitation without pushing', () => {
  const history = historyHarness({ initialEntries: ['old', 'current'], initialIndex: 1 })
  const snapshot = structuredClone(history.entries)
  assert.match(history.move(-1).error!, /edits are preserved/)
  assert.equal(history.selected, 'current')
  assert.deepEqual(history.entries, snapshot)
  assert.deepEqual(history.deltas, [])
})

test('new navigation is blocked during rollback and normal pushes still trim Forward history', () => {
  const history = historyHarness()
  history.push('second')
  history.push('third')
  history.move(-1)
  assert.throws(() => history.push('wrong'), /returning to the edited file/)
  history.restore()
  history.move(-1, true)
  history.push('replacement')
  assert.deepEqual(history.entries.map((entry) => entry.url), ['first', 'second', 'replacement'])
})

test('additional Back events during rollback do not discard or re-prompt', () => {
  const history = historyHarness()
  history.push('second')
  history.push('third')
  history.move(-1)
  history.move(-1)
  assert.equal(history.prompts, 1)
  history.restore()
  assert.equal(history.index, 2)
  assert.equal(history.selected, 'third')
  assert.equal(history.entries.length, 3)
})
