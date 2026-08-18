import { clipboard, nativeImage } from 'electron'

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function writeBrowserRunClipboardItems(items: unknown): { itemCount: number; entryCount: number } {
  const list = Array.isArray(items) ? items : []
  const data: Parameters<typeof clipboard.write>[0] = {}
  let entryCount = 0

  for (const item of list) {
    const entries = isRecord(item) && Array.isArray(item.entries) ? item.entries : []
    for (const entry of entries) {
      if (!isRecord(entry)) continue
      entryCount += 1
      const mimeType = String(entry.mimeType ?? entry.mime_type ?? '')
      if (mimeType === 'text/plain') data.text = String(entry.text ?? '')
      else if (mimeType === 'text/html') data.html = String(entry.text ?? '')
      else if (mimeType === 'text/rtf' || mimeType === 'application/rtf') data.rtf = String(entry.text ?? '')
      else if (mimeType === 'image/png' && typeof entry.base64 === 'string') {
        data.image = nativeImage.createFromBuffer(Buffer.from(entry.base64, 'base64'))
      } else {
        throw new Error(`tab.clipboard.write does not support MIME type ${mimeType}.`)
      }
    }
  }

  clipboard.write(data)
  return { itemCount: list.length, entryCount }
}

export function createBrowserRunClipboardFacade(): Record<string, unknown> {
  return {
    readText: () => clipboard.readText(),
    writeText: (text: string) => {
      clipboard.writeText(text)
      return { ok: true, charCount: text.length }
    },
    read: () => ({
      text: clipboard.readText(),
      html: clipboard.readHTML(),
      rtf: clipboard.readRTF(),
      hasImage: !clipboard.readImage().isEmpty(),
    }),
    write: (items: unknown) => ({
      ok: true,
      ...writeBrowserRunClipboardItems(items),
    }),
  }
}
