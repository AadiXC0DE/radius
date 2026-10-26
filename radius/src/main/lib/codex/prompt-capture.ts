// Eval-only observation of the Radius -> Codex boundary. Nothing here builds
// or modifies the request, loads a remote prompt, or calls a model.
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export interface CodexPromptCapture {
  requestId: string
  conversationId: string
  threadId: string
  sessionState: 'create' | 'resume' | 'recover'
  dynamicToolsRegistered?: boolean
  threadSettings: Record<string, unknown>
  turnSettings: Record<string, unknown>
  input: unknown[]
  dynamicTools: unknown[]
  browserSkillPath?: string
}

export async function captureCodexPrompt(
  capture: CodexPromptCapture,
  directory = process.env.INSPECTOR_AGENT_HARNESS_PROMPT_DIR,
): Promise<boolean> {
  if (!directory) return false
  try {
    // Serialize first so background I/O cannot retain mutable request objects.
    const snapshot = JSON.parse(JSON.stringify(capture))
    const browserSkill = capture.browserSkillPath
      ? await readFile(capture.browserSkillPath, 'utf8').then(text => ({ text, sha256: hash(text) })).catch(() => null)
      : null
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const path = join(directory, `${hash(capture.requestId)}.json`)
    const temporary = `${path}.tmp`
    await writeFile(temporary, JSON.stringify({ schema: 1, capturedAt: new Date().toISOString(),
      boundary: 'Radius to Codex app-server; excludes Codex-owned base prompt, native tools, workspace/memory and later tool results',
      ...snapshot, browserSkill,
      dynamicToolsRegistered: capture.dynamicToolsRegistered ?? capture.sessionState === 'create',
    }, null, 2), { mode: 0o600 })
    await rename(temporary, path)
    return true
  } catch {
    // Tracing failures must not change the agent's request or stop its turn.
    // The eval collector explicitly reports a missing capture.
    return false
  }
}

function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}
