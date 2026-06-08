import { ipcMain } from 'electron'
import { randomUUID } from 'node:crypto'

import {
  CHAT_TITLE_GENERATE_CHANNEL,
  type GenerateChatTitleRequest,
  type GenerateChatTitleResponse,
} from '@shared/chat/title-contracts'
import { generatePiChatTitle } from '@main/lib/pi/pi-runner'

function cleanTitle(raw: string, maxLength: number): string | null {
  const title = raw
    .trim()
    .replace(/^["'`]+|["'`.]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!title) return null
  return title.length > maxLength ? title.slice(0, maxLength).trim() : title
}

async function generateChatTitle(request: GenerateChatTitleRequest): Promise<GenerateChatTitleResponse> {
  const userMessage = request.userMessage.trim()
  if (!userMessage) return { title: null, error: 'Missing user message' }

  const context = request.context
  if (!context) return { title: null, error: 'Missing chat context' }

  const truncatedMessage = userMessage.length > 500 ? `${userMessage.slice(0, 500)}...` : userMessage
  const requestId = `pi-title-${randomUUID()}`
  try {
    const rawTitle = await generatePiChatTitle({
      requestId,
      conversationId: context.identity.conversationId,
      cwd: context.identity.projectPath?.trim() || context.identity.cwdPath?.trim() || process.cwd(),
      context,
      userMessage: truncatedMessage,
    })
    const title = rawTitle ? cleanTitle(rawTitle, request.maxLength ?? 50) : null
    return { title }
  } catch (error) {
    return { title: null, error: error instanceof Error ? error.message : String(error) }
  }
}

export function registerChatTitleHandlers(): void {
  ipcMain.handle(CHAT_TITLE_GENERATE_CHANNEL, (_event, request: GenerateChatTitleRequest) => {
    return generateChatTitle(request)
  })
}
