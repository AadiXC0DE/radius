import { BrowserWindow, ipcMain, type WebContents } from 'electron'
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
  TERMINAL_OUTPUT_PAUSED_CHANNEL,
  TERMINAL_RUN_PROJECT_SCRIPT_CHANNEL,
  TERMINAL_START_CHANNEL,
  TERMINAL_STOP_CHANNEL,
  TERMINAL_STOP_SESSION_CHANNEL,
  TERMINAL_WRITE_CHANNEL,
  type BrowserShellTerminalEventSubscriptionRequest,
  type BrowserShellTerminalActionResponse,
  type BrowserShellTerminalListRequest,
  type BrowserShellTerminalResizeRequest,
  type BrowserShellTerminalOutputPausedRequest,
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
  const ownersBySender = new Map<number, Map<string, string>>()
  const ownerFor = (sender: WebContents, ownerId: string | undefined): string | undefined => {
    if (ownerId === undefined) return undefined
    if (typeof ownerId !== 'string' || ownerId.length === 0 || ownerId.length > 200) throw new Error('Invalid terminal owner')
    return `${sender.id}:${ownerId}`
  }
  const rememberOwner = (sender: WebContents, ownerId: string | undefined, terminalId: string) => {
    if (!ownerId) return
    let owned = ownersBySender.get(sender.id)
    if (!owned) {
      owned = new Map()
      ownersBySender.set(sender.id, owned)
      sender.once('destroyed', () => {
        for (const [owner, id] of ownersBySender.get(sender.id) ?? []) browserShellTerminalService.stop(id, owner)
        ownersBySender.delete(sender.id)
      })
    }
    owned.set(ownerId, terminalId)
  }
  ipcMain.handle(TERMINAL_OUTPUT_PAUSED_CHANNEL, (event,request:BrowserShellTerminalOutputPausedRequest) =>
    browserShellTerminalService.setOutputPaused({...request,ownerId:ownerFor(event.sender,request.ownerId) ?? ''}))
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
      const ownerId = ownerFor(event.sender, request.ownerId)
      const result = browserShellTerminalService.start({ ...request, ownerId, environment })
      if (result.success) rememberOwner(event.sender, ownerId, result.snapshot.id)
      return result
    },
  )
  ipcMain.handle(
    TERMINAL_WRITE_CHANNEL,
    (event, request: BrowserShellTerminalWriteRequest): BrowserShellTerminalActionResponse =>
      browserShellTerminalService.write({ ...request, ownerId: ownerFor(event.sender, request.ownerId) }),
  )
  ipcMain.handle(
    TERMINAL_RESIZE_CHANNEL,
    (event, request: BrowserShellTerminalResizeRequest): BrowserShellTerminalActionResponse =>
      browserShellTerminalService.resize({ ...request, ownerId: ownerFor(event.sender, request.ownerId) }),
  )
  ipcMain.handle(
    TERMINAL_RUN_PROJECT_SCRIPT_CHANNEL,
    (_event, request: BrowserShellTerminalRunProjectScriptRequest): BrowserShellTerminalActionResponse =>
      browserShellTerminalService.runProjectScript(request),
  )
  ipcMain.handle(
    TERMINAL_STOP_CHANNEL,
    (event, request: BrowserShellTerminalStopRequest): BrowserShellTerminalActionResponse => {
      const ownerId = ownerFor(event.sender, request.ownerId)
      if (ownerId) ownersBySender.get(event.sender.id)?.delete(ownerId)
      return browserShellTerminalService.stop(request.terminalId, ownerId)
    },
  )
  ipcMain.handle(
    TERMINAL_STOP_SESSION_CHANNEL,
    (event, request: BrowserShellTerminalStopSessionRequest): BrowserShellTerminalActionResponse => {
      const ownerId = ownerFor(event.sender, request.ownerId)
      if (ownerId) ownersBySender.get(event.sender.id)?.delete(ownerId)
      return browserShellTerminalService.stopSession({ ...request, ownerId })
    },
  )
  ipcMain.handle(
    TERMINAL_LIST_CHANNEL,
    (_event, request?: BrowserShellTerminalListRequest): BrowserShellTerminalSnapshot[] =>
      browserShellTerminalService.list(request),
  )
}
