// @vitest-environment jsdom
import * as React from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { T3RuntimePicker } from '../t3-picker/T3RuntimePicker'

const groups = [{ id: 'codex', label: 'Codex', options: [{ id: 'astra', label: '6 Astra' }, { id: 'sol', label: '6 Sol' }] }]
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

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
    await sleep(150)

    const started = performance.now()
    container.querySelector<HTMLElement>('[aria-label="Select model"]')!.click()
    let sawLoadingShell = false
    let openedAfterMs: number | null = null
    while (performance.now() - started < 1000) {
      if (document.querySelector('[data-model-picker-loading]')) sawLoadingShell = true
      if (document.querySelector('input[aria-label="Search models"]')) { openedAfterMs = performance.now() - started; break }
      await sleep(2)
    }
    expect(sawLoadingShell).toBe(false)
    expect(openedAfterMs).not.toBeNull()
    // A Suspense fallback would hold the body back for about 300 ms.
    expect(openedAfterMs!).toBeLessThan(200)
  })
})
