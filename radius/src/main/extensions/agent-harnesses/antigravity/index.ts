import type { AgentHarnessExtensionModule } from '@main/lib/agent-runtime/extensions/plugin-types.ts'

export const antigravityAgentHarnessExtensionModule: AgentHarnessExtensionModule = {
  activate(host, manifest) {
    host.requireCapability('chat.turn.start')
    host.requireCapability('chat.turn.abort')
    host.requireCapability('permissions.radius-ui')
    host.requireCapability('browser.dynamic-tools')
    const catalog = manifest.runtimeCatalog
    if (!catalog) throw new Error('Antigravity manifest is missing its runtime catalog.')
    return {
      id: manifest.id,
      provider: manifest.runtime.provider,
      rawAdapter: manifest.runtime.rawAdapter,
      metadata: { label: manifest.runtime.label, harness: manifest.runtime.harness },
      models: { list: () => catalog },
      settings: {
        async status() {
          const { getAntigravityAuthStatus } = await import('@main/lib/antigravity/runtime.ts')
          return await getAntigravityAuthStatus()
        },
        async execute({ actionId, signal }) {
          if (actionId !== 'antigravity.login') throw new Error('Unknown Antigravity settings action.')
          const { runAntigravityLogin } = await import('@main/lib/antigravity/runtime.ts')
          await runAntigravityLogin(signal)
        },
      },
      permissions: {
        async respond(input) {
          const { replyToAntigravityPermission } = await import('@main/lib/antigravity/runner.ts')
          return replyToAntigravityPermission(input)
        },
      },
      turn: {
        async start(input) {
          const { runAntigravityTurn } = await import('@main/lib/antigravity/runner.ts')
          const { spawnAntigravityAcp, invalidateAntigravityAuthStatus } = await import('@main/lib/antigravity/runtime.ts')
          await runAntigravityTurn(input, { spawnAcp: spawnAntigravityAcp, onAuthRequired: invalidateAntigravityAuthStatus })
        },
        async abort({ requestId }) {
          const { abortAntigravityTurn } = await import('@main/lib/antigravity/runner.ts')
          abortAntigravityTurn(requestId)
        },
      },
    }
  },
}
