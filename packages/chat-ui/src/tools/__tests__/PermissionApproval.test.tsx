// @vitest-environment jsdom
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { ToolItem } from '@inspector/chat-core'
import { PermissionApprovalCard } from '../PermissionApproval'
import { ToolHostProvider } from '../ToolHostContext'
import { McpTool } from '../Mcp/Container'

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
    button: (text: string) => [...container.querySelectorAll('button')].find((button) => (button.getAttribute('aria-label') ?? button.textContent?.trim()) === text)!,
  }
}

it('renders Codex-style MCP context with visible argument rows and Allow once/Deny', async () => {
  const reply = vi.fn().mockResolvedValue({ ok: true })
  const { container, button } = renderMcp(reply)
  expect(container.querySelector('[data-permission-approval-card]')).not.toBeNull()
  expect(container.textContent).not.toContain('Run MCP Tool')
  expect(container.textContent).toContain('fixture')
  expect(container.textContent).toContain('search_notes')
  expect(container.querySelector('[title="Search your notes"]')).not.toBeNull()
  const argumentsList = container.querySelector('dl[aria-label="MCP tool arguments"]')!
  expect([...argumentsList.querySelectorAll('dt')].map(entry => entry.textContent)).toEqual(['query', 'limit'])
  expect([...argumentsList.querySelectorAll('dd')].map(entry => entry.textContent)).toEqual(['synthetic', '3'])
  expect(container.querySelector('[aria-expanded]')).toBeNull()
  expect(container.textContent).not.toContain('Run Everything')
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  expect(reply).not.toHaveBeenCalled()
  await act(async () => button('Allow once').click())
  expect(reply).toHaveBeenCalledExactlyOnceWith({ permissionId: 'mcp-permission', requestId: 'request', decision: 'allow_once' })
  expect(button('Deny').disabled).toBe(true)
  expect(button('Sending…').disabled).toBe(true)
})

it('Deny sends denial and does not run the MCP tool', async () => {
  const reply = vi.fn().mockResolvedValue({ ok: true })
  const { button } = renderMcp(reply)
  await act(async () => button('Deny').click())
  expect(reply).toHaveBeenCalledExactlyOnceWith({ permissionId: 'mcp-permission', requestId: 'request', decision: 'deny' })
})

it('does not take focus from the composer or approve from a global keypress', () => {
  const composer = document.createElement('textarea')
  document.body.append(composer)
  composer.focus()
  cleanups.push(() => composer.remove())
  const reply = vi.fn()
  renderMcp(reply)
  expect(document.activeElement).toBe(composer)
  act(() => composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  expect(reply).not.toHaveBeenCalled()
})

it.each([
  ['Enter', 'allow_once'],
  ['Escape', 'deny'],
])('the focused approval card handles %s as %s', async (key, decision) => {
  const reply = vi.fn().mockResolvedValue({ ok: true })
  const { container } = renderMcp(reply)
  const card = container.querySelector<HTMLElement>('[data-permission-approval-card]')!
  card.focus()
  await act(async () => card.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
  expect(reply).toHaveBeenCalledExactlyOnceWith({ permissionId: 'mcp-permission', requestId: 'request', decision })
})

it('Enter on a focused Deny button does not approve the request', () => {
  const reply = vi.fn()
  const { button } = renderMcp(reply)
  button('Deny').focus()
  act(() => button('Deny').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })))
  expect(reply).not.toHaveBeenCalled()
})

it('keeps structured and empty arguments readable without hiding approval controls', () => {
  const item = mcpItem()
  item.permissionRequest!.details!.mcp!.arguments = { file_path: '/notes/meeting.md', options: { limit: 3, archived: false }, tags: ['project'] }
  const { container, button, render } = renderMcp(vi.fn(), item)
  expect(container.querySelector('dl')?.textContent).toContain('file_path/notes/meeting.md')
  expect(container.querySelector('dl')?.textContent).toContain('"archived": false')
  expect(button('Allow once').disabled).toBe(false)
  const empty = mcpItem('empty')
  empty.permissionRequest!.details!.mcp!.arguments = {}
  render(empty)
  expect(container.querySelector('dl')).toBeNull()
  expect(button('Deny').disabled).toBe(false)
})

it('MCP approval controls are disabled when the host has no permission reply transport', () => {
  const { button } = renderMcp()
  expect(button('Allow once').disabled).toBe(true)
  expect(button('Deny').disabled).toBe(true)
})

it('MCP reply delivery blocks duplicate clicks and surfaces a retryable failure', async () => {
  let finish!: (value: { ok: boolean; error?: string }) => void
  const reply = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { finish = resolve })).mockResolvedValue({ ok: true })
  const { container, button } = renderMcp(reply)
  act(() => { button('Allow once').click(); button('Allow once').click(); button('Deny').click() })
  expect(reply).toHaveBeenCalledTimes(1)
  await act(async () => finish({ ok: false, error: 'Worker disconnected. Try again.' }))
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('Worker disconnected')
  expect(button('Allow once').disabled).toBe(false)
  await act(async () => button('Allow once').click())
  expect(reply).toHaveBeenCalledTimes(2)
})

it('rejected MCP reply promises permit retry and a different pending prompt resets submission state', async () => {
  const reply = vi.fn().mockRejectedValueOnce(new Error('Delivery failed')).mockResolvedValue({ ok: true })
  const { container, button, render } = renderMcp(reply)
  await act(async () => button('Allow once').click())
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('Delivery failed')
  await act(async () => button('Allow once').click())
  render(mcpItem('second-permission'))
  expect(button('Allow once').disabled).toBe(false)
  expect(container.querySelector('[role="alert"]')).toBeNull()
  await act(async () => button('Deny').click())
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


it.each([
  ['allow', 'mcp__fixture__search_notes'],
  ['deny', 'mcp__fixture__search_notes'],
  ['allow', 'CodexMcpTool'],
])('legacy MCP %s for %s uses the shared card and call transport', async (choice, toolName) => {
  const approveTool = vi.fn()
  const skipTool = vi.fn()
  const setApprovalMode = vi.fn()
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  cleanups.push(() => { act(() => root.unmount()); container.remove() })
  const item: ToolItem = {
    kind: 'tool', key: 'legacy-call', runId: 'run', callId: 'legacy-call', label: 'Search notes',
    toolName, status: 'pending',
  }
  act(() => root.render(<ToolHostProvider value={{ approvalMode: 'ask_first', approveTool, skipTool, setApprovalMode }}>
    <McpTool item={item} payload={{ args: { ...(toolName === 'CodexMcpTool' ? { server: 'fixture', name: 'search_notes' } : {}), query: 'meeting notes' } }} />
  </ToolHostProvider>))
  expect(container.querySelector('[data-permission-approval-card]')).not.toBeNull()
  expect(container.textContent).toContain('Allow the fixture MCP server to run tool "search_notes"?')
  expect(container.querySelector('dd')?.textContent).toBe('meeting notes')
  expect(container.textContent).not.toContain('Run MCP Tool')
  expect(container.textContent).not.toContain('Always allow all tools')
  const button = container.querySelector<HTMLButtonElement>(`button[aria-label="${choice === 'allow' ? 'Allow once' : 'Deny'}"]`)!
  await act(async () => { button.click(); button.click() })
  expect(choice === 'allow' ? approveTool : skipTool).toHaveBeenCalledExactlyOnceWith('legacy-call', 'run')
  expect(choice === 'allow' ? skipTool : approveTool).not.toHaveBeenCalled()
  expect(setApprovalMode).not.toHaveBeenCalled()
})

it('Claude MCP requests use the server card and plain Deny without requiring guidance', async () => {
  const reply = vi.fn().mockResolvedValue({ ok: true })
  const item = mcpItem()
  item.permissionRequest!.provider = 'claude-code'
  const { container, button } = renderMcp(reply, item)
  expect(container.querySelector('[data-provider="claude-code"]')).not.toBeNull()
  expect(container.textContent).not.toContain('Add note')
  await act(async () => button('Deny').click())
  expect(reply).toHaveBeenCalledExactlyOnceWith({ permissionId: 'mcp-permission', requestId: 'request', decision: 'deny' })
})
