import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { recordFocusDebug } from '@renderer/features/navigation/lib/focus-debug-log'
import {
  getBrowserFocusIntent,
  isCurrentBrowserFocusIntent,
  requestBrowserFocus,
} from '@renderer/features/navigation/lib/browser-focus-intent'
import type { BrowserFocusIntent } from '@shared/tabs/browser-focus-intent'

const source = readFileSync(new URL('../../src/renderer/features/navigation/components/address-bar.tsx', import.meta.url), 'utf8')
const start = source.indexOf('  const restorePageAfterNativeOmnibar = useCallback(')
const end = source.indexOf('\n  const retargetOpenBlankNewtabOmnibar', start)
assert.ok(start >= 0 && end > start)
const callbackSource = ts.transpileModule(source.slice(start, end), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText

function prepareRestoration() {
  let focusCalls = 0
  const tasks: Array<() => void> = []
  const element = {
    isConnected: true,
    getBoundWebContentsId: () => 42,
    focusGuest: () => { focusCalls += 1; return true },
  }
  const suspension = { element, webContentsId: 42 }
  const suspendedContentViewRef = { current: suspension as typeof suspension | null }
  const context = vm.createContext({
    recordFocusDebug,
    getBrowserFocusIntent,
    useCallback: (callback: unknown) => callback,
    suspendedContentViewRef,
    nativeOmnibarOpenRef: { current: false },
    isCurrentBrowserFocusIntent,
    requestBrowserFocus,
    getContentViewElement: () => element,
    window: { setTimeout: (callback: () => void) => tasks.push(callback) },
    recordBenchmarkEvent() {},
  })
  vm.runInContext(callbackSource, context)
  return {
    suspension,
    suspendedContentViewRef,
    focusCalls: () => focusCalls,
    restore(intent: BrowserFocusIntent | null) {
      context.intent = intent
      vm.runInContext('restorePageAfterNativeOmnibar(42, intent)', context)
    },
    flush() { for (const callback of tasks.splice(0)) callback() },
  }
}

test('late omnibar hide completion preserves the replacement session suspension', async () => {
  const runtime = prepareRestoration()
  const oldIntent = requestBrowserFocus(42, 'address-bar')
  let finishHide: () => void = () => {}
  const hidden = new Promise<void>((resolve) => { finishHide = resolve })
  const oldCompletion = hidden.then(() => runtime.restore(oldIntent))
  const replacementIntent = requestBrowserFocus(42, 'address-bar')
  const replacementSuspension = { ...runtime.suspension }
  runtime.suspendedContentViewRef.current = replacementSuspension

  finishHide()
  await oldCompletion
  assert.equal(runtime.suspendedContentViewRef.current, replacementSuspension)
  assert.equal(getBrowserFocusIntent(), replacementIntent)
  assert.equal(runtime.focusCalls(), 0)

  runtime.restore(replacementIntent)
  runtime.flush()
  assert.equal(runtime.suspendedContentViewRef.current, null)
  assert.equal(runtime.focusCalls(), 1)
})

test('cleanup without an intent cannot consume another session suspension', () => {
  const runtime = prepareRestoration()
  runtime.restore(null)
  runtime.flush()
  assert.equal(runtime.suspendedContentViewRef.current, runtime.suspension)
  assert.equal(runtime.focusCalls(), 0)
})

test('a newer search still cancels a scheduled guest restoration', () => {
  const runtime = prepareRestoration()
  runtime.restore(requestBrowserFocus(42, 'address-bar'))
  const replacementIntent = requestBrowserFocus(42, 'address-bar')
  runtime.flush()
  assert.equal(getBrowserFocusIntent(), replacementIntent)
  assert.equal(runtime.focusCalls(), 0)
})
