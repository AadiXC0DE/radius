import { z } from 'zod'
import type { McpSdkServerConfigWithInstance, SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk'

import type { RemoteHost } from '@main/lib/remote-macs/host.ts'
import {
  CLAUDE_CODE_WORKSPACE_MCP_SERVER,
  LOCAL_MACHINE_NAME,
  SWITCH_WORKSPACE_MACHINE_DESCRIPTION,
  SWITCH_WORKSPACE_TOOL,
  switchWorkspaceDescription,
  switchWorkspacePathDescription,
} from '@main/lib/remote-macs/workspace-tool.ts'
import type { MoveDestination, SessionLocation } from './remote-sessions.ts'

export { CLAUDE_CODE_WORKSPACE_MCP_SERVER }
export const CLAUDE_CODE_SWITCH_WORKSPACE_TOOL = SWITCH_WORKSPACE_TOOL
export { LOCAL_MACHINE_NAME, switchWorkspaceDescription }

/**
 * The in-process tool that lets the model move its own session. `requestMove`
 * validates the destination and schedules the move for the end of the turn;
 * its string is what the model reads back.
 */
export async function createClaudeCodeWorkspaceMcpServer(args: {
  hosts: readonly RemoteHost[]
  current: SessionLocation | null
  cloudMacsEnabled?: boolean
  requestMove: (to: MoveDestination | null, localPath: string | null) => Promise<{ ok: boolean; message: string }>
}): Promise<McpSdkServerConfigWithInstance> {
  const { createSdkMcpServer } = await import('@anthropic-ai/claude-agent-sdk')
  // Built as a plain definition (like dynamic-tools.ts) rather than with the
  // SDK's generic tool(): the SDK types its shape against its own zod copy.
  const handler = async (input: Record<string, unknown>) => {
    const machine = typeof input.machine === 'string' ? input.machine.trim() : ''
    const folder = typeof input.path === 'string' ? input.path.trim() : ''
    const result = machine === LOCAL_MACHINE_NAME
      ? await args.requestMove(null, folder || null)
      : await args.requestMove({ host: machine, cwd: folder || null }, null)
    return { isError: !result.ok, content: [{ type: 'text' as const, text: result.message }] }
  }
  const switchWorkspace: SdkMcpToolDefinition = {
    name: CLAUDE_CODE_SWITCH_WORKSPACE_TOOL,
    description: switchWorkspaceDescription(args.hosts, args.current, {
      cloudMacsEnabled: args.cloudMacsEnabled,
      localPathSupported: true,
    }),
    inputSchema: {
      machine: z.string().describe(SWITCH_WORKSPACE_MACHINE_DESCRIPTION),
      path: z.string().optional().describe(switchWorkspacePathDescription(true)),
    },
    handler: handler as SdkMcpToolDefinition['handler'],
    // The same as the server's `alwaysLoad` below, on the tool itself.
    _meta: { 'anthropic/alwaysLoad': true },
  }
  return createSdkMcpServer({
    name: CLAUDE_CODE_WORKSPACE_MCP_SERVER,
    // Never behind tool search: a deferred tool shows the model its name only,
    // and the description (which Macs there are, when to move) is the point.
    // On 2026-11-25 two "open a worktree on my Mac mini / Studio" chats had it
    // as one bare name among ~300 deferred ones and fell back to raw ssh.
    alwaysLoad: true,
    tools: [switchWorkspace],
  })
}
