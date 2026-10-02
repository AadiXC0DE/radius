// @vitest-environment jsdom
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { ToolItem } from '@inspector/chat-core'
import { PermissionApprovalCard } from '../PermissionApproval'
import { ToolHostProvider } from '../ToolHostContext'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('guarded approval starts on No, ignores the global Enter shortcut, and accepts an explicit choice', async () => {
  const reply = vi.fn().mockResolvedValue({ ok: true })
  const item: ToolItem = {
    kind: 'tool', key: 'guarded', runId: 'run', callId: 'call', label: 'Permission', toolName: 'Bash', status: 'pending',
    permissionRequest: {
      permissionId: 'permission', requestId: 'request', provider: 'claude-code', summary: 'Approve this action?',
      defaultToNo: true, decisions: [{ id: 'allow_once', label: 'Allow once' }, { id: 'deny', label: 'Deny' }],
    },
  }
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  try {
    act(() => root.render(<ToolHostProvider value={{ onPermissionReply: reply }}><PermissionApprovalCard item={item} /></ToolHostProvider>))
    expect(container.textContent).toContain('Add note')
    expect(container.textContent).not.toContain("don't ask again")
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })))
    expect(reply).not.toHaveBeenCalled()
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })))
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })))
    expect(reply).not.toHaveBeenCalled()
    const allow = [...container.querySelectorAll('button')].find((button) => button.textContent?.trim().endsWith('Yes'))!
    await act(async () => allow.click())
    expect(reply).toHaveBeenCalledWith(expect.objectContaining({ decision: 'allow_once', permissionId: 'permission' }))
  } finally { act(() => root.unmount()); container.remove() }
})
