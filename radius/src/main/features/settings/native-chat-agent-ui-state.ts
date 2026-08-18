import type { NativeSettingsChatAgentId } from '@shared/settings/contracts'

export type NativeChatAgentConnectState = 'idle' | 'running' | 'success'

const connectStateByAgent = new Map<NativeSettingsChatAgentId, NativeChatAgentConnectState>()
const connectStateByHarnessSetupLane = new Map<string, NativeChatAgentConnectState>()

function harnessSetupLaneKey(harnessId: string, setupLaneId: string): string {
  return `${harnessId}\0${setupLaneId}`
}

export function getNativeChatAgentConnectState(agent: NativeSettingsChatAgentId): NativeChatAgentConnectState {
  return connectStateByAgent.get(agent) ?? 'idle'
}

export function setNativeChatAgentConnectState(
  agent: NativeSettingsChatAgentId,
  state: NativeChatAgentConnectState
): void {
  connectStateByAgent.set(agent, state)
}

export function getNativeHarnessSetupLaneConnectState(
  harnessId: string,
  setupLaneId: string,
): NativeChatAgentConnectState {
  return connectStateByHarnessSetupLane.get(harnessSetupLaneKey(harnessId, setupLaneId)) ?? 'idle'
}

export function setNativeHarnessSetupLaneConnectState(
  harnessId: string,
  setupLaneId: string,
  state: NativeChatAgentConnectState,
): void {
  connectStateByHarnessSetupLane.set(harnessSetupLaneKey(harnessId, setupLaneId), state)
}
