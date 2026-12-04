import type { ClientSideConnection, LoadSessionResponse, SessionConfigOption } from '@agentclientprotocol/sdk'
import { antigravityNativeModelId } from '@shared/agent-runtime/antigravity-model-id.ts'
import type { BrowserShellPermissionMode } from '@shared/chat/contracts.ts'

export function antigravitySelectConfig(config: readonly SessionConfigOption[] | null | undefined, category: string) {
  const option = config?.find(entry => entry.category === category || entry.id === category)
  if (option?.type !== 'select') return undefined
  return { ...option, options: option.options.flatMap(entry => 'value' in entry ? [entry] : entry.options) }
}

export async function applyAntigravityModel(
  acp: Pick<ClientSideConnection, 'setSessionConfigOption' | 'unstable_setSessionModel'>,
  sessionId: string,
  session: LoadSessionResponse,
  model: string | undefined,
  intelligence: string | undefined,
): Promise<LoadSessionResponse> {
  const modelId = antigravityNativeModelId(model)
  let config = session.configOptions
  const select = antigravitySelectConfig(config, 'model')
  if (modelId && select?.options.length) {
    const isFamily = select.options.some(option => option.value === modelId)
    if (!isFamily && !select.options.some(option => modelId.startsWith(`${option.value}-`))) {
      throw unavailableModel()
    }
    if (!isFamily || select.currentValue !== modelId) {
      config = (await acp.setSessionConfigOption({ sessionId, configId: select.id, value: modelId })).configOptions
    }
    // A saved variant already specifies its thinking level.
    if (!isFamily) return { ...session, configOptions: config }
  } else if (modelId && session.models?.currentModelId !== modelId) {
    // Older ACP versions only expose a flat list of native model IDs.
    if (!session.models?.availableModels.some(option => option.modelId === modelId)) {
      throw unavailableModel()
    }
    await acp.unstable_setSessionModel({ sessionId, modelId })
    return { ...session, models: { ...session.models, currentModelId: modelId } }
  }
  const thought = antigravitySelectConfig(config, 'thought_level')
  if (intelligence && thought && thought.currentValue !== intelligence
      && thought.options.some(option => option.value === intelligence)) {
    config = (await acp.setSessionConfigOption({ sessionId, configId: thought.id, value: intelligence })).configOptions
  }
  return { ...session, configOptions: config }
}

function unavailableModel(): Error {
  return new Error('This model is no longer available for this Antigravity session. Choose another model and try again.')
}

export async function applyAntigravityApprovalMode(
  acp: Pick<ClientSideConnection, 'setSessionConfigOption' | 'setSessionMode'>,
  sessionId: string,
  session: LoadSessionResponse,
  policy: BrowserShellPermissionMode | undefined,
): Promise<LoadSessionResponse> {
  const modes = session.modes
  const config = antigravitySelectConfig(session.configOptions, 'mode')
  const desired = policy === 'auto-approve' && antigravitySupportsAuto(session) ? 'auto' : 'default'
  if (config?.options.some(option => option.value === desired)) {
    if (config.currentValue === desired) return session
    const { configOptions } = await acp.setSessionConfigOption({ sessionId, configId: config.id, value: desired })
    return { ...session, configOptions, ...(modes ? { modes: { ...modes, currentModeId: desired } } : {}) }
  }
  if (!modes || modes.currentModeId === desired || !modes.availableModes.some(mode => mode.id === desired)) return session
  await acp.setSessionMode({ sessionId, modeId: desired })
  return { ...session, modes: { ...modes, currentModeId: desired } }
}

export function antigravitySupportsAuto(session: Pick<LoadSessionResponse, 'modes' | 'configOptions'>): boolean {
  const config = antigravitySelectConfig(session.configOptions, 'mode')
  return config?.options.length
    ? config.options.some(option => option.value === 'auto')
    : session.modes?.availableModes.some(mode => mode.id === 'auto') === true
}
