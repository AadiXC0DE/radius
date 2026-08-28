import { BrowserWindow, ipcMain } from 'electron'
import { encodeWindowId } from '@sandbox-technologies/radius-cli/protocol'
import { radiusAutomationEnvironment } from '@main/features/automation/automation-server'
import { radiusCliTerminalEnvironment } from '@main/features/cli/radius-cli-paths'

import {
  terminalDataChannel,
  terminalStateChannel,
  TERMINAL_EVENT_SUBSCRIBE_CHANNEL,
  TERMINAL_EVENT_UNSUBSCRIBE_CHANNEL,
  TERMINAL_LIST_CHANNEL,
  TERMINAL_RESIZE_CHANNEL,
  TERMINAL_RUN_PROJECT_SCRIPT_CHANNEL,
  TERMINAL_START_CHANNEL,
  TERMINAL_STOP_CHANNEL,
  TERMINAL_STOP_SESSION_CHANNEL,
  TERMINAL_WRITE_CHANNEL,
  type BrowserShellTerminalEventSubscriptionRequest,
  type BrowserShellTerminalActionResponse,
  type BrowserShellTerminalListRequest,
  type BrowserShellTerminalResizeRequest,
  type BrowserShellTerminalRunProjectScriptRequest,
  type BrowserShellTerminalSnapshot,
  type BrowserShellTerminalStartRequest,
  type BrowserShellTerminalStartResponse,
  type BrowserShellTerminalStopRequest,
  type BrowserShellTerminalStopSessionRequest,
  type BrowserShellTerminalWriteRequest,
} from '@shared/terminal/contracts'
import { browserShellTerminalService } from './terminal-service.ts'
import {
  publishTerminalDataToSubscriber,
  subscribeTerminalEvent,
  unsubscribeTerminalEvent,
} from './terminal-session.ts'

const TERMINAL_DATA_CHANNEL_PREFIX = terminalDataChannel('')
const TERMINAL_STATE_CHANNEL_PREFIX = terminalStateChannel('')

function isTerminalEventChannel(channel: string): boolean {
  return channel.startsWith('browser-shell:terminal:data:') ||
    channel.startsWith('browser-shell:terminal:state:')
}

export function registerTerminalHandlers(): void {
  ipcMain.on(
    TERMINAL_EVENT_SUBSCRIBE_CHANNEL,
    (event, request: BrowserShellTerminalEventSubscriptionRequest) => {
      if (!request?.channel || !isTerminalEventChannel(request.channel)) return
      subscribeTerminalEvent(request.channel, event.sender)

      if (request.channel.startsWith(TERMINAL_DATA_CHANNEL_PREFIX)) {
        const terminalId = request.channel.slice(TERMINAL_DATA_CHANNEL_PREFIX.length)
        const replayCursor = request.replayCursor
        if (Number.isSafeInteger(replayCursor) && replayCursor !== undefined && replayCursor >= 0) {
          publishTerminalDataToSubscriber(
            event.sender,
            terminalId,
            browserShellTerminalService.getReplayDataSince(terminalId, replayCursor),
          )
        }
        return
      }

      const terminalId = request.channel.slice(TERMINAL_STATE_CHANNEL_PREFIX.length)
      const snapshot = browserShellTerminalService.getSnapshot(terminalId)
      if (snapshot && !event.sender.isDestroyed()) event.sender.send(request.channel, snapshot)
    },
  )
  ipcMain.on(
    TERMINAL_EVENT_UNSUBSCRIBE_CHANNEL,
    (event, request: BrowserShellTerminalEventSubscriptionRequest) => {
      if (!request?.channel || !isTerminalEventChannel(request.channel)) return
      unsubscribeTerminalEvent(request.channel, event.sender)
    },
  )
  ipcMain.handle(
    TERMINAL_START_CHANNEL,
    (event, request: BrowserShellTerminalStartRequest): BrowserShellTerminalStartResponse => {
      const window = BrowserWindow.fromWebContents(event.sender)
      const context = request.automationContext ?? {}
      const environment = {
        ...radiusAutomationEnvironment({
          groupId: context.groupId,
          tabId: context.tabId,
          windowId: context.windowId ?? (window ? encodeWindowId(window.id) : undefined),
        }),
        ...radiusCliTerminalEnvironment(),
      }
      return browserShellTerminalService.start({ ...request, environment })
    },
  )
  ipcMain.handle(
    TERMINAL_WRITE_CHANNEL,
    (_event, request: BrowserShellTerminalWriteRequest): BrowserShellTerminalActionResponse =>
      browserShellTerminalService.write(request),
  )
  ipcMain.handle(
    TERMINAL_RESIZE_CHANNEL,
    (_event, request: BrowserShellTerminalResizeRequest): BrowserShellTerminalActionResponse =>
      browserShellTerminalService.resize(request),
  )
  ipcMain.handle(
    TERMINAL_RUN_PROJECT_SCRIPT_CHANNEL,
    (_event, request: BrowserShellTerminalRunProjectScriptRequest): BrowserShellTerminalActionResponse =>
      browserShellTerminalService.runProjectScript(request),
  )
  ipcMain.handle(
    TERMINAL_STOP_CHANNEL,
    (_event, request: BrowserShellTerminalStopRequest): BrowserShellTerminalActionResponse =>
      browserShellTerminalService.stop(request.terminalId),
  )
  ipcMain.handle(
    TERMINAL_STOP_SESSION_CHANNEL,
    (_event, request: BrowserShellTerminalStopSessionRequest): BrowserShellTerminalActionResponse =>
      browserShellTerminalService.stopSession(request),
  )
  ipcMain.handle(
    TERMINAL_LIST_CHANNEL,
    (_event, request?: BrowserShellTerminalListRequest): BrowserShellTerminalSnapshot[] =>
      browserShellTerminalService.list(request),
  )
}
