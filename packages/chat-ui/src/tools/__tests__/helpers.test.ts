import { describe, expect, it } from 'vitest'

import {
  extractWrappedMcpToolInfo,
  findMatchingPendingMcpToolCall,
} from '../helpers'

describe('MCP tool helpers', () => {
  it('extracts CodexMcpTool server and tool names from wrapped args', () => {
    expect(extractWrappedMcpToolInfo('CodexMcpTool', {
      args: { server: 'github', name: 'list_issues', owner: 'inspector' },
    })).toEqual({
      serverId: 'github',
      mcpToolName: 'list_issues',
    })
  })

  it('matches pending MCP calls for Codex wrapper payloads by run', () => {
    const pending = {
      callId: 'pending-1',
      runId: 'run-1',
      serverId: 'github',
      serverName: 'github',
      toolName: 'list_issues',
      args: { owner: 'inspector' },
      requestedAtMs: 1,
    }

    expect(findMatchingPendingMcpToolCall([
      pending,
    ], 'CodexMcpTool', {
      args: { server: 'github', name: 'list_issues', owner: 'inspector' },
    }, 'run-1')).toBe(pending)

    expect(findMatchingPendingMcpToolCall([
      pending,
    ], 'CodexMcpTool', {
      args: { server: 'github', name: 'list_issues', owner: 'inspector' },
    }, 'other-run')).toBeUndefined()
  })
})
