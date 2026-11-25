// @vitest-environment jsdom
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { BrowserShellAgentAuthStatuses } from '../../src/shared/agent-auth/contracts'
import { ModelSelector } from '../../../packages/chat-ui/src/composer/ModelSelector'
import { useAgentAuthStatuses } from '../../src/renderer/features/chat/host/hooks/use-agent-auth-statuses'
import { RendererAgentAuthStatusStore } from '../../src/renderer/features/chat/host/renderer-agent-auth-status-store'
import { modelGroupsWithProviderConnectionStatus } from '../../src/renderer/features/chat/runtime/browser-shell-runtime-providers'
import { buildProviderConnectionStatus } from '../../src/renderer/features/chat/components/chat-surface.helpers'

const settings = vi.hoisted(() => ({
  snapshot: { agentHarnessRuntimeCatalogs: {} as Record<string, unknown>, preferences: {} as Record<string, unknown> },
  listeners: new Set<() => void>(),
}))
const authOwner = vi.hoisted(() => ({
  store: null as import('../../src/renderer/features/chat/host/renderer-agent-auth-status-store').RendererAgentAuthStatusStore | null,
}))
vi.mock('../../src/renderer/features/chat/host/renderer-agent-auth-status-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/renderer/features/chat/host/renderer-agent-auth-status-store')>()
  return {
    ...actual,
    rendererAgentAuthStatusStore: {
      getSnapshot: () => authOwner.store!.getSnapshot(),
      subscribe: (listener: () => void) => authOwner.store!.subscribe(listener),
      subscribeChanged: (listener: (statuses: BrowserShellAgentAuthStatuses) => void) => authOwner.store!.subscribeChanged(listener),
      start: () => authOwner.store!.start(),
      refresh: () => authOwner.store!.refresh(),
    },
  }
})
vi.mock('../../src/renderer/features/settings/state/settings-preferences-store', () => ({
  settingsPreferencesStore: {
    getSnapshot: () => settings.snapshot,
    subscribe: (listener: () => void) => {
      settings.listeners.add(listener)
      return () => settings.listeners.delete(listener)
    },
  },
}))
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const authStatus = (connected: boolean) => ({
  'codex-bridge': { connected, source: connected ? 'codex-bridge' : 'none' },
}) as BrowserShellAgentAuthStatuses
function deferred() {
  let resolve!: (value: BrowserShellAgentAuthStatuses) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<BrowserShellAgentAuthStatuses>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
async function harness() {
  const originalApi = window.browserShell
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const reads: ReturnType<typeof deferred>[] = []
  let pushAuth!: (statuses: BrowserShellAgentAuthStatuses) => void
  const unsubscribeAuth = vi.fn()
  const onChange = vi.fn()
  const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  const authApi: Pick<Window['browserShell'], 'getAgentAuthStatuses' | 'onAgentAuthChanged'> = {
    getAgentAuthStatuses: vi.fn(() => { const read = deferred(); reads.push(read); return read.promise }),
    onAgentAuthChanged: (listener) => { pushAuth = listener; return unsubscribeAuth },
  }
  const authWindow: { browserShell: typeof authApi } = window
  authWindow.browserShell = authApi
  settings.snapshot = { agentHarnessRuntimeCatalogs: {}, preferences: {} }
  authOwner.store = new RendererAgentAuthStatusStore()
  authOwner.store.start()
  function Picker() {
    const { statuses } = useAgentAuthStatuses()
    const groups = modelGroupsWithProviderConnectionStatus([{
      id: 'codex-bridge', label: 'Codex', presentationPolicy: { maxPrimaryModels: 3 },
      options: ['GPT-6.1 Sol', 'GPT-6 Astra', 'GPT-6 Sol', 'GPT-6 Luna'].map((label) => ({
        id: label, label, provider: 'codex-bridge', available: true,
      })),
    }], buildProviderConnectionStatus(statuses))
    return <ModelSelector value="GPT-6.1 Sol" options={[]} groups={groups} onChange={onChange} />
  }
  await act(async () => root.render(<Picker />))
  const click = async (element: Element | undefined | null) => {
    expect(element).toBeTruthy()
    await act(async () => element?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  }
  const row = () => [...document.querySelectorAll<HTMLButtonElement>('#model-selector-dropdown button')].find((button) => button.textContent === 'GPT-6.1 Sol')
  return {
    reads, onChange, row,
    push: async (connected: boolean) => act(async () => pushAuth(authStatus(connected))),
    open: () => click(container.querySelector('button[aria-label="Select model"]')),
    select: () => click(row()),
    close: () => {
      act(() => root.unmount())
      // React consumers do not own this feed; the renderer window does.
      expect(unsubscribeAuth).not.toHaveBeenCalled()
      authOwner.store!.dispose()
      authOwner.store = null
      expect(unsubscribeAuth).toHaveBeenCalledOnce()
      expect(settings.listeners.size).toBe(0)
      window.browserShell = originalApi
      container.remove()
      if (scroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scroll)
      else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    },
  }
}

it('exposes group connection state without disabling provider navigation', () => {
  const groups = [{ id: 'cursor', label: 'Cursor', options: [{ id: 'auto', label: 'Auto' }] }]
  const disconnected = modelGroupsWithProviderConnectionStatus(groups, { cursor: false })
  expect(disconnected[0].connected).toBe(false)
  expect(disconnected[0].disabled).not.toBe(true)
  expect(disconnected[0].options[0].disabled).toBe(true)
  expect(modelGroupsWithProviderConnectionStatus(groups, { cursor: true })[0].connected).not.toBe(false)
  expect(modelGroupsWithProviderConnectionStatus(groups, {})[0].connected).not.toBe(false)
  expect(modelGroupsWithProviderConnectionStatus([{ ...groups[0], options: [] }], { cursor: false })[0].connected).toBe(false)
})

it('revalidates stale disconnected auth when discovery delivers a catalog and enables the open menu', async () => {
  const h = await harness()
  try {
    await act(async () => h.reads[0].resolve(authStatus(false)))
    await h.open()
    expect(h.row()?.disabled).toBe(true)
    await act(async () => {
      settings.snapshot = { agentHarnessRuntimeCatalogs: { 'codex-bridge': { models: ['GPT-6.1 Sol'] } }, preferences: {} }
      settings.listeners.forEach((listener) => listener())
    })
    expect(h.reads).toHaveLength(2)
    await act(async () => h.reads[1].resolve(authStatus(true)))
    expect(h.row()?.disabled).toBe(false)
    await h.select()
    expect(h.onChange).toHaveBeenCalledWith('GPT-6.1 Sol', expect.objectContaining({ provider: 'codex-bridge' }))
  } finally { h.close() }
})

it('keeps a newer auth notification when an older startup probe resolves and preserves status on read failure', async () => {
  const h = await harness()
  try {
    await h.push(true)
    await h.open()
    await act(async () => h.reads[0].resolve(authStatus(false)))
    expect(h.row()?.disabled).toBe(false)
    await act(async () => window.dispatchEvent(new Event('focus')))
    expect(h.reads).toHaveLength(2)
    await act(async () => h.reads[1].reject(new Error('temporary IPC failure')))
    expect(h.row()?.disabled).toBe(false)
    await h.push(false)
    expect(h.row()?.disabled).toBe(true)
  } finally { h.close() }
})

it('ignores superseded auth probes and does not probe for unrelated settings updates', async () => {
  const h = await harness()
  try {
    await act(async () => {
      settings.snapshot = { ...settings.snapshot, preferences: { appearance: 'dark' } }
      settings.listeners.forEach((listener) => listener())
    })
    expect(h.reads).toHaveLength(1)
    await act(async () => {
      settings.snapshot = { ...settings.snapshot, preferences: { agentHarnessActiveSetupLanes: { codex: 'native' } } }
      settings.listeners.forEach((listener) => listener())
    })
    expect(h.reads).toHaveLength(2)
    await act(async () => h.reads[1].resolve(authStatus(true)))
    await act(async () => h.reads[0].resolve(authStatus(false)))
    await h.open()
    expect(h.row()?.disabled).toBe(false)
  } finally { h.close() }
})
