// @vitest-environment jsdom
import * as React from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Record when the picker asks for its body, so the test can wait for that
// request instead of guessing how long the frame, timer and import take.
let bodyRequested = false
vi.mock('../t3-picker/ModelPickerPopoverContent', async () => {
  bodyRequested = true
  return vi.importActual('../t3-picker/ModelPickerPopoverContent')
})

import { T3RuntimePicker, preloadModelPickerPopoverContent } from '../t3-picker/T3RuntimePicker'

const groups = [{ id: 'codex', label: 'Codex', options: [{ id: 'astra', label: '6 Astra' }, { id: 'sol', label: '6 Sol' }] }]
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0))

// Deliberately not an act() environment: act flushes Suspense fallbacks at
// once, which hides the 300 ms React holds a just-shown fallback on screen.
describe('T3 runtime picker first open', () => {
  let container: HTMLDivElement, root: Root
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    HTMLElement.prototype.scrollIntoView = vi.fn()
    localStorage.clear()
    container = document.createElement('div'); document.body.append(container); root = createRoot(container)
  })
  afterEach(() => { flushSync(() => root.unmount()); container.remove(); vi.unstubAllGlobals() })

  it('opens straight to the loaded body, without the loading shell, once the picker has warmed itself', async () => {
    flushSync(() => root.render(<T3RuntimePicker value="astra" groups={groups} />))
    // No hover, focus or shortcut: the picker fetches its body behind its first paint.
    await vi.waitFor(() => expect(bodyRequested).toBe(true), { timeout: 10_000 })
    // Joins that same load and settles once the picker holds the body.
    await preloadModelPickerPopoverContent()

    container.querySelector<HTMLElement>('[aria-label="Select model"]')!.click()
    let sawLoadingShell = false
    await vi.waitFor(async () => {
      if (document.querySelector('[data-model-picker-loading]')) sawLoadingShell = true
      expect(document.querySelector('input[aria-label="Search models"]')).not.toBeNull()
    }, { timeout: 10_000, interval: 2 })
    // A Suspense fallback would show the shell here and hold the body back for about 300 ms.
    expect(sawLoadingShell).toBe(false)
    await nextTask()
    expect(document.querySelector('[data-model-picker-loading]')).toBeNull()
  })
})
