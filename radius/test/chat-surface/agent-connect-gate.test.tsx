// @vitest-environment jsdom
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { AgentConnectionStatusMap } from '../../src/shared/agent-auth/connect-prompt'
import type { BrowserShellAgentHarnessConnectResponse } from '../../src/shared/agent-auth/contracts'
import { AgentConnectBanner } from '../../src/renderer/features/chat/components/agent-connect-banner'
import {
  CONNECT_BANNER_DEBOUNCE_MS,
  deliverConnectHeldSend,
  heldSendOwnsDraft,
  useAgentConnectGate,
  type AgentConnectGate,
} from '../../src/renderer/features/chat/hooks/use-agent-connect-gate'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

type Held = { text: string }

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

const cleanups: Array<() => void> = []
beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.()
  vi.useRealTimers()
})

const advanceBannerDelay = (ms = CONNECT_BANNER_DEBOUNCE_MS) => act(() => { vi.advanceTimersByTime(ms) })

function mountGate(initial: { connectionStatus: AgentConnectionStatusMap | null; scopeKey?: string }) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const connects: Array<{ provider: string; result: ReturnType<typeof deferred<BrowserShellAgentHarnessConnectResponse>> }> = []
  const connect = vi.fn((provider: string) => {
    const result = deferred<BrowserShellAgentHarnessConnectResponse>()
    connects.push({ provider, result })
    return result.promise
  })
  // What the main process answers when asked for the status right now.
  const live = { connected: false }
  const check = vi.fn(async (): Promise<BrowserShellAgentHarnessConnectResponse> => (
    { status: live.connected ? 'connected' : 'not-connected' }
  ))
  const openSettings = vi.fn()
  const onProceed = vi.fn<(held: Held) => void>()
  const onHold = vi.fn()
  let gate!: AgentConnectGate<Held>
  let props = { connectionStatus: initial.connectionStatus, scopeKey: initial.scopeKey ?? 'chat-1' }

  function Harness(current: typeof props) {
    gate = useAgentConnectGate<Held>({
      connectionStatus: current.connectionStatus,
      scopeKey: current.scopeKey,
      connect,
      check,
      openSettings,
      onProceed,
      onHold,
    })
    return <AgentConnectBanner banner={gate.banner} />
  }
  const render = () => act(() => { root.render(<Harness {...props} />) })
  render()
  let mounted = true
  const unmount = () => {
    if (!mounted) return
    mounted = false
    act(() => root.unmount())
    container.remove()
  }
  cleanups.push(unmount)

  return {
    unmount,
    connect,
    connects,
    check,
    live,
    openSettings,
    onProceed,
    onHold,
    banner: () => gate.banner,
    gate: () => gate,
    requestConnect: (provider: string) => act(() => { gate.requestConnect(provider) }),
    draftChanged: () => act(() => { gate.draftChanged() }),
    hold: async (held: Held, provider: string) => {
      let result = false
      await act(async () => { result = await gate.gate(held, provider) })
      return result
    },
    focusWindow: () => act(async () => {
      window.dispatchEvent(new Event('focus'))
      await Promise.resolve()
      await Promise.resolve()
    }),
    update: (next: Partial<typeof props>) => {
      props = { ...props, ...next }
      render()
    },
    clickAction: () => act(() => {
      const button = [...container.querySelectorAll('button')].find(node => node.getAttribute('aria-label') !== 'Dismiss')
      button?.click()
    }),
    clickDismiss: () => act(() => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')?.click()
    }),
    text: () => container.textContent ?? '',
    settle: (index: number, result: BrowserShellAgentHarnessConnectResponse) => act(async () => {
      connects[index]!.result.resolve(result)
      await Promise.resolve()
    }),
  }
}

it('holds a send for a disconnected Codex and asks for the ChatGPT plan', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false, 'claude-code': false } })

  expect(await view.hold({ text: 'hello' }, 'codex-bridge')).toBe(true)

  expect(view.onProceed).not.toHaveBeenCalled()
  expect(view.onHold).toHaveBeenCalledTimes(1)
  expect(view.text()).toContain('Connect your ChatGPT plan')
  expect(view.text()).toContain('Use your ChatGPT plan in Radius.')
  expect(view.text()).toContain('Continue with ChatGPT')
})

it('lets a send through when the provider is connected or its status is still unknown', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': true } })
  expect(await view.hold({ text: 'hello' }, 'codex-bridge')).toBe(false)
  expect(view.banner()).toBeNull()

  view.update({ connectionStatus: null })
  expect(await view.hold({ text: 'hello' }, 'codex-bridge')).toBe(false)
  expect(view.onHold).not.toHaveBeenCalled()
  // The normal case costs nothing: no status read when nothing says disconnected.
  expect(view.check).not.toHaveBeenCalled()
})

it('signs in from the banner and sends the held message once, even though the status also flips', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  await view.hold({ text: 'hello' }, 'codex-bridge')

  view.clickAction()
  expect(view.connect).toHaveBeenCalledWith('codex-bridge')
  expect(view.text()).toContain('Your message sends when you are connected.')
  expect(view.onProceed).not.toHaveBeenCalled()

  await view.settle(0, { status: 'connected' })
  view.update({ connectionStatus: { 'codex-bridge': true } })

  expect(view.onProceed).toHaveBeenCalledTimes(1)
  expect(view.onProceed).toHaveBeenCalledWith({ text: 'hello' })
  expect(view.banner()).toBeNull()
})

it('keeps waiting while the user is still signing in, then sends when the status changes', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  await view.hold({ text: 'hello' }, 'codex-bridge')
  view.clickAction()

  // The main process answers before the user has finished in the browser.
  await view.settle(0, { status: 'started' })
  expect(view.onProceed).not.toHaveBeenCalled()
  expect(view.banner()?.busy).toBe(true)
  expect(view.text()).toContain('Open sign-in again')

  view.update({ connectionStatus: { 'codex-bridge': true } })
  expect(view.onProceed).toHaveBeenCalledTimes(1)
})

it('does not hold when the provider was connected outside Radius and the status is only stale', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  view.live.connected = true

  expect(await view.hold({ text: 'hello' }, 'codex-bridge')).toBe(false)

  expect(view.check).toHaveBeenCalledWith('codex-bridge')
  expect(view.banner()).toBeNull()
  expect(view.onHold).not.toHaveBeenCalled()
})

it('sends a held message when the user comes back after logging in somewhere else', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  await view.hold({ text: 'hello' }, 'codex-bridge')

  view.live.connected = true
  await view.focusWindow()

  expect(view.onProceed).toHaveBeenCalledTimes(1)
  expect(view.onProceed).toHaveBeenCalledWith({ text: 'hello' })
})

it('holds on the status it already has when a fresh one cannot be read', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  view.check.mockRejectedValueOnce(new Error('bridge closed'))
  expect(await view.hold({ text: 'hello' }, 'codex-bridge')).toBe(true)
  expect(view.text()).toContain('Connect your ChatGPT plan')
})

it('treats a second Enter during the status read as the same send', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  view.live.connected = true
  let first = false
  let second = false
  await act(async () => {
    const a = view.gate().gate({ text: 'hello' }, 'codex-bridge')
    const b = view.gate().gate({ text: 'hello' }, 'codex-bridge')
    ;[first, second] = await Promise.all([a, b])
  })
  // Only one of the two may go out.
  expect([first, second].filter(held => !held)).toHaveLength(1)
})

it('sends the held message when the provider is connected somewhere else, such as Settings', async () => {
  const view = mountGate({ connectionStatus: { 'claude-code': false } })
  await view.hold({ text: 'hi claude' }, 'claude-code')
  expect(view.text()).toContain('Connect your Claude plan')

  view.update({ connectionStatus: { 'claude-code': true } })

  expect(view.connect).not.toHaveBeenCalled()
  expect(view.onProceed).toHaveBeenCalledTimes(1)
  expect(view.onProceed).toHaveBeenCalledWith({ text: 'hi claude' })
})

it('keeps holding after a cancelled sign-in and shows a failed one', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  await view.hold({ text: 'hello' }, 'codex-bridge')

  view.clickAction()
  await view.settle(0, { status: 'not-connected' })
  expect(view.onProceed).not.toHaveBeenCalled()
  expect(view.banner()?.busy).toBe(false)
  expect(view.text()).toContain('Continue with ChatGPT')

  view.clickAction()
  await view.settle(1, { status: 'error', message: 'Login server did not start.' })
  expect(view.onProceed).not.toHaveBeenCalled()
  expect(view.text()).toContain('Login server did not start.')
})

it('ignores the result of a sign-in that was restarted', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  await view.hold({ text: 'hello' }, 'codex-bridge')

  view.clickAction()
  view.clickAction()
  expect(view.connect).toHaveBeenCalledTimes(2)

  // Starting the second sign-in cancels the first, which then reports late.
  await view.settle(0, { status: 'not-connected' })
  expect(view.banner()?.busy).toBe(true)

  await view.settle(1, { status: 'connected' })
  expect(view.onProceed).toHaveBeenCalledTimes(1)
})

it('sends Cursor to Settings instead of starting a sign-in', async () => {
  const view = mountGate({ connectionStatus: { cursor: false } })
  await view.hold({ text: 'hello' }, 'cursor')
  expect(view.text()).toContain('Add your Cursor API key')

  view.clickAction()

  expect(view.openSettings).toHaveBeenCalledTimes(1)
  expect(view.connect).not.toHaveBeenCalled()
  // Still held: it sends once the key is saved and Cursor reports connected.
  expect(view.banner()).not.toBeNull()
  view.update({ connectionStatus: { cursor: true } })
  expect(view.onProceed).toHaveBeenCalledWith({ text: 'hello' })
})

it('opens Settings when the provider turns out to have no sign-in flow', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  await view.hold({ text: 'hello' }, 'codex-bridge')
  view.clickAction()
  await view.settle(0, { status: 'needs-settings' })
  expect(view.openSettings).toHaveBeenCalledTimes(1)
  expect(view.onProceed).not.toHaveBeenCalled()
})

it('never sends a dismissed message, even if the provider connects later', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  await view.hold({ text: 'hello' }, 'codex-bridge')
  view.clickAction()

  view.clickDismiss()
  expect(view.banner()).toBeNull()

  await view.settle(0, { status: 'connected' })
  view.update({ connectionStatus: { 'codex-bridge': true } })
  expect(view.onProceed).not.toHaveBeenCalled()
})

it('drops a held message when the conversation changes', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false }, scopeKey: 'chat-1' })
  await view.hold({ text: 'for chat 1' }, 'codex-bridge')

  view.update({ scopeKey: 'chat-2' })
  expect(view.banner()).toBeNull()

  view.update({ connectionStatus: { 'codex-bridge': true } })
  expect(view.onProceed).not.toHaveBeenCalled()
})

it('drops an older held message when a newer send goes out on a connected provider', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false, 'claude-code': true } })
  await view.hold({ text: 'held for codex' }, 'codex-bridge')

  expect(await view.hold({ text: 'sent with claude' }, 'claude-code')).toBe(false)
  expect(view.banner()).toBeNull()

  view.update({ connectionStatus: { 'codex-bridge': true, 'claude-code': true } })
  expect(view.onProceed).not.toHaveBeenCalled()
})

it('starts sign-in immediately and debounces the model picker fallback banner', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false, 'claude-code': false } })

  view.requestConnect('codex-bridge')

  expect(view.connect).toHaveBeenCalledWith('codex-bridge')
  expect(view.openSettings).not.toHaveBeenCalled()
  expect(view.banner()).toBeNull()
  expect(view.text()).toBe('')
  await view.settle(0, { status: 'started' })
  advanceBannerDelay(CONNECT_BANNER_DEBOUNCE_MS - 1)
  expect(view.text()).toBe('')
  advanceBannerDelay(1)
  expect(view.text()).toContain('Connect your ChatGPT plan')
  expect(view.text()).toContain('Finish signing in to start chatting.')
  expect(view.text()).not.toContain('Your message sends')
  expect(view.text()).toContain('Open sign-in again')

  await view.settle(0, { status: 'started' })
  view.update({ connectionStatus: { 'codex-bridge': true, 'claude-code': false } })

  expect(view.banner()).toBeNull()
  expect(view.onProceed).not.toHaveBeenCalled()
})

it('keeps a message held for the provider the model picker connects', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  await view.hold({ text: 'hello' }, 'codex-bridge')

  view.requestConnect('codex-bridge')
  expect(view.connect).toHaveBeenCalledTimes(1)
  expect(view.text()).toContain('Your message sends when you are connected.')

  view.update({ connectionStatus: { 'codex-bridge': true } })
  expect(view.onProceed).toHaveBeenCalledTimes(1)
  expect(view.onProceed).toHaveBeenCalledWith({ text: 'hello' })
})

it('restarts the banner debounce when sign-in is requested again', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  view.requestConnect('codex-bridge')
  advanceBannerDelay(CONNECT_BANNER_DEBOUNCE_MS - 1)
  view.requestConnect('codex-bridge')
  expect(view.connect).toHaveBeenCalledTimes(2)
  // The superseded attempt cannot surface an error or end the new delay.
  await view.settle(0, { status: 'error', message: 'Superseded sign-in' })
  advanceBannerDelay(CONNECT_BANNER_DEBOUNCE_MS - 1)
  expect(view.text()).toBe('')
  advanceBannerDelay(1)
  expect(view.text()).toContain('Open sign-in again')
  expect(view.text()).not.toContain('Superseded sign-in')
  // Once shown, reopening sign-in should not hide the banner again.
  view.requestConnect('codex-bridge')
  expect(view.text()).toContain('Open sign-in again')
})

it.each(['result', 'broadcast'] as const)('never shows the banner after connecting during the debounce via %s', async (via) => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  view.requestConnect('codex-bridge')
  if (via === 'result') await view.settle(0, { status: 'connected' })
  else view.update({ connectionStatus: { 'codex-bridge': true } })
  advanceBannerDelay()
  expect(view.banner()).toBeNull()
  expect(view.text()).toBe('')
  expect(view.onProceed).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('cancels a delayed banner when the conversation changes', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  view.requestConnect('codex-bridge')
  view.update({ scopeKey: 'chat-2' })
  await view.settle(0, { status: 'error', message: 'Old conversation' })
  advanceBannerDelay()
  expect(view.text()).toBe('')
  expect(view.banner()).toBeNull()
  expect(vi.getTimerCount()).toBe(0)
})

it('gives a replacement provider its own full banner debounce', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false, 'claude-code': false } })
  view.requestConnect('codex-bridge')
  advanceBannerDelay(CONNECT_BANNER_DEBOUNCE_MS - 1)
  view.requestConnect('claude-code')
  await view.settle(0, { status: 'connected' })
  advanceBannerDelay(CONNECT_BANNER_DEBOUNCE_MS - 1)
  expect(view.text()).toBe('')
  advanceBannerDelay(1)
  expect(view.text()).toContain('Connect your Claude plan')
  expect(view.text()).not.toContain('ChatGPT')
})

it('clears the debounce and ignores sign-in completion after unmount', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  view.requestConnect('codex-bridge')
  expect(vi.getTimerCount()).toBe(1)
  view.unmount()
  expect(vi.getTimerCount()).toBe(0)
  await view.settle(0, { status: 'needs-settings' })
  expect(view.openSettings).not.toHaveBeenCalled()
})

it('drops a message held for one provider when the model picker connects another', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false, 'claude-code': false } })
  await view.hold({ text: 'for claude' }, 'claude-code')

  view.requestConnect('codex-bridge')
  advanceBannerDelay()
  expect(view.text()).toContain('Connect your ChatGPT plan')
  expect(view.text()).not.toContain('Your message sends')

  view.update({ connectionStatus: { 'codex-bridge': true, 'claude-code': true } })
  expect(view.banner()).toBeNull()
  expect(view.onProceed).not.toHaveBeenCalled()
})

it('keeps the sign-in running when a message is sent while the picker banner is up', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  view.requestConnect('codex-bridge')

  expect(await view.hold({ text: 'hello' }, 'codex-bridge')).toBe(true)
  expect(view.text()).toContain('Your message sends when you are connected.')
  expect(view.text()).toContain('Open sign-in again')

  // The sign-in started before the message still reports back.
  await view.settle(0, { status: 'connected' })
  expect(view.onProceed).toHaveBeenCalledWith({ text: 'hello' })
})

it('sends the model picker to Settings for a provider with no sign-in', async () => {
  const view = mountGate({ connectionStatus: { cursor: false } })

  view.requestConnect('cursor')

  expect(view.openSettings).toHaveBeenCalledTimes(1)
  expect(view.connect).not.toHaveBeenCalled()
  expect(view.banner()).toBeNull()
})

it('shows a sign-in failure for a connect started from the model picker', async () => {
  const view = mountGate({ connectionStatus: { 'claude-code': false } })
  view.requestConnect('claude-code')

  await view.settle(0, { status: 'error', message: 'Could not start Claude.' })

  expect(view.text()).toContain('Could not start Claude.')
  expect(view.text()).toContain('Use your Claude plan in Radius.')
  expect(view.text()).toContain('Continue with Claude')
})

it('does not hold a send whose conversation changed while its status was read', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false }, scopeKey: 'chat-1' })
  const read = deferred<BrowserShellAgentHarnessConnectResponse>()
  view.check.mockImplementationOnce(() => read.promise)
  let stopped = false
  let pending!: Promise<boolean>
  await act(async () => { pending = view.gate().gate({ text: 'for chat 1' }, 'codex-bridge') })

  view.update({ scopeKey: 'chat-2' })
  await act(async () => {
    read.resolve({ status: 'not-connected' })
    stopped = await pending
  })

  // Stopped, but not kept where a later connection could deliver it to chat 2.
  expect(stopped).toBe(true)
  expect(view.banner()).toBeNull()
  view.update({ connectionStatus: { 'codex-bridge': true } })
  expect(view.onProceed).not.toHaveBeenCalled()
})

it('drops a held message when the conversation changes in the same update that connects the provider', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false }, scopeKey: 'chat-1' })
  await view.hold({ text: 'for chat 1' }, 'codex-bridge')

  view.update({ scopeKey: 'chat-2', connectionStatus: { 'codex-bridge': true } })

  expect(view.onProceed).not.toHaveBeenCalled()
  expect(view.banner()).toBeNull()
})

it('holds a send in a new conversation while a status read from the previous one is still out', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false }, scopeKey: 'chat-1' })
  const read = deferred<BrowserShellAgentHarnessConnectResponse>()
  view.check.mockImplementationOnce(() => read.promise)
  let pending!: Promise<boolean>
  await act(async () => { pending = view.gate().gate({ text: 'for chat 1' }, 'codex-bridge') })

  view.update({ scopeKey: 'chat-2' })
  expect(await view.hold({ text: 'for chat 2' }, 'codex-bridge')).toBe(true)
  expect(view.text()).toContain('Connect your ChatGPT plan')

  await act(async () => {
    read.resolve({ status: 'not-connected' })
    await pending
  })
  view.update({ connectionStatus: { 'codex-bridge': true } })

  expect(view.onProceed).toHaveBeenCalledTimes(1)
  expect(view.onProceed).toHaveBeenCalledWith({ text: 'for chat 2' })
})

it('does not hold a send when the model picker connected another provider during its status read', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false, 'claude-code': false } })
  const read = deferred<BrowserShellAgentHarnessConnectResponse>()
  view.check.mockImplementationOnce(() => read.promise)
  let pending!: Promise<boolean>
  await act(async () => { pending = view.gate().gate({ text: 'for claude' }, 'claude-code') })

  view.requestConnect('codex-bridge')
  await act(async () => {
    read.resolve({ status: 'not-connected' })
    await pending
  })

  advanceBannerDelay()
  expect(view.banner()?.prompt.provider).toBe('codex-bridge')
  expect(view.banner()?.holdsMessage).toBe(false)
  view.update({ connectionStatus: { 'codex-bridge': true, 'claude-code': true } })
  expect(view.onProceed).not.toHaveBeenCalled()
})

it('runs the stale-session warning before a released message goes out', async () => {
  const send = vi.fn<(held: Held) => void>()
  const warn = { gate: vi.fn(async () => true) }
  await deliverConnectHeldSend({ text: 'hello' }, {
    staleResumeGate: warn,
    conversationId: 'chat-1',
    provider: 'codex-bridge',
    isStillCurrent: () => true,
    send,
  })
  // The warning card took the send over; it decides what happens next.
  expect(warn.gate).toHaveBeenCalledWith({ text: 'hello' }, 'chat-1', 'codex-bridge')
  expect(send).not.toHaveBeenCalled()

  const clear = { gate: vi.fn(async () => false) }
  await deliverConnectHeldSend({ text: 'hello' }, {
    staleResumeGate: clear,
    conversationId: 'chat-1',
    provider: 'codex-bridge',
    isStillCurrent: () => true,
    send,
  })
  expect(send).toHaveBeenCalledTimes(1)
  expect(send).toHaveBeenCalledWith({ text: 'hello' })
})

it('drops a released message when the conversation or draft changed during the stale-session check', async () => {
  const send = vi.fn<(held: Held) => void>()
  let current = true
  const clear = { gate: vi.fn(async () => { current = false; return false }) }
  await deliverConnectHeldSend({ text: 'hello' }, {
    staleResumeGate: clear,
    conversationId: 'chat-1',
    provider: 'codex-bridge',
    isStillCurrent: () => current,
    send,
  })
  expect(send).not.toHaveBeenCalled()
})

it('lets a surface see that the draft changed after a message was released', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  await view.hold({ text: 'hello' }, 'codex-bridge')
  let versionAtRelease = -1
  view.onProceed.mockImplementation(() => { versionAtRelease = view.gate().draftVersion() })

  view.update({ connectionStatus: { 'codex-bridge': true } })
  expect(view.onProceed).toHaveBeenCalledTimes(1)
  expect(view.gate().draftVersion()).toBe(versionAtRelease)

  // The surface is still checking the stale-session warning when the user types.
  view.draftChanged()
  expect(view.gate().draftVersion()).not.toBe(versionAtRelease)
})

it('stops a send whose conversation changed during its status read even when the provider is connected', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false }, scopeKey: 'chat-1' })
  const read = deferred<BrowserShellAgentHarnessConnectResponse>()
  view.check.mockImplementationOnce(() => read.promise)
  let stopped = false
  let pending!: Promise<boolean>
  await act(async () => { pending = view.gate().gate({ text: 'for chat 1' }, 'codex-bridge') })

  view.update({ scopeKey: 'chat-2' })
  await act(async () => {
    read.resolve({ status: 'connected' })
    stopped = await pending
  })

  // Letting it through now would send it from whatever conversation is open.
  expect(stopped).toBe(true)
  expect(view.banner()).toBeNull()
})

it('stops an older send when a newer one went out during its status read', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': true, 'claude-code': false } })
  const read = deferred<BrowserShellAgentHarnessConnectResponse>()
  view.check.mockImplementationOnce(() => read.promise)
  let older = false
  let pending!: Promise<boolean>
  await act(async () => { pending = view.gate().gate({ text: 'hello' }, 'claude-code') })

  // The user switched to a connected provider and sent again.
  expect(await view.hold({ text: 'hello' }, 'codex-bridge')).toBe(false)
  await act(async () => {
    read.resolve({ status: 'not-connected' })
    older = await pending
  })

  expect(older).toBe(true)
  expect(view.banner()).toBeNull()
  view.update({ connectionStatus: { 'codex-bridge': true, 'claude-code': true } })
  expect(view.onProceed).not.toHaveBeenCalled()
})

it('drops a message held for another provider when the model picker opens Settings for Cursor', async () => {
  const view = mountGate({ connectionStatus: { 'claude-code': false, cursor: false } })
  await view.hold({ text: 'for claude' }, 'claude-code')

  view.requestConnect('cursor')

  expect(view.openSettings).toHaveBeenCalledTimes(1)
  expect(view.banner()).toBeNull()
  view.update({ connectionStatus: { 'claude-code': true, cursor: false } })
  expect(view.onProceed).not.toHaveBeenCalled()
})

it('gives up a held message when the draft is edited, and keeps the banner', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  await view.hold({ text: 'hello' }, 'codex-bridge')
  view.clickAction()
  expect(view.text()).toContain('Your message sends when you are connected.')

  // Sending the held message would clear what the user is typing now.
  view.draftChanged()

  expect(view.banner()?.holdsMessage).toBe(false)
  expect(view.text()).toContain('Connect your ChatGPT plan')
  expect(view.text()).not.toContain('Your message sends')
  // The sign-in that was running carries on.
  expect(view.text()).toContain('Open sign-in again')

  view.update({ connectionStatus: { 'codex-bridge': true } })
  expect(view.banner()).toBeNull()
  expect(view.onProceed).not.toHaveBeenCalled()
})

it('does not hold a send whose draft was edited while its status was read', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  const read = deferred<BrowserShellAgentHarnessConnectResponse>()
  view.check.mockImplementationOnce(() => read.promise)
  let stopped = false
  let pending!: Promise<boolean>
  await act(async () => { pending = view.gate().gate({ text: 'hello' }, 'codex-bridge') })

  view.draftChanged()
  await act(async () => {
    read.resolve({ status: 'not-connected' })
    stopped = await pending
  })

  expect(stopped).toBe(true)
  expect(view.banner()).toBeNull()
  view.update({ connectionStatus: { 'codex-bridge': true } })
  expect(view.onProceed).not.toHaveBeenCalled()
})

it('ignores draft changes when nothing is held', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  view.draftChanged()
  expect(view.banner()).toBeNull()

  view.requestConnect('codex-bridge')
  view.draftChanged()
  advanceBannerDelay()
  expect(view.banner()?.prompt.provider).toBe('codex-bridge')
  expect(view.text()).toContain('Open sign-in again')
})

it('tells whether the composer still holds the draft a held send was made from', async () => {
  const view = mountGate({ connectionStatus: { 'codex-bridge': false } })
  // Read when the send starts, before any wait.
  const heldDraftVersion = view.gate().draftVersion()
  expect(heldSendOwnsDraft(heldDraftVersion, view.gate().draftVersion())).toBe(true)

  // The user edits while the send waits on sign-in or the stale-session warning.
  view.draftChanged()
  expect(heldSendOwnsDraft(heldDraftVersion, view.gate().draftVersion())).toBe(false)

  // A send made from the edited draft owns it; the older one still does not.
  const newerDraftVersion = view.gate().draftVersion()
  expect(heldSendOwnsDraft(newerDraftVersion, view.gate().draftVersion())).toBe(true)
  expect(heldSendOwnsDraft(heldDraftVersion, view.gate().draftVersion())).toBe(false)
})

it('treats a send with no recorded draft version as owning the draft', () => {
  // Sends that never went through a composer gate clear as they always did.
  expect(heldSendOwnsDraft(undefined, 3)).toBe(true)
})
