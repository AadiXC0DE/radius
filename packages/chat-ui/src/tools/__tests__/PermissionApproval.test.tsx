// @vitest-environment jsdom
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { ToolItem } from '@inspector/chat-core'
import { PermissionApprovalCard } from '../PermissionApproval'
import { ToolHostProvider } from '../ToolHostContext'
import { McpTool } from '../Mcp/Container'
import { QuestionPrompt } from '../QuestionPrompt'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const cleanups: Array<() => void> = []
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup() })

it.each([
  { error: 'user rejected MCP tool call' },
  { error: { message: 'user rejected MCP tool call' } },
  { error: 'user rejected MCP tool call', content: [{ type: 'text', text: 'Additional tool output' }] },
])('a rejected MCP call displays its actual failure reason when expanded: %j', async (result) => {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  cleanups.push(() => { act(() => root.unmount()); container.remove() })
  const item: ToolItem = {
    kind: 'tool', key: 'rejected-call', runId: 'run', callId: 'rejected-call', label: 'Search notes',
    toolName: 'mcp__fixture__search_notes', status: 'completed',
    tool: { kind: 'unknown', protocol: 'mcp', mcp: { serverId: 'fixture', toolName: 'search_notes' } },
  }
  act(() => root.render(<ToolHostProvider value={{}}><McpTool item={item} payload={{ result }} /></ToolHostProvider>))
  const row = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Failed'))!
  expect(row).toBeDefined()
  await act(async () => row.click())
  expect(container.textContent).toContain('user rejected MCP tool call')
  if ('content' in result) expect(container.textContent).toContain('Additional tool output')
})

function mcpItem(permissionId = 'mcp-permission'): ToolItem {
  return {
    kind: 'tool', key: permissionId, runId: 'run', callId: permissionId, label: 'MCP approval', toolName: 'CodexMcpApproval', status: 'pending',
    permissionRequest: {
      permissionId, requestId: 'request', provider: 'codex', summary: 'Allow fixture to run search_notes?', defaultToNo: true,
      details: { reason: 'Search your notes', mcp: { serverName: 'fixture', arguments: { query: 'synthetic', limit: 3 } } },
      decisions: [{ id: 'allow_once', label: 'Run' }, { id: 'deny', label: 'Skip' }],
    },
  }
}

function renderMcp(reply?: ReturnType<typeof vi.fn>, initial = mcpItem()) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const render = (item: ToolItem) => act(() => root.render(<ToolHostProvider value={{ onPermissionReply: reply }}><PermissionApprovalCard item={item} /></ToolHostProvider>))
  render(initial)
  cleanups.push(() => { act(() => root.unmount()); container.remove() })
  return {
    container, render,
    button: (text: string) => [...container.querySelectorAll('button')].find((button) => button.textContent?.trim() === text)!,
  }
}

it('renders native MCP context with working Run/Skip and no unrelated approval-mode dropdown', async () => {
  const reply = vi.fn().mockResolvedValue({ ok: true })
  const { container, button } = renderMcp(reply)
  expect(container.querySelector('[data-permission-approval-card]')).not.toBeNull()
  expect(container.textContent).not.toContain('Run MCP Tool')
  expect(container.textContent).toContain('fixture')
  expect(container.textContent).toContain('search_notes')
  expect(container.textContent).toContain('Search your notes')
  expect(container.querySelector('[aria-label="MCP tool arguments"]')?.textContent).toContain('"query": "synthetic"')
  const details = document.getElementById(button('Details').getAttribute('aria-controls')!)!
  expect(details.hidden).toBe(true)
  expect(button('Details').getAttribute('aria-expanded')).toBe('false')
  await act(async () => button('Details').click())
  expect(details.hidden).toBe(false)
  expect(button('Details').getAttribute('aria-expanded')).toBe('true')
  expect(reply).not.toHaveBeenCalled()
  expect(container.textContent).not.toContain('Run Everything')
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  expect(reply).not.toHaveBeenCalled()
  await act(async () => button('Run').click())
  expect(reply).toHaveBeenCalledExactlyOnceWith({ permissionId: 'mcp-permission', requestId: 'request', decision: 'allow_once' })
  expect(button('Skip').disabled).toBe(true)
  expect(button('Sending…').disabled).toBe(true)
})

it('Skip sends denial and does not run the MCP tool', async () => {
  const reply = vi.fn().mockResolvedValue({ ok: true })
  const { button } = renderMcp(reply)
  await act(async () => button('Skip').click())
  expect(reply).toHaveBeenCalledExactlyOnceWith({ permissionId: 'mcp-permission', requestId: 'request', decision: 'deny' })
})

it('the question-style close button skips the tool request', async () => {
  const reply = vi.fn().mockResolvedValue({ ok: true })
  const { container } = renderMcp(reply)
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Skip tool request"]')!.click())
  expect(reply).toHaveBeenCalledExactlyOnceWith({ permissionId: 'mcp-permission', requestId: 'request', decision: 'deny' })
})

it('shares the question card surface and neutral pill actions without stealing composer focus', () => {
  const composer = document.createElement('textarea')
  document.body.append(composer)
  composer.focus()
  cleanups.push(() => composer.remove())
  const { container, button } = renderMcp(vi.fn())
  expect(document.activeElement).toBe(composer)

  const reference = document.createElement('div')
  document.body.append(reference)
  const root = createRoot(reference)
  cleanups.push(() => { act(() => root.unmount()); reference.remove() })
  act(() => root.render(<QuestionPrompt promptId="reference" autoFocus={false} questions={[{ question: 'Which notes?', header: 'Notes', options: [{ label: 'Obsidian' }] }]} />))
  expect(container.querySelector('[data-permission-approval-card]')?.className)
    .toBe(reference.querySelector('[data-question-prompt-card]')?.className)
  const referenceButtons = [...reference.querySelectorAll('button')]
  expect(button('Run').className).toBe(referenceButtons.find((entry) => entry.textContent === 'Send')?.className)
  expect(button('Skip').className).toBe(referenceButtons.find((entry) => entry.textContent === 'Skip')?.className)
  expect(document.activeElement).toBe(composer)
})

it('MCP approval controls are disabled when the host has no permission reply transport', () => {
  const { button } = renderMcp()
  expect(button('Run').disabled).toBe(true)
  expect(button('Skip').disabled).toBe(true)
})

it('MCP reply delivery blocks duplicate clicks and surfaces a retryable failure', async () => {
  let finish!: (value: { ok: boolean; error?: string }) => void
  const reply = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { finish = resolve })).mockResolvedValue({ ok: true })
  const { container, button } = renderMcp(reply)
  act(() => { button('Run').click(); button('Run').click(); button('Skip').click() })
  expect(reply).toHaveBeenCalledTimes(1)
  await act(async () => finish({ ok: false, error: 'Worker disconnected. Try again.' }))
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('Worker disconnected')
  expect(button('Run').disabled).toBe(false)
  await act(async () => button('Run').click())
  expect(reply).toHaveBeenCalledTimes(2)
})

it('rejected MCP reply promises permit retry and a different pending prompt resets submission state', async () => {
  const reply = vi.fn().mockRejectedValueOnce(new Error('Delivery failed')).mockResolvedValue({ ok: true })
  const { container, button, render } = renderMcp(reply)
  await act(async () => button('Run').click())
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('Delivery failed')
  await act(async () => button('Run').click())
  render(mcpItem('second-permission'))
  expect(button('Run').disabled).toBe(false)
  expect(container.querySelector('[role="alert"]')).toBeNull()
  await act(async () => button('Skip').click())
  expect(reply).toHaveBeenLastCalledWith({ permissionId: 'second-permission', requestId: 'request', decision: 'deny' })
})

it('MCP remember action displays only the provider-offered scope and uses its permission decision', async () => {
  const reply = vi.fn().mockResolvedValue({ ok: true })
  const item = mcpItem()
  item.permissionRequest!.decisions.push({ id: 'allow_always', label: 'Allow for this session' })
  const { button, container } = renderMcp(reply, item)
  expect(container.textContent).not.toContain('Always allow')
  await act(async () => button('Allow for this session').click())
  expect(reply).toHaveBeenCalledExactlyOnceWith({ permissionId: 'mcp-permission', requestId: 'request', decision: 'allow_always' })
})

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
