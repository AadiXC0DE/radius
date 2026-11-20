import { z } from 'zod'
import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk'

import type { RemoteHost } from './remote-host.ts'
import type { SessionLocation } from './remote-sessions.ts'

/** MCP server name; the tool is exposed as `mcp__radius_workspace__switch_workspace`. */
export const CLAUDE_CODE_WORKSPACE_MCP_SERVER = 'radius_workspace'
export const CLAUDE_CODE_SWITCH_WORKSPACE_TOOL = 'switch_workspace'
/** The name for the Mac Radius runs on, as the model writes it. */
export const LOCAL_MACHINE_NAME = 'local'

export function switchWorkspaceDescription(hosts: readonly RemoteHost[], current: SessionLocation | null): string {
  const names = [LOCAL_MACHINE_NAME, ...hosts.map((host) => host.name)]
  return [
    'Move this session to a folder on another of the user\'s Macs, or back to the Mac Radius runs on.',
    'After the move your file and shell tools run on that Mac, in that folder; browser tools keep using the browser on the Mac Radius runs on.',
    'Use it when the work lives on another Mac. Files are not copied between Macs: the folder must already exist there.',
    `Machines: ${names.join(', ')} ("${LOCAL_MACHINE_NAME}" is the Mac Radius runs on).`,
    `This session is now on: ${current ? current.host : LOCAL_MACHINE_NAME}.`,
    'After the tool reports that the move is scheduled, end your reply: the session restarts there with the whole conversation and continues by itself.',
  ].join(' ')
}

/**
 * The in-process tool that lets the model move its own session. `requestMove`
 * validates the destination and schedules the move for the end of the turn;
 * its string is what the model reads back.
 */
export async function createClaudeCodeWorkspaceMcpServer(args: {
  hosts: readonly RemoteHost[]
  current: SessionLocation | null
  requestMove: (to: SessionLocation | null, localPath: string | null) => Promise<{ ok: boolean; message: string }>
}): Promise<McpSdkServerConfigWithInstance> {
  const { createSdkMcpServer, tool } = await import('@anthropic-ai/claude-agent-sdk')
  return createSdkMcpServer({
    name: CLAUDE_CODE_WORKSPACE_MCP_SERVER,
    tools: [
      tool(
        CLAUDE_CODE_SWITCH_WORKSPACE_TOOL,
        switchWorkspaceDescription(args.hosts, args.current),
        {
          machine: z.string().describe(`One of the machine names, or "${LOCAL_MACHINE_NAME}".`),
          path: z.string().optional().describe(
            `Absolute path of the folder on that machine. Required for another Mac; ignored for "${LOCAL_MACHINE_NAME}", which returns to the chat's own folder.`,
          ),
        },
        async (input) => {
          const machine = input.machine.trim()
          const folder = input.path?.trim() ?? ''
          const result = machine === LOCAL_MACHINE_NAME
            ? await args.requestMove(null, folder || null)
            : folder
              ? await args.requestMove({ host: machine, cwd: folder }, null)
              : { ok: false, message: 'Give the absolute path of the folder on that machine.' }
          return { isError: !result.ok, content: [{ type: 'text' as const, text: result.message }] }
        },
      ),
    ],
  })
}
