import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { JSDOM } from 'jsdom'
import { EnvironmentVariableForm } from '../../src/renderer/internal-pages/project-settings/environment-variable-form.tsx'
import type { EnvironmentEntry } from '../../src/renderer/internal-pages/project-settings/environment-paste.ts'

test('either environment field imports a dotenv paste once, with secrets hidden by default', async () => {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = { window: globalThis.window, document: globalThis.document }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const { createRoot } = await import('react-dom/client')
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  const imports: Array<{ entries: EnvironmentEntry[]; secret: boolean }> = []
  let cancelled = 0
  const render = async (key: string) => {
    await React.act(async () => root.render(React.createElement(EnvironmentVariableForm, {
      key, onAdd: (entries, secret) => { imports.push({ entries, secret }) }, onCancel: () => { cancelled += 1 },
    })))
  }
  const input = (placeholder: string) => container.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!
  const paste = async (target: HTMLInputElement, text: string) => {
    const event = new dom.window.Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } })
    await React.act(async () => { target.dispatchEvent(event) })
    return event.defaultPrevented
  }
  const type = async (target: HTMLInputElement, value: string) => {
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(target, value)
      target.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
  }
  try {
    for (const field of ['API_KEY', 'Value']) {
      await render(field)
      assert.equal(input('Value').type, 'password')
      assert.equal(await paste(input(field), '# local values\nAPI_KEY=private-value\nPORT=3000'), true)
      assert.deepEqual(imports.at(-1), { entries: [
        { name: 'API_KEY', value: 'private-value' }, { name: 'PORT', value: '3000' },
      ], secret: true })
      assert.equal(input('API_KEY').value, '')
      assert.doesNotMatch(container.textContent ?? '', /private-value/)
    }
    assert.equal(imports.length, 2)

    await render('malformed')
    assert.equal(await paste(input('API_KEY'), 'GOOD=private-value\nBROKEN="private-value'), true)
    assert.equal(imports.length, 2, 'no partial import')
    assert.match(container.querySelector('[role=alert]')?.textContent ?? '', /line 2/)
    assert.doesNotMatch(container.textContent ?? '', /private-value/)

    await render('single-variable')
    assert.equal(await paste(input('Value'), 'TOKEN=one-value'), true, 'a one-line env fills an unnamed entry')
    assert.deepEqual(imports.at(-1)?.entries, [{ name: 'TOKEN', value: 'one-value' }])

    await render('plain-value')
    await type(input('API_KEY'), 'TOKEN')
    assert.equal(await paste(input('Value'), 'token=literal=='), false, 'ordinary value paste remains native')
    assert.equal(imports.length, 3)
    await type(input('Value'), 'token=literal==')
    const hide = container.querySelector<HTMLInputElement>('input[type=checkbox]')!
    await React.act(async () => hide.click())
    assert.equal(input('Value').type, 'text')
    const add = Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Add variable')!
    await React.act(async () => add.click())
    assert.deepEqual(imports.at(-1), { entries: [{ name: 'TOKEN', value: 'token=literal==' }], secret: false })

    await render('cancel')
    const cancel = Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Cancel')!
    await React.act(async () => cancel.click())
    assert.equal(cancelled, 1)
  } finally {
    await React.act(async () => root.unmount())
    dom.window.close()
    Object.assign(globalThis, previous, { IS_REACT_ACT_ENVIRONMENT: false })
  }
})
