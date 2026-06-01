import { ipcMain } from 'electron'

import {
  CHAT_TITLE_GENERATE_CHANNEL,
  type GenerateChatTitleRequest,
  type GenerateChatTitleResponse,
} from '@shared/chat/title-contracts'
import { getValidWorkOSAccessToken } from '@main/lib/auth/workos-token-storage'
import { getInstallId } from '@main/lib/install-id'

const INSPECTOR_CEREBRAS_BASE_URL = (
  process.env.INSPECTOR_CEREBRAS_BASE_URL || 'https://www.tryinspector.com/api/cerebras/v1'
).trim().replace(/\/+$/, '')

const SYSTEM_PROMPT = `You are a helpful assistant that generates short, descriptive titles for chat conversations.
Given a user's first message, generate a concise title (3-6 words) that captures the essence of what they're asking about.
The title should be descriptive but brief, suitable for a chat tab label.
Respond with ONLY the title, no quotes, no explanation, no punctuation at the end.`

function titleEndpoint(): string {
  return `${INSPECTOR_CEREBRAS_BASE_URL.replace(/\/+$/, '')}/chat/completions`
}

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

  const accessToken = await getValidWorkOSAccessToken()
  const installId = getInstallId()
  if (!accessToken && !installId) {
    return { title: null, error: 'Not authenticated' }
  }

  const truncatedMessage = userMessage.length > 500 ? `${userMessage.slice(0, 500)}...` : userMessage
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 5000)

  try {
    const response = await fetch(titleEndpoint(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken ?? `anon:${installId}`}`,
        ...(installId ? { 'X-Install-Id': installId } : {}),
      },
      body: JSON.stringify({
        model: 'llama3.1-8b',
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: truncatedMessage },
        ],
        max_tokens: 50,
        temperature: 0.3,
      }),
      signal: controller.signal,
    })

    if (!response.ok) {
      const detail = await response.text().catch(() => response.statusText)
      return { title: null, error: `API error ${response.status}: ${detail}` }
    }

    const data = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>
    }
    const content = data.choices?.[0]?.message?.content
    const title = content ? cleanTitle(content, request.maxLength ?? 50) : null
    return { title }
  } catch (error) {
    return { title: null, error: error instanceof Error ? error.message : String(error) }
  } finally {
    clearTimeout(timeoutId)
  }
}

export function registerChatTitleHandlers(): void {
  ipcMain.handle(CHAT_TITLE_GENERATE_CHANNEL, (_event, request: GenerateChatTitleRequest) => {
    return generateChatTitle(request)
  })
}
