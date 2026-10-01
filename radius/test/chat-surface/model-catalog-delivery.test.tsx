// @vitest-environment jsdom
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { usePushSnapshotOnChange } from '../../src/renderer/features/tabs/hooks/use-newtab-snapshot-bridge'
import { dispatchNewtabReady } from '../../src/renderer/features/tabs/internal-pages/newtab-events'
import type { WebContentsHandle } from '../../src/renderer/features/tabs/runtime/tab-manager'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('delivers the cached catalog on reload and retries the newest catalog for active and background pages', () => {
  vi.useFakeTimers()
  const container = document.createElement('div')
  const root = createRoot(container)
  const active = { id: 10 } as WebContentsHandle
  const background = { id: 20 } as WebContentsHandle
  const push = vi.fn()
  const lookup = (id: number) => id === background.id ? background : null
  function Bridge({ catalog }: { catalog: string[] }) {
    usePushSnapshotOnChange(active, catalog, push, lookup)
    return null
  }
  try {
    const cached = ['GPT-6', 'Luna']
    act(() => root.render(<Bridge catalog={cached} />))
    expect(push).toHaveBeenLastCalledWith(active, cached)
    push.mockClear()
    act(() => dispatchNewtabReady({ browserTabId: active.id }))
    expect(push).toHaveBeenLastCalledWith(active, cached)
    const fresh = ['GPT-6.1', 'GPT-6', 'Luna']
    act(() => root.render(<Bridge catalog={fresh} />))
    push.mockClear()
    act(() => vi.advanceTimersByTime(1500))
    expect(push.mock.calls.length).toBeGreaterThan(0)
    expect(push.mock.calls.every(([, payload]) => payload === fresh)).toBe(true)

    push.mockClear()
    act(() => dispatchNewtabReady({ browserTabId: background.id }))
    expect(push).toHaveBeenLastCalledWith(background, fresh)
    // Account/catalog invalidation must also win over a pending retry.
    const removed: string[] = []
    act(() => root.render(<Bridge catalog={removed} />))
    push.mockClear()
    act(() => vi.advanceTimersByTime(1500))
    expect(push.mock.calls.length).toBeGreaterThan(0)
    expect(push.mock.calls.every(([wc, payload]) => wc === background && payload === removed)).toBe(true)
  } finally {
    act(() => root.unmount())
    vi.useRealTimers()
  }
})

it('never retries a newly active tab attachment snapshot into the previous tab', () => {
  vi.useFakeTimers()
  const container = document.createElement('div')
  const root = createRoot(container)
  const first = { id: 10 } as WebContentsHandle
  const second = { id: 20 } as WebContentsHandle
  const push = vi.fn()
  function Bridge({ wc, project }: { wc: WebContentsHandle; project: string }) {
    usePushSnapshotOnChange(wc, project, push)
    return null
  }
  try {
    act(() => root.render(<Bridge wc={first} project="first-project" />))
    act(() => dispatchNewtabReady({ browserTabId: first.id }))
    act(() => root.render(<Bridge wc={second} project="second-project" />))
    push.mockClear()
    act(() => vi.advanceTimersByTime(1500))
    expect(push.mock.calls.length).toBeGreaterThan(0)
    expect(push.mock.calls.every(([wc, project]) => wc === second && project === 'second-project')).toBe(true)
  } finally {
    act(() => root.unmount())
    vi.useRealTimers()
  }
})
