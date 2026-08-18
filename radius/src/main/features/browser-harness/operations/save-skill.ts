import { app } from 'electron'

import type { RadiusAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import {
  buildBrowserHarnessSkillHint,
  getBrowserHarnessStorageRoots,
  saveBrowserHarnessArtifact,
  type BrowserHarnessSaveArtifactInput,
} from '../workspace/workspace.ts'

export async function saveSkill(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  if (!input || typeof input !== 'object') {
    throw new Error('browser_save_skill expects an object input.')
  }
  const roots = getBrowserHarnessStorageRoots(app.getPath('userData'), context)
  const saved = await saveBrowserHarnessArtifact(
    roots,
    input as BrowserHarnessSaveArtifactInput,
    context,
  )
  return {
    ok: true,
    ...saved,
  }
}

export async function buildPromptHint(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  userIntentText?: string,
): Promise<string> {
  const roots = getBrowserHarnessStorageRoots(app.getPath('userData'), context)
  return buildBrowserHarnessSkillHint(roots, context, userIntentText)
}
