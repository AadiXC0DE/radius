import type { NativeSettingsChatAgentId } from '@shared/settings/contracts'

export type NativeChatAgentConnectState = 'idle' | 'running' | 'success'

const connectStateByAgent = new Map<NativeSettingsChatAgentId, NativeChatAgentConnectState>()

export function getNativeChatAgentConnectState(agent: NativeSettingsChatAgentId): NativeChatAgentConnectState {
  return connectStateByAgent.get(agent) ?? 'idle'
}

export function setNativeChatAgentConnectState(
  agent: NativeSettingsChatAgentId,
  state: NativeChatAgentConnectState
): void {
  connectStateByAgent.set(agent, state)
}
