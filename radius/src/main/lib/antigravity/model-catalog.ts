import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { once } from 'node:events'
import { Readable, Writable } from 'node:stream'
import { ClientSideConnection, PROTOCOL_VERSION, ndJsonStream, type NewSessionResponse } from '@agentclientprotocol/sdk'
import { antigravityRuntimeModelId } from '@shared/agent-runtime/antigravity-model-id.ts'
import type { AgentHarnessRuntimeProviderModelCatalog } from '@shared/agent-runtime/harness-model-catalog.ts'
import { antigravitySelectConfig, antigravitySupportsAuto } from './session-config.ts'

export type AntigravitySessionCatalog = Pick<NewSessionResponse, 'models' | 'configOptions' | 'modes'>

export function antigravityCatalogFromModels(
  catalog: AgentHarnessRuntimeProviderModelCatalog,
  session?: AntigravitySessionCatalog,
): AgentHarnessRuntimeProviderModelCatalog | undefined {
  if (!session) return undefined
  const { models: nativeModels, configOptions } = session
  const discovered: AgentHarnessRuntimeProviderModelCatalog = {
    ...catalog,
    permissions: antigravitySupportsAuto(session) ? undefined : { unsupportedModes: ['auto-approve'] },
  }
  const modelConfig = antigravitySelectConfig(configOptions, 'model')
  if (modelConfig?.options.length) {
    const levels = antigravitySelectConfig(configOptions, 'thought_level')?.options.map(option => option.value)
    const models = modelConfig.options.map(({ value, name, description }) => ({
      id: antigravityRuntimeModelId(value),
      runtimeModelId: value,
      label: name,
      ...(description ? { description } : {}),
      ...(levels?.length ? { thinking: true, supportedThinkingLevels: levels } : {}),
      providerDefault: value === modelConfig.currentValue,
    }))
    return {
      ...discovered,
      providerDefaultModel: models.find(model => model.providerDefault)?.id,
      models: [...catalog.models, ...models],
    }
  }
  if (!nativeModels?.availableModels.length) return undefined
  const models = nativeModels.availableModels.map(({ modelId, name, description }) => ({
    id: antigravityRuntimeModelId(modelId),
    runtimeModelId: modelId,
    label: name,
    ...(description ? { description } : {}),
    providerDefault: modelId === nativeModels.currentModelId,
  }))
  return {
    ...discovered,
    providerDefaultModel: models.find(model => model.providerDefault)?.id,
    models: [...catalog.models, ...models],
  }
}

export async function discoverAntigravityModels(
  catalog: AgentHarnessRuntimeProviderModelCatalog,
  cwd: string,
  spawn: (signal: AbortSignal) => Promise<ChildProcessWithoutNullStreams>,
): Promise<AgentHarnessRuntimeProviderModelCatalog> {
  const child = await spawn(AbortSignal.timeout(15_000))
  const terminated = once(child, 'close').then(() => {
    throw new Error('Antigravity exited before returning its model list.')
  })
  child.stderr.resume()

  try {
    const acp = new ClientSideConnection(() => ({
      async sessionUpdate() {},
      async requestPermission() { return { outcome: { outcome: 'cancelled' } } },
    }), ndJsonStream(
      Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
      Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
    ))
    void acp.closed.catch(() => {})
    const initialized = await Promise.race([terminated, acp.initialize({
      protocolVersion: PROTOCOL_VERSION,
      clientInfo: { name: 'radius', title: 'Radius', version: '1' },
      clientCapabilities: {},
    })])
    if (initialized.protocolVersion !== PROTOCOL_VERSION) throw new Error('Unsupported Antigravity protocol version.')
    const session = await Promise.race([terminated, acp.newSession({ cwd, mcpServers: [] })])
    const discovered = antigravityCatalogFromModels(catalog, session)
    if (!discovered) throw new Error('Antigravity did not advertise any models.')
    return discovered
  } finally {
    child.stdin.end()
    if (child.exitCode === null && child.signalCode === null) {
      const timer = setTimeout(() => child.kill('SIGKILL'), 1000).unref()
      child.once('close', () => clearTimeout(timer))
    }
  }
}
