import { describe, expect, it } from 'vitest'

import {
  buildMcpToolMetadata,
  parseMcpToolIdentity,
  resolveMcpToolIdentity,
} from '../agent/mcp'

describe('MCP identity helpers', () => {
  it('parses prefixed MCP tool names', () => {
    expect(parseMcpToolIdentity('mcp__github__list_issues')).toEqual({
      serverId: 'github',
      toolName: 'list_issues',
    })
    expect(parseMcpToolIdentity('mcp::linear::create_issue')).toEqual({
      serverId: 'linear',
      toolName: 'create_issue',
    })
  })

  it('parses Radius gateway server/tool names when allowed', () => {
    expect(parseMcpToolIdentity('github__list_issues', { allowUnprefixedServerTool: true })).toEqual({
      serverId: 'github',
      toolName: 'list_issues',
    })
  })

  it('resolves Codex wrapper server and tool fields', () => {
    expect(resolveMcpToolIdentity('openaiDeveloperDocs', 'search_openai_docs')).toEqual({
      serverId: 'openaiDeveloperDocs',
      toolName: 'search_openai_docs',
    })
  })

  it('builds canonical MCP tool metadata', () => {
    expect(buildMcpToolMetadata('github', 'list_issues')).toEqual({
      kind: 'unknown',
      protocol: 'mcp',
      isExploreLike: true,
      mcp: { serverId: 'github', toolName: 'list_issues' },
    })
  })
})
