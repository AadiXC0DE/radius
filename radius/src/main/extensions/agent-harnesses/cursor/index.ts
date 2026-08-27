import type {
  AgentHarnessExtensionModule,
  AgentHarnessHostApi,
  AgentHarnessManifest,
} from '@main/lib/agent-runtime/extensions/plugin-types.ts'
import type {
  RuntimeAgentSettingsController,
  RuntimeAgentPlanResponseInput,
  RuntimeAgentPlanResponseResult,
  RuntimeAgentTurnStartInput,
  RuntimeAgentTurnSteerInput,
  RuntimeManagedAgentExtension,
} from '@main/lib/agent-runtime/extensions/types.ts'
import { debugHarnessRuntime } from '@main/lib/agent-runtime/harness-debug-log.ts'
import { createCursorAgentModelCatalog } from '@shared/cursor/cursor-agent-model-catalog'
import type { AgentHarnessRuntimeProviderModelCatalog } from '@shared/agent-runtime/harness-model-catalog'
import type { CursorApiKeyResolution, CursorUserConfigStatus } from '../../../lib/cursor/user-config.ts'

export interface CursorRuntimeExtensionDependencies {
  startTurn(input: RuntimeAgentTurnStartInput): Promise<void>
  abortTurn(requestId: string): Promise<void> | void
  steerTurn(input: RuntimeAgentTurnSteerInput): Promise<void> | void
  getAuthStatus(secretValues?: Record<string, string>): Promise<CursorUserConfigStatus>
  saveApiKey(apiKey: string): Promise<void>
  clearApiKey(): Promise<void>
  resolveApiKey(secretValues?: Record<string, string>): Promise<CursorApiKeyResolution | null>
  fetchModelCatalog(apiKey: string): Promise<AgentHarnessRuntimeProviderModelCatalog>
}

function respondToCursorPlan(input: RuntimeAgentPlanResponseInput): RuntimeAgentPlanResponseResult {
  if (input.actionId === 'dismiss') {
    return { ok: true, resolution: 'dismissed', continuation: { kind: 'none' } }
  }
  if (input.actionId === 'revise') {
    const guidance = input.guidance?.trim()
    if (!guidance) throw new Error('Plan revision requires guidance.')
    const editedPlan = input.editedMarkdown?.trim()
    return {
      ok: true,
      resolution: 'revision-requested',
      continuation: {
        kind: 'next-turn',
        chatMode: 'plan',
        message: editedPlan
          ? `Revise this edited plan using the feedback below.\n\nEdited plan:\n\n${editedPlan}\n\nFeedback:\n\n${guidance}`
          : `Revise the plan using this feedback:\n\n${guidance}`,
      },
    }
  }
  if (input.actionId !== 'implement') throw new Error(`Unsupported Cursor plan action: ${input.actionId}`)
  const editedPlan = input.editedMarkdown?.trim()
  return {
    ok: true,
    resolution: 'accepted',
    continuation: {
      kind: 'next-turn',
      chatMode: 'agent',
      message: editedPlan
        ? `Implement this approved plan:\n\n${editedPlan}`
        : 'Implement the approved plan.',
    },
  }
}

const defaultDependencies: CursorRuntimeExtensionDependencies = {
  startTurn: async (input) => {
    const { runCursorAgentChat } = await import('../../../lib/cursor/cursor-agent-runner.ts')
    await runCursorAgentChat(input)
  },
  abortTurn: async (requestId) => {
    const { abortCursorAgentRun } = await import('../../../lib/cursor/cursor-agent-runner.ts')
    abortCursorAgentRun(requestId)
  },
  steerTurn: async (input) => {
    const { steerCursorAgentRun } = await import('../../../lib/cursor/cursor-agent-runner.ts')
    steerCursorAgentRun(input.requestId)
  },
  getAuthStatus: async (secretValues) => {
    const { getUserCursorConfigStatus } = await import('../../../lib/cursor/user-config.ts')
    return getUserCursorConfigStatus(secretValues)
  },
  saveApiKey: async (apiKey) => {
    const { validateUserCursorApiKey } = await import('../../../lib/cursor/user-config.ts')
    await validateUserCursorApiKey(apiKey)
  },
  clearApiKey: async () => {
    const { clearUserCursorApiKey } = await import('../../../lib/cursor/user-config.ts')
    await clearUserCursorApiKey()
  },
  resolveApiKey: async (secretValues) => {
    const { resolveCursorApiKey } = await import('../../../lib/cursor/user-config.ts')
    return resolveCursorApiKey(secretValues)
  },
  fetchModelCatalog: async (apiKey) => {
    const { fetchCursorAgentModelCatalog } = await import('../../../lib/cursor/user-config.ts')
    return fetchCursorAgentModelCatalog(apiKey)
  },
}

function defaultManifest(): AgentHarnessManifest {
  return {
    schemaVersion: 1,
    id: 'cursor',
    kind: 'agent-harness',
    version: '0.1.0',
    entry: './index.ts',
    runtime: {
      provider: 'cursor',
      rawAdapter: 'cursor',
      label: 'Cursor Agent Harness',
      harness: 'Cursor Agent SDK',
    },
  }
}

export function createCursorRuntimeExtension(
  dependencies: CursorRuntimeExtensionDependencies = defaultDependencies,
  manifest: AgentHarnessManifest = defaultManifest(),
  host?: Pick<AgentHarnessHostApi, 'requireCapability'>,
): RuntimeManagedAgentExtension {
  const settings: RuntimeAgentSettingsController = {
    status: async (input) => {
      const status = await dependencies.getAuthStatus(input?.secretValues)
      return {
        ...status,
        canClear: status.connected && (
          status.credentialSource === 'secure-store' || status.credentialSource === 'auth-file'
        ),
      }
    },
    submit: async (input) => {
      if (input.setupLaneId !== 'cursor-api-key') {
        throw new Error('Cursor only supports API key submission from the API key setup lane.')
      }
      const apiKeyValue = input.secretValues?.apiKey ?? input.values.apiKey
      if (typeof apiKeyValue !== 'string') {
        throw new Error('Cursor API key submission requires values.apiKey.')
      }
      const apiKey = apiKeyValue.trim()
      await dependencies.saveApiKey(apiKey)
      return {
        modelCatalog: await dependencies.fetchModelCatalog(apiKey),
      }
    },
    clear: async (input) => {
      if (input.setupLaneId !== 'cursor-api-key') {
        throw new Error('Cursor only supports clearing the API key setup lane.')
      }
      await dependencies.clearApiKey()
    },
  }
  return {
    id: manifest.id,
    provider: manifest.runtime.provider,
    rawAdapter: manifest.runtime.rawAdapter,
    metadata: {
      label: manifest.runtime.label,
      harness: manifest.runtime.harness,
    },
    models: {
      list: (input = {}) => createCursorAgentModelCatalog(input.preferences),
      fetch: async (input = {}) => {
        const resolved = await dependencies.resolveApiKey(input.secretValues)
        if (!resolved) {
          throw new Error('Cursor API key is not configured.')
        }
        return dependencies.fetchModelCatalog(resolved.apiKey)
      },
    },
    settings,
    auth: {
      status: async (input) => settings.status?.(input) ?? {
        connected: false,
        credentialSource: 'none',
        credentialType: 'api-key',
      },
      saveApiKey: async (input) => {
        return await settings.submit?.({
          setupLaneId: input.setupLaneId,
          values: {},
          secretValues: { apiKey: input.apiKey },
        })
      },
      clear: async (input) => {
        await settings.clear?.(input)
      },
    },
    plan: {
      respond: (input) => {
        host?.requireCapability('chat.plan.respond')
        return respondToCursorPlan(input)
      },
    },
    turn: {
      start: (input) => {
        host?.requireCapability('chat.turn.start')
        host?.requireCapability('browser.dynamic-tools')
        debugHarnessRuntime('cursor-extension:turn-start', {
          requestId: input.requestId,
          chatId: input.chatId,
          cwd: input.cwd,
          runId: input.runId ?? null,
          provider: input.request.context.runtime.provider,
          model: input.request.context.runtime.model,
          chatMode: input.request.context.runtime.chatMode ?? 'agent',
        })
        return dependencies.startTurn(input)
      },
      steer: (input) => {
        host?.requireCapability('chat.turn.steer')
        debugHarnessRuntime('cursor-extension:turn-steer', {
          requestId: input.requestId,
        })
        return dependencies.steerTurn(input)
      },
      abort: (input) => {
        host?.requireCapability('chat.turn.abort')
        debugHarnessRuntime('cursor-extension:turn-abort', {
          requestId: input.requestId,
        })
        return dependencies.abortTurn(input.requestId)
      },
    },
  }
}

export const cursorRuntimeExtension = createCursorRuntimeExtension()

export const cursorAgentHarnessExtensionModule: AgentHarnessExtensionModule = {
  activate(host, manifest) {
    host.requireCapability('chat.turn.start')
    host.requireCapability('chat.turn.steer')
    host.requireCapability('chat.turn.abort')
    host.requireCapability('chat.plan.respond')
    host.requireCapability('browser.dynamic-tools')
    host.log('debug', 'Activating Cursor agent harness extension.', {
      id: manifest.id,
      provider: manifest.runtime.provider,
      version: manifest.version,
    })
    return createCursorRuntimeExtension(defaultDependencies, manifest, host)
  },
}

export const activate = cursorAgentHarnessExtensionModule.activate
