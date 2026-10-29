import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { CHAT_VISUALIZATION_LOAD, CHAT_VISUALIZATION_SAVE_STATE, CHAT_VISUALIZATION_PREPARE_FRAME, CHAT_VISUALIZATION_RELEASE_FRAME, type ChatVisualizationApi } from '@shared/chat/visualization-contracts'
import type { VisualizationStateRequest } from '@shared/chat/visualization-contracts'
import type { VisualizationIdentity } from '@inspector/chat-core/visualization'
import { ChatVisualizationStore } from './chat-visualization-store'
import type { AgentChatDatabase } from './chat-sqlite'
import { prepareVisualizationFrame, releaseVisualizationFrame, registerVisualizationProtocolForSession, guardVisualizationNavigation } from './chat-visualization-protocol'

function assertChatFrame(event: IpcMainInvokeEvent): void {
  // In particular, the opaque-origin visualization child must never call IPC.
  const owner = BrowserWindow.fromWebContents(event.sender)
  if (!owner || owner.webContents !== event.sender || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('Visualization storage is only available to the chat host.')
  }
}

export function registerChatVisualizationHandlers(db: AgentChatDatabase): void {
  const store = new ChatVisualizationStore(db)
  ipcMain.handle(CHAT_VISUALIZATION_LOAD, (event, identity: VisualizationIdentity) => {
    assertChatFrame(event)
    return store.load(identity)
  })
  ipcMain.handle(CHAT_VISUALIZATION_SAVE_STATE, (event, request: VisualizationStateRequest) => {
    assertChatFrame(event)
    store.saveState(request)
  })
  ipcMain.handle(CHAT_VISUALIZATION_PREPARE_FRAME, (event, request: Parameters<ChatVisualizationApi['prepareFrame']>[0]) => {
    assertChatFrame(event)
    store.saveState({ conversationId: request.conversationId, artifactId: request.artifactId })
    registerVisualizationProtocolForSession(event.sender.session)
    guardVisualizationNavigation(event.sender)
    return prepareVisualizationFrame(request.conversationId, request.document)
  })
  ipcMain.handle(CHAT_VISUALIZATION_RELEASE_FRAME, (event, request: Parameters<ChatVisualizationApi['releaseFrame']>[0]) => {
    assertChatFrame(event)
    releaseVisualizationFrame(request.conversationId, request.url)
  })
}
