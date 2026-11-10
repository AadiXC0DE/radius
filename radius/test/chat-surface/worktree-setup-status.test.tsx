// @vitest-environment jsdom
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { WorktreeSetupStatus } from '../../src/renderer/internal-pages/newtab/components/worktree-setup-status'
import { installRadiusCoreSurfaceBrowserShellShim } from '../../src/renderer/features/radius-core-surfaces/browser-shell-shim'
import { invokeRadiusCoreBrowserShellPath } from '../../src/renderer/features/radius-core-surfaces/host-api-dispatch'
import { isRadiusCoreHostApiPathAllowedForSurface } from '../../src/shared/radius-core-surfaces/capabilities'
import { RADIUS_CORE_API_READY_REQUEST_CHANNEL, RADIUS_CORE_API_READY_CHANNEL,
  RADIUS_CORE_API_REQUEST_CHANNEL, RADIUS_CORE_API_RESPONSE_CHANNEL,
  type RadiusCoreApiRequest } from '../../src/shared/radius-core-surfaces/api-bridge'
import type { BrowserShellWorktreeSetupRequest, BrowserShellWorktreeSetupResponse, BrowserShellWorktreeSetupSnapshot } from '../../src/shared/worktrees/contracts'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const project = { kind: 'worktree' as const, workspaceId: 'worktree-1', path: '/worktree',
  name: 'Worktree', lastOpened: 1, setupStatus: 'failed' as const }
const automationContext = { groupId: 'group-1', tabId: 'tab-1', windowId: 'window-1' }
const input = { workspaceId: 'worktree-1', rootPath: '/worktree', automationContext }
let cleanup = () => {}
let restore = () => {}
afterEach(() => { cleanup(); restore(); vi.restoreAllMocks(); vi.useRealTimers() })

async function mountSetup(worktrees: {
  getSetup: (request: BrowserShellWorktreeSetupRequest) => Promise<BrowserShellWorktreeSetupResponse>
  runSetup: (request: BrowserShellWorktreeSetupRequest) => Promise<BrowserShellWorktreeSetupResponse>
}) {
  const descriptors = new Map(['browserShell', 'contentViewPage', 'chrome'].map(key =>
    [key, Object.getOwnPropertyDescriptor(window, key)]))
  restore = () => {
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(window, key, descriptor)
      else Reflect.deleteProperty(window, key)
    }
  }
  const listeners = new Map<string, Set<(payload: unknown) => void>>()
  const dispatch = (channel: string, payload: unknown) => {
    for (const callback of listeners.get(channel) ?? []) callback(payload)
  }
  const requests: RadiusCoreApiRequest[] = []
  const bridge = {
    onMessage(channel: string, callback: (payload: unknown) => void) {
      const bucket = listeners.get(channel) ?? new Set()
      bucket.add(callback); listeners.set(channel, bucket)
      return () => bucket.delete(callback)
    },
    postMessage(channel: string, payload: unknown) {
      if (channel === RADIUS_CORE_API_READY_REQUEST_CHANNEL) {
        dispatch(RADIUS_CORE_API_READY_CHANNEL, { ready: true })
        return
      }
      if (channel !== RADIUS_CORE_API_REQUEST_CHANNEL) return
      const request = payload as RadiusCoreApiRequest
      requests.push(request)
      // Model the separate host window while invoking the production router.
      // It captures browserShell synchronously before its first await.
      const pageShell = window.browserShell
      window.browserShell = { worktrees } as unknown as Window['browserShell']
      let response: Promise<unknown>
      try {
        response = isRadiusCoreHostApiPathAllowedForSurface('newtab', request.path, 'request')
          ? invokeRadiusCoreBrowserShellPath(request.path, request.args, { surfaceName: 'newtab', chatConversationId: null })
          : Promise.reject(new Error('API action is not allowed'))
      } finally { window.browserShell = pageShell }
      void response.then(result => dispatch(RADIUS_CORE_API_RESPONSE_CHANNEL,
        { requestId: request.requestId, success: true, result }), error => dispatch(RADIUS_CORE_API_RESPONSE_CHANNEL,
        { requestId: request.requestId, success: false, error: error.message }))
    },
  }
  Object.defineProperty(window, 'browserShell', { configurable: true, writable: true, value: undefined })
  Object.defineProperty(window, 'contentViewPage', { configurable: true, value: bridge })
  installRadiusCoreSurfaceBrowserShellShim()
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  cleanup = () => { act(() => root.unmount()); container.remove() }
  await act(async () => root.render(<WorktreeSetupStatus project={project} automationContext={automationContext} />))
  const click = async (text: string) => {
    const button = [...container.querySelectorAll('button')].find(button => button.textContent?.trim() === text)
    expect(button).toBeDefined()
    await act(async () => button!.click())
  }
  return { container, click, requests }
}

it('opens captured logs, retries once, and polls status through the real adapter and host router', async () => {
  vi.useFakeTimers()
  let snapshot: BrowserShellWorktreeSetupSnapshot = { workspaceId: 'worktree-1', projectPath: '/worktree',
    status: 'failed', output: 'Original setup log' }
  const getSetup = vi.fn(async () => ({ success: true as const, snapshot }))
  const runSetup = vi.fn(async () => {
    snapshot = { ...snapshot, status: 'running', output: 'Retry started' }
    return { success: true as const, snapshot }
  })
  const { container, click, requests } = await mountSetup({ getSetup, runSetup })
  await click('Setup failed')
  expect(container.querySelector('[role="dialog"]')?.textContent).toContain('Original setup log')
  expect(getSetup).toHaveBeenCalledWith(input)
  await click('Retry setup')
  expect(runSetup).toHaveBeenCalledExactlyOnceWith(input)
  expect(container.textContent).toContain('Retry started')
  snapshot = { ...snapshot, status: 'succeeded', output: 'Setup complete' }
  await act(async () => vi.advanceTimersByTime(500))
  expect(container.querySelector('button')).toBeNull()
  expect(requests.every(request => ['worktrees.getSetup', 'worktrees.runSetup'].includes(request.path))).toBe(true)
})

it('shows bridge read and retry errors and leaves retry enabled', async () => {
  const getSetup = vi.fn(async () => { throw new Error('Cannot read setup status') })
  const runSetup = vi.fn(async () => { throw new Error('Setup runner unavailable') })
  const { container, click } = await mountSetup({ getSetup, runSetup })
  await click('Setup failed')
  expect(container.textContent).toContain('Cannot read setup status')
  await click('Retry setup')
  expect(container.textContent).toContain('Setup runner unavailable')
  const retry = [...container.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Retry setup')
  expect(retry?.disabled).toBe(false)
})

it('shows a service rejection returned inside a successful bridge response', async () => {
  const getSetup = vi.fn(async () => ({ success: false as const, error: 'Worktree not found' }))
  const runSetup = vi.fn(async () => ({ success: false as const, error: 'Worktree is being deleted.' }))
  const { container, click } = await mountSetup({ getSetup, runSetup })
  await click('Setup failed')
  expect(container.textContent).toContain('Worktree not found')
  await click('Retry setup')
  expect(container.textContent).toContain('Worktree is being deleted.')
})
