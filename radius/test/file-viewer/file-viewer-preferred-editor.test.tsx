import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'

import { useProjectGitPreferredEditorPreference } from '../../src/renderer/features/project-git/diff/hooks/use-project-git-preferred-editor.ts'

type Preferences = Record<string, unknown>
const STORAGE_KEY = 'inspector.settings.preferredEditor'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function harness(context: TestContext, cached = 'cursor') {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://radius.test' })
  const previousWindow = globalThis.window
  const previousDocument = globalThis.document
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  dom.window.localStorage.setItem(STORAGE_KEY, cached)
  const reads: ReturnType<typeof deferred<Preferences>>[] = []
  const writes: Array<{ updates: Preferences; result: ReturnType<typeof deferred<Preferences>> }> = []
  let notify: ((preferences: Preferences) => void) | undefined
  Object.assign(dom.window, {
    browserShell: {
      getSettingsPreferences() {
        const result = deferred<Preferences>()
        reads.push(result)
        return result.promise
      },
      updateSettingsPreferences(updates: Preferences) {
        const result = deferred<Preferences>()
        writes.push({ updates, result })
        return result.promise
      },
      onSettingsPreferencesUpdated(callback: typeof notify) {
        notify = callback
        return () => { notify = undefined }
      },
    },
  })
  let controls!: ReturnType<typeof useProjectGitPreferredEditorPreference>
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  function Viewer() {
    controls = useProjectGitPreferredEditorPreference()
    return <button onClick={() => { opened.push(controls.preferredEditor) }}>{controls.preferredEditor}</button>
  }
  const opened: string[] = []
  context.after(async () => {
    await React.act(async () => { root.unmount() })
    dom.window.close()
    Object.assign(globalThis, { window: previousWindow, document: previousDocument, IS_REACT_ACT_ENVIRONMENT: false })
  })
  return {
    reads, writes, opened,
    render: async (key = 'first') => { await React.act(async () => { root.render(<Viewer key={key} />) }) },
    select: (editor: Parameters<typeof controls.setPreferredEditor>[0]) => controls.setPreferredEditor(editor),
    notify: (preferences: Preferences) => notify?.(preferences),
    displayed: () => container.querySelector('button')!.textContent,
    open: () => container.querySelector('button')!.click(),
    cached: () => dom.window.localStorage.getItem(STORAGE_KEY),
  }
}

test('the remembered app is displayed and used immediately when another file viewer mounts', async (context) => {
  const viewer = harness(context, 'zed')
  await viewer.render()
  assert.equal(viewer.displayed(), 'zed', 'do not flash Cursor while settings load')
  viewer.open()
  assert.deepEqual(viewer.opened, ['zed'])
  await React.act(async () => { viewer.reads[0].resolve({ preferredEditor: 'vscode' }) })
  assert.equal(viewer.displayed(), 'vscode')
  assert.equal(viewer.cached(), 'vscode')
  await viewer.render('another-file')
  assert.equal(viewer.displayed(), 'vscode')
  await React.act(async () => { viewer.notify({ preferredEditor: 'warp' }) })
  await React.act(async () => { viewer.reads[1].resolve({ preferredEditor: 'vscode' }) })
  assert.equal(viewer.displayed(), 'warp', 'an initial read must not overwrite a settings event')
})

test('a dropdown selection wins over a delayed initial settings read', async (context) => {
  const viewer = harness(context)
  await viewer.render()
  let selection!: Promise<void>
  await React.act(async () => { selection = viewer.select('terminal') })
  assert.equal(viewer.displayed(), 'terminal')
  await React.act(async () => { viewer.reads[0].resolve({ preferredEditor: 'cursor' }) })
  assert.equal(viewer.displayed(), 'terminal')
  await React.act(async () => {
    viewer.writes[0].result.resolve({ preferredEditor: 'terminal' })
    await selection
  })
  assert.equal(viewer.cached(), 'terminal')
})

test('the last dropdown choice survives earlier write replies and broadcasts, including folder', async (context) => {
  const viewer = harness(context)
  await viewer.render()
  await React.act(async () => { viewer.reads[0].resolve({ preferredEditor: 'cursor' }) })
  let first!: Promise<void>
  let last!: Promise<void>
  await React.act(async () => { first = viewer.select('vscode'); last = viewer.select('finder') })
  assert.deepEqual(viewer.writes.map(({ updates }) => updates), [{ preferredEditor: 'vscode' }, { preferredEditor: 'finder' }])
  await React.act(async () => {
    viewer.notify({ preferredEditor: 'vscode' })
    viewer.writes[0].result.resolve({ preferredEditor: 'vscode' })
    await first
  })
  assert.equal(viewer.displayed(), 'finder')
  await React.act(async () => {
    viewer.writes[1].result.resolve({ preferredEditor: 'finder' })
    await last
  })
  viewer.open()
  assert.deepEqual(viewer.opened, ['finder'])
  await viewer.render('reopened')
  assert.equal(viewer.displayed(), 'finder')
})

test('a failed older selection cannot roll back a newer choice', async (context) => {
  const viewer = harness(context)
  await viewer.render()
  await React.act(async () => { viewer.reads[0].resolve({ preferredEditor: 'cursor' }) })
  const failure = new Error('Settings unavailable')
  let failed!: Promise<unknown>
  let latest!: Promise<void>
  await React.act(async () => { failed = viewer.select('vscode').catch(error => error) })
  await React.act(async () => { viewer.writes[0].result.reject(failure) })
  await React.act(async () => { latest = viewer.select('zed') })
  await React.act(async () => {
    viewer.reads[1].resolve({ preferredEditor: 'cursor' })
    assert.equal(await failed, failure)
    viewer.writes[1].result.resolve({ preferredEditor: 'zed' })
    await latest
  })
  assert.equal(viewer.displayed(), 'zed')
  assert.equal(viewer.cached(), 'zed')
})

test('a failed latest selection restores the saved app and its cached value', async (context) => {
  const viewer = harness(context, 'warp')
  await viewer.render()
  await React.act(async () => { viewer.reads[0].resolve({ preferredEditor: 'warp' }) })
  const failure = new Error('Cannot save settings')
  let selection!: Promise<unknown>
  await React.act(async () => { selection = viewer.select('xcode').catch(error => error) })
  await React.act(async () => { viewer.writes[0].result.reject(failure) })
  await React.act(async () => {
    viewer.reads[1].resolve({ preferredEditor: 'warp' })
    assert.equal(await selection, failure)
  })
  assert.equal(viewer.displayed(), 'warp')
  assert.equal(viewer.cached(), 'warp')
})
