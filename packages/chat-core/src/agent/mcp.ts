import type { McpToolInfo, ToolMetadata } from './types'

export interface ParseMcpToolIdentityOptions {
  defaultServerId?: string
  defaultToolName?: string
  allowUnprefixedServerTool?: boolean
}

function cleanedString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function parseDelimitedMcpName(
  raw: string,
  delimiter: string,
  allowUnprefixedServerTool: boolean,
): McpToolInfo | null {
  const parts = raw.split(delimiter).filter(Boolean)
  if (parts.length >= 3 && parts[0].toLowerCase() === 'mcp') {
    return { serverId: parts[1], toolName: parts.slice(2).join('_') }
  }
  if (allowUnprefixedServerTool && parts.length >= 2 && parts[0].toLowerCase() !== 'mcp') {
    return { serverId: parts[0], toolName: parts.slice(1).join('_') }
  }
  return null
}

export function parseMcpToolIdentity(
  rawName: unknown,
  options: ParseMcpToolIdentityOptions = {},
): McpToolInfo | null {
  const raw = cleanedString(rawName)
  if (!raw) return null

  const lower = raw.toLowerCase()
  const defaultServerId = options.defaultServerId ?? 'MCP'
  const defaultToolName = options.defaultToolName ?? 'tool_call'

  if (lower === 'codexmcptool' || lower === 'callmcptool') {
    return { serverId: defaultServerId, toolName: defaultToolName }
  }
  if (lower === 'listmcpresources') {
    return { serverId: defaultServerId, toolName: 'list_resources' }
  }
  if (lower === 'readmcpresource') {
    return { serverId: defaultServerId, toolName: 'read_resource' }
  }
  if (lower === 'fetchmcpresource') {
    return { serverId: defaultServerId, toolName: 'fetch_resource' }
  }

  const allowUnprefixed = Boolean(options.allowUnprefixedServerTool)
  if (raw.includes('__')) return parseDelimitedMcpName(raw, '__', allowUnprefixed)
  if (raw.includes('::')) return parseDelimitedMcpName(raw, '::', allowUnprefixed)

  if (lower.startsWith('mcp_')) {
    const parts = raw.split('_').filter(Boolean)
    if (parts.length >= 3) {
      return { serverId: parts[1], toolName: parts.slice(2).join('_') }
    }
  }

  return null
}

export function resolveMcpToolIdentity(
  rawServer: unknown,
  rawTool: unknown,
  options: ParseMcpToolIdentityOptions = {},
): McpToolInfo {
  const defaultServerId = options.defaultServerId ?? 'MCP'
  const defaultToolName = options.defaultToolName ?? 'tool_call'
  const parsed = parseMcpToolIdentity(rawTool, options)
  if (parsed) return parsed

  return {
    serverId: cleanedString(rawServer) ?? defaultServerId,
    toolName: cleanedString(rawTool) ?? defaultToolName,
  }
}

export function buildMcpToolMetadata(
  identityOrServerId: McpToolInfo | string = 'MCP',
  toolName = 'tool_call',
): ToolMetadata {
  const identity = typeof identityOrServerId === 'string'
    ? { serverId: identityOrServerId, toolName }
    : identityOrServerId

  return {
    kind: 'unknown',
    protocol: 'mcp',
    isExploreLike: true,
    mcp: identity,
  }
}
