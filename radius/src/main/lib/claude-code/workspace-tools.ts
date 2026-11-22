import { z } from 'zod'
import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk'

import type { RemoteHost } from '@main/lib/remote-macs/host.ts'
import {
  LOCAL_MACHINE_NAME,
  SWITCH_WORKSPACE_MACHINE_DESCRIPTION,
  SWITCH_WORKSPACE_PATH_DESCRIPTION,
  SWITCH_WORKSPACE_TOOL,
  switchWorkspaceDescription,
} from '@main/lib/remote-macs/workspace-tool.ts'
import type { MoveDestination, SessionLocation } from './remote-sessions.ts'

/** MCP server name; the tool is exposed as `mcp__radius_workspace__switch_workspace`. */
export const CLAUDE_CODE_WORKSPACE_MCP_SERVER = 'radius_workspace'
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
  requestMove: (to: MoveDestination | null, localPath: string | null) => Promise<{ ok: boolean; message: string }>
}): Promise<McpSdkServerConfigWithInstance> {
  const { createSdkMcpServer, tool } = await import('@anthropic-ai/claude-agent-sdk')
  return createSdkMcpServer({
    name: CLAUDE_CODE_WORKSPACE_MCP_SERVER,
    tools: [
      tool(
        CLAUDE_CODE_SWITCH_WORKSPACE_TOOL,
        switchWorkspaceDescription(args.hosts, args.current),
        {
          machine: z.string().describe(SWITCH_WORKSPACE_MACHINE_DESCRIPTION),
          path: z.string().optional().describe(SWITCH_WORKSPACE_PATH_DESCRIPTION),
        },
        async (input) => {
          const machine = input.machine.trim()
          const folder = input.path?.trim() ?? ''
          const result = machine === LOCAL_MACHINE_NAME
            ? await args.requestMove(null, folder || null)
            : await args.requestMove({ host: machine, cwd: folder || null }, null)
          return { isError: !result.ok, content: [{ type: 'text' as const, text: result.message }] }
        },
      ),
    ],
  })
}
