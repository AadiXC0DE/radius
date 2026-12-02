import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import type { AgentHarnessExtensionModule } from '@main/lib/agent-runtime/extensions/plugin-types.ts'
import { geminiSettingsPath } from '@main/lib/gemini-cli/runtime.ts'

export const geminiCliAgentHarnessExtensionModule: AgentHarnessExtensionModule = {
  activate(host, manifest) {
    host.requireCapability('chat.turn.start')
    host.requireCapability('chat.turn.abort')
    host.requireCapability('permissions.radius-ui')
    host.requireCapability('browser.dynamic-tools')
    const catalog = manifest.runtimeCatalog
    if (!catalog) throw new Error('Gemini CLI manifest is missing its runtime catalog.')
    return {
      id: manifest.id,
      provider: manifest.runtime.provider,
      rawAdapter: manifest.runtime.rawAdapter,
      metadata: { label: manifest.runtime.label, harness: manifest.runtime.harness },
      models: { list: () => catalog },
      settings: {
        execute({ actionId }) {
          if (actionId !== 'gemini.openSettings') throw new Error('Unknown Gemini CLI settings action.')
          const path = geminiSettingsPath()
          mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
          try {
            writeFileSync(path, '{}\n', { flag: 'wx', mode: 0o600 })
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
          }
          return { openFilePath: path }
        },
      },
      permissions: {
        async respond(input) {
          const { replyToGeminiPermission } = await import('@main/lib/gemini-cli/runner.ts')
          return replyToGeminiPermission(input)
        },
      },
      turn: {
        async start(input) {
          const { runGeminiTurn } = await import('@main/lib/gemini-cli/runner.ts')
          await runGeminiTurn(input)
        },
        async abort({ requestId }) {
          const { abortGeminiTurn } = await import('@main/lib/gemini-cli/runner.ts')
          abortGeminiTurn(requestId)
        },
      },
    }
  },
}
