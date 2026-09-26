import { electronClipboard, type ClipboardCompatEntry, type ClipboardCompatItem } from '@main/lib/electron-clipboard'

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

async function writeBrowserRunClipboardItems(items: unknown): Promise<{ itemCount: number; entryCount: number }> {
  const list = Array.isArray(items) ? items : []
  let entryCount = 0
  const normalizedItems: ClipboardCompatItem[] = []

  for (const item of list) {
    const entries = isRecord(item) && Array.isArray(item.entries) ? item.entries : []
    const normalizedEntries: ClipboardCompatEntry[] = []
    for (const entry of entries) {
      if (!isRecord(entry)) continue
      entryCount += 1
      const mimeType = String(entry.mimeType ?? entry.mime_type ?? '')
      if (mimeType === 'text/plain' || mimeType === 'text/html' || mimeType === 'text/rtf' || mimeType === 'application/rtf') {
        normalizedEntries.push({ mimeType, text: String(entry.text ?? '') })
      } else if (mimeType === 'image/png' && typeof entry.base64 === 'string') {
        normalizedEntries.push({ mimeType, base64: entry.base64 })
      } else {
        throw new Error(`tab.clipboard.write does not support MIME type ${mimeType}.`)
      }
    }
    normalizedItems.push({ entries: normalizedEntries })
  }

  await electronClipboard.write(normalizedItems)
  return { itemCount: list.length, entryCount }
}

export function createBrowserRunClipboardFacade(): Record<string, unknown> {
  return {
    readText: () => electronClipboard.readText(),
    writeText: async (text: string) => {
      await electronClipboard.writeText(text)
      return { ok: true, charCount: text.length }
    },
    read: async () => {
      const items = await electronClipboard.read()
      const entries = items.flatMap((item) => item.entries)
      const findText = (mimeType: string) => entries.find((entry) => entry.mimeType === mimeType)?.text ?? ''
      return {
        text: findText('text/plain'),
        html: findText('text/html'),
        rtf: findText('text/rtf'),
        hasImage: entries.some((entry) => entry.mimeType === 'image/png' && Boolean(entry.base64)),
      }
    },
    write: async (items: unknown) => ({
      ok: true,
      ...(await writeBrowserRunClipboardItems(items)),
    }),
  }
}
