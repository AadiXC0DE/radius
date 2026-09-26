import assert from 'node:assert/strict'
import test from 'node:test'
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { FileViewerEditBar } from '../../src/renderer/features/file-viewer/components/file-viewer-edit-bar.tsx'

test('the bottom edit bar only appears for edits and stays visible during saves', async () => {
  const dom = new JSDOM('<div id="root"></div>')
  const previousWindow = globalThis.window
  const previousDocument = globalThis.document
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  let saves = 0
  let discards = 0
  const defaults = {
    canEdit: true,
    dirty: false,
    saving: false,
    saveError: null,
    onDiscard: () => { discards += 1 },
    onSave: async () => { saves += 1 },
  }
  const render = async (props: Partial<React.ComponentProps<typeof FileViewerEditBar>> = {}) => {
    await React.act(async () => { root.render(<FileViewerEditBar {...defaults} {...props} />) })
  }
  const buttons = () => Array.from(container.querySelectorAll('button'))
  try {
    await render()
    assert.equal(container.childElementCount, 0)

    await render({ dirty: true })
    assert.ok(container.querySelector('footer[data-file-viewer-edit-bar]'))
    assert.equal(container.querySelector('[role=status]')?.textContent, 'Unsaved changes')
    assert.deepEqual(buttons().map((button) => [button.textContent, button.disabled]), [['Discard', false], ['Save', false]])
    await React.act(async () => { buttons().forEach((button) => button.click()) })
    assert.equal(saves, 1)
    assert.equal(discards, 1)

    await render({ dirty: true, saving: true })
    assert.equal(container.querySelector('[role=status]')?.textContent, 'Saving…')
    assert.ok(buttons().every((button) => button.disabled))

    await render({ saving: true })
    assert.equal(container.querySelector('[role=status]')?.textContent, 'Saving…')
    assert.ok(buttons().every((button) => button.disabled))

    await render()
    assert.equal(container.childElementCount, 0)

    await render({ dirty: true, saveError: 'This file changed on disk.' })
    assert.equal(container.querySelector('footer [role=alert]')?.textContent, 'This file changed on disk.')
    assert.ok(buttons().every((button) => !button.disabled))

    const recoveryPath = `/private/recovery/${'long-directory/'.repeat(10)}previous-file.ts`
    await render({ dirty: true, saveError: 'Save conflict. Compare the recovered version.', recoveryPath })
    assert.ok(container.querySelector('[role=alert]')?.textContent?.includes(recoveryPath))
    assert.ok(container.querySelector('[role=alert] .break-all.select-text'), 'the full recovery path wraps and can be selected')

    await render({ saveError: 'This file changed on disk.' })
    assert.equal(container.childElementCount, 0)

    await render({ canEdit: false, dirty: true })
    assert.equal(container.childElementCount, 0)
    await render({ canEdit: false })
    assert.equal(container.childElementCount, 0)
  } finally {
    await React.act(async () => { root.unmount() })
    dom.window.close()
    Object.assign(globalThis, { window: previousWindow, document: previousDocument, IS_REACT_ACT_ENVIRONMENT: false })
  }
})
