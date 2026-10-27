// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { QueuedMessagesPanel } from '../QueuedMessagesPanel'

vi.mock('@inspector/ui', () => ({
  Button: ({ variant: _variant, size: _size, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string; size?: string }) => <button {...props} />,
  cn: (...values: unknown[]) => values.filter(Boolean).join(' '),
}))

it('navigates queue actions, skips disabled editing, and restores focus on Escape', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const clear = vi.fn()
  try {
    await act(async () => root.render(<QueuedMessagesPanel queueFeature={{
      messages: [{ id: 'first', text: 'First follow-up' }, { id: 'last', text: 'Last follow-up' }],
      onEdit: vi.fn(), onTurnOffQueueing: clear,
    }} />))
    const triggers = container.querySelectorAll<HTMLButtonElement>('[aria-label="Queued message actions"]')
    await act(async () => triggers[0].click())
    expect(document.activeElement?.textContent).toBe('Clear queue')
    expect(container.querySelector<HTMLButtonElement>('[data-chat-queued-message-edit]')?.disabled).toBe(true)
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    expect(document.activeElement).toBe(triggers[0])
    await act(async () => triggers[1].click())
    expect(document.activeElement?.textContent).toBe('Edit message')
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })))
    expect(document.activeElement?.textContent).toBe('Clear queue')
    await act(async () => (document.activeElement as HTMLButtonElement).click())
    expect(clear).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[role="menu"]')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  }
})
