import assert from 'node:assert/strict'
import test from 'node:test'
import { NativeBrowserShellTabSearchService } from '../../src/renderer/features/native-shell/native-browser-shell-tab-search-service'
import { TAB_SEARCH_SUBACTION } from '../../src/shared/actions/contracts'
import { NATIVE_BROWSER_SHELL_PROTOCOL_VERSION, type NativeBrowserShellIntent } from '../../src/shared/native-shell/contracts'
import type { OmnibarOverlayShowRequest } from '../../src/shared/omnibar-overlay/contracts'

function openIntent(): Extract<NativeBrowserShellIntent, { action: 'open-tab-search' }> {
  return {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    commandId: 'tab-search-command', sourceRevision: 1, sourceNativeRevision: 2,
    sourceNativeLayoutRevision: 3, shellId: 'native-session-test', action: 'open-tab-search',
    anchorRect: { x: 12, y: 64, width: 200, height: 28 },
  }
}

test('the native footer opens the Search Tabs child of Actions, independent of its anchor', async () => {
  const requests: OmnibarOverlayShowRequest['initialSubaction'][] = []
  const service = new NativeBrowserShellTabSearchService({
    openActions: async (subaction) => { requests.push(subaction); return true },
    reportError: (error) => assert.fail(String(error)),
  })
  await service.open(openIntent())
  await service.open({ ...openIntent(), anchorRect: { x: 0, y: 0, width: 0, height: 0 } })
  assert.deepEqual(requests, [TAB_SEARCH_SUBACTION, TAB_SEARCH_SUBACTION])
})

test('a disposed footer cannot open another prompt or close a window-owned Actions session', async () => {
  let complete!: (value: boolean) => void
  let opens = 0
  const service = new NativeBrowserShellTabSearchService({
    openActions: () => { opens++; return new Promise(resolve => { complete = resolve }) },
    reportError: (error) => assert.fail(String(error)),
  })
  const opening = service.open(openIntent())
  service.dispose()
  await service.open(openIntent())
  assert.equal(opens, 1)
  complete(true)
  await opening
})

test('picker errors are reported, never retried in the old popover', async () => {
  const failure = new Error('No omnibox surface')
  const errors: unknown[] = []
  const service = new NativeBrowserShellTabSearchService({
    openActions: async () => { throw failure },
    reportError: error => { errors.push(error) },
  })
  await service.open(openIntent())
  assert.deepEqual(errors, [failure])
})
