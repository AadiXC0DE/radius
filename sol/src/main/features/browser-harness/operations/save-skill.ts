import { app } from 'electron'

import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import {
  buildBrowserHarnessSkillHint,
  getBrowserHarnessWorkspaceRoot,
  saveBrowserHarnessArtifact,
  type BrowserHarnessSaveArtifactInput,
} from '../workspace/workspace.ts'

export async function saveSkill(
  context: SolAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  if (!input || typeof input !== 'object') {
    throw new Error('browser_save_skill expects an object input.')
  }
  const workspaceRoot = getBrowserHarnessWorkspaceRoot(app.getPath('userData'), context)
  const saved = await saveBrowserHarnessArtifact(
    workspaceRoot,
    input as BrowserHarnessSaveArtifactInput,
    context,
  )
  return {
    ok: true,
    ...saved,
  }
}

export async function buildPromptHint(
  context: SolAgentHostBrowserHarnessContext | undefined,
  userIntentText?: string,
): Promise<string> {
  const workspaceRoot = getBrowserHarnessWorkspaceRoot(app.getPath('userData'), context)
  return buildBrowserHarnessSkillHint(workspaceRoot, context, userIntentText)
}
