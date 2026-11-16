import { join } from 'node:path'

/**
 * Eval harness runs give every chat its own working directory under a root the
 * harness chooses (`INSPECTOR_AGENT_HARNESS_WORKSPACE_ROOT`).
 *
 * The default (chat-cwd.ts) names the directory after the date and the chat
 * title. Harness chats all share one title and one id prefix, so concurrent
 * eval tasks on a host otherwise work in the same directory: they see each
 * other's files, and one task writing a large file disturbs the rest.
 *
 * Returns null outside harness runs or when no root is set.
 */
export function harnessWorkspaceForChat(chatId: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const root = env.INSPECTOR_AGENT_HARNESS === '1' ? (env.INSPECTOR_AGENT_HARNESS_WORKSPACE_ROOT ?? '').trim() : ''
  if (!root) return null
  // One path segment per chat; nothing in the id can leave the root.
  return join(root, chatId.replace(/[^a-zA-Z0-9_.-]+/g, '-').replace(/^\.+/, '').slice(0, 160) || 'chat')
}
