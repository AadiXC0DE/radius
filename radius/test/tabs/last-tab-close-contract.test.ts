import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const readSource = (path: string) => readFile(resolve(import.meta.dirname, '../../src', path), 'utf8')
const readRuntimeSource = () => readSource('renderer/features/tabs/hooks/use-contentview-runtime.ts')

test('startup bootstrap is one-shot so subsequent renders preserve a deliberately empty window', async () => {
  const source = await readRuntimeSource()
  const start = source.indexOf('if (!enabled) {\n      browserPresentation.reset')
  const end = source.indexOf('const promoteTabToFullscreenSlot', start)
  const startup = source.slice(start, end)
  assert.ok(start >= 0 && end > start)
  const reset = startup.indexOf('didAttemptRestoreRef.current = false')
  const ready = startup.indexOf('if (!webContentsReady) return')
  const guard = startup.indexOf('if (didAttemptRestoreRef.current) return')
  const adopt = startup.indexOf('if (manager.size() > 0)')
  const bootstrap = startup.indexOf('rendererTabContentRuntimeService.bootstrapEmptyTabSession(')
  assert.ok(reset >= 0 && ready > reset, 'disabling the window allows a fresh startup')
  assert.ok(guard > ready && adopt > guard && bootstrap > adopt)
  assert.ok(startup.lastIndexOf('didAttemptRestoreRef.current = true', bootstrap) > guard)
})

test('native zero-tab reconciliation never creates a replacement tab', async () => {
  const source = await readRuntimeSource()
  const start = source.indexOf('const reconcileNativeWindowHandles = React.useCallback')
  const end = source.indexOf('foldCommittedNativeSnapshotRef.current =', start)
  assert.ok(start >= 0 && end > start)
  const reconcile = source.slice(start, end)
  assert.doesNotMatch(reconcile, /manager\.open\(/)
  assert.doesNotMatch(reconcile, /opened-zero-tab-replacement/)
  assert.doesNotMatch(source, /lastTabReplacementOwnerRef|lastTabWindowCloseInFlightRef/)
})

test('last-tab Cmd-W delegates to the same renderer close policy as the sidebar', async () => {
  const main = await readSource('main/index.ts')
  const service = await readSource('renderer/features/tabs/runtime/renderer-tab-close-service.ts')
  assert.match(main, /if \(orderedTabs\.length <= 1\) return fallback\('last-tab'/)
  const start = service.indexOf('readonly closeTab =')
  const end = service.indexOf('readonly closeActiveTab =', start)
  assert.ok(start >= 0 && end > start)
  assert.match(service.slice(start, end), /this\.closeActiveTab\(\{/)
  assert.match(service.slice(start, end), /closeWindowOnLastTab: binding\.closeWindowOnLastTab\(\)/)
})

test('empty-window New Tab creates a blank autocomplete target only when requested', async () => {
  const source = await readSource('renderer/features/native-shell/native-browser-shell-application-controller.ts')
  const start = source.indexOf('readonly openNewTabSearch =')
  const end = source.indexOf('readonly willHide =', start)
  assert.ok(start >= 0 && end > start)
  const action = source.slice(start, end)
  assert.match(action, /if \(binding\.actions\.tabs\.length === 0\)/)
  assert.match(action, /binding\.actions\.addTab\('about:blank'\)/)
  assert.match(action, /rendererOmniboxFocusedSessionService\.requestFocus\(id\)/)
})

test('active tab creation commits the active tab ref before syncing tab snapshots', async () => {
  const source = await readRuntimeSource()
  const createTabIndex = source.indexOf('const createTab = React.useCallback')
  const nativeCreateIndex = source.indexOf('const wc = manager.open(nativeLoadTarget', createTabIndex)
  const activeRefCommitIndex = source.indexOf('activeTabIdRef.current = wc.id', createTabIndex)
  const syncIndex = source.indexOf('refreshTabPresentation({}, activate ? wc.id : undefined)', createTabIndex)
  assert.ok(createTabIndex >= 0)
  assert.ok(nativeCreateIndex >= 0)
  assert.ok(activeRefCommitIndex > nativeCreateIndex)
  assert.ok(syncIndex > activeRefCommitIndex)
})
