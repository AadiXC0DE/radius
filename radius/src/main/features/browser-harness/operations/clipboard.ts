import { clipboard, nativeImage } from 'electron'

import type { RadiusAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { browserSessions } from '../session/index.ts'

import {
  parseBrowserClipboardItemsInput,
  parseBrowserTypeInput,
  type BrowserHarnessClipboardEntry,
} from './browser-harness-inputs.ts'

export async function clipboardReadText(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
): Promise<Record<string, unknown>> {
  await browserSessions.for(context).ensureActivePage(context)
  const text = clipboard.readText()
  return {
    ok: true,
    text,
    charCount: text.length,
  }
}

export async function clipboardRead(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
): Promise<Record<string, unknown>> {
  await browserSessions.for(context).ensureActivePage(context)
  const entries: BrowserHarnessClipboardEntry[] = []
  const text = clipboard.readText()
  const html = clipboard.readHTML()
  const rtf = clipboard.readRTF()
  const image = clipboard.readImage()
  if (text) entries.push({ mimeType: 'text/plain', text })
  if (html) entries.push({ mimeType: 'text/html', text: html })
  if (rtf) entries.push({ mimeType: 'text/rtf', text: rtf })
  if (!image.isEmpty()) entries.push({ mimeType: 'image/png', base64: image.toPNG().toString('base64') })
  return {
    ok: true,
    itemCount: entries.length > 0 ? 1 : 0,
    items: entries.length > 0
      ? [{ presentationStyle: 'unspecified', entries }]
      : [],
  }
}

export async function clipboardWrite(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const items = parseBrowserClipboardItemsInput(input)
  await browserSessions.for(context).ensureActivePage(context)
  const data: Parameters<typeof clipboard.write>[0] = {}
  let entryCount = 0
  for (const item of items) {
    for (const entry of item.entries) {
      entryCount += 1
      switch (entry.mimeType) {
        case 'text/plain':
          data.text = entry.text ?? ''
          break
        case 'text/html':
          data.html = entry.text ?? ''
          break
        case 'text/rtf':
        case 'application/rtf':
          data.rtf = entry.text ?? ''
          break
        case 'image/png':
          if (entry.base64) {
            data.image = nativeImage.createFromBuffer(Buffer.from(entry.base64, 'base64'))
          }
          break
        default:
          throw new Error(`browser_clipboard_write does not support MIME type ${entry.mimeType}.`)
      }
    }
  }
  clipboard.write(data)
  return {
    ok: true,
    itemCount: items.length,
    entryCount,
  }
}

export async function clipboardWriteText(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const { text } = parseBrowserTypeInput(input)
  await browserSessions.for(context).ensureActivePage(context)
  clipboard.writeText(text)
  return {
    ok: true,
    charCount: text.length,
  }
}
