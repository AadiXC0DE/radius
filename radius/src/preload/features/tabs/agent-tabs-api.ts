import { ipcRenderer, type IpcRendererEvent } from 'electron'

import {
  AGENT_TABS_COMMAND_CHANNEL,
  AGENT_TABS_USER_CONTROL_CHANNEL,
  type AgentTabUserControlRequest,
  type AgentTabUserControlResponse,
  agentTabsReplyChannel,
  type AgentTabsCommand,
  type AgentTabsResponse,
} from '@shared/tabs/agent-tabs'

export type BrowserShellAgentTabsApi = {
  control: (request: AgentTabUserControlRequest) => Promise<AgentTabUserControlResponse>
  onCommand: (
    handler: (command: AgentTabsCommand) => Promise<AgentTabsResponse> | AgentTabsResponse,
  ) => () => void
}

export const agentTabsApi: BrowserShellAgentTabsApi = {
  control: (request) => ipcRenderer.invoke(AGENT_TABS_USER_CONTROL_CHANNEL, request),
  onCommand: (handler) => {
    const listener = (_event: IpcRendererEvent, command: AgentTabsCommand) => {
      const requestId = String(command?.requestId ?? '')
      if (!requestId) return
      void Promise.resolve(handler(command))
        .catch((error): AgentTabsResponse => ({
          ok: false,
          requestId,
          error: error instanceof Error ? error.message : String(error),
        }))
        .then((response) => {
          ipcRenderer.send(agentTabsReplyChannel(requestId), response)
        })
    }
    ipcRenderer.on(AGENT_TABS_COMMAND_CHANNEL, listener)
    return () => {
      ipcRenderer.removeListener(AGENT_TABS_COMMAND_CHANNEL, listener)
    }
  },
}
