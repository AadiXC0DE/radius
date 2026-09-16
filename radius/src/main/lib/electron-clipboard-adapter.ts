export type ClipboardCompatEntry = {
  mimeType: string
  text?: string
  base64?: string
}

export type ClipboardCompatItem = {
  entries: ClipboardCompatEntry[]
  presentationStyle?: 'unspecified' | 'inline' | 'attachment'
}

type NativeImageLike = {
  isEmpty(): boolean
  toPNG(): Buffer
}

type ClipboardItemLike = {
  readonly types: readonly string[]
  getType(type: string): Promise<Blob | unknown>
}

type ClipboardItemConstructor = new (
  items: Record<string, string | Blob>,
) => ClipboardItemLike

type LegacyClipboardData = {
  text?: string
  html?: string
  rtf?: string
  image?: NativeImageLike
}

export type ElectronClipboardRuntime = {
  clipboard: {
    readText(): string | Promise<string>
    writeText(text: string): void | Promise<void>
    read(...args: unknown[]): unknown
    write(data: LegacyClipboardData | ClipboardItemLike[]): void | Promise<void>
    readHTML?(): string
    readRTF?(): string
    readImage?(): NativeImageLike
  }
  ClipboardItem?: ClipboardItemConstructor
  createNativeImageFromBuffer(buffer: Buffer): NativeImageLike
}

export type ElectronClipboardAdapter = {
  readText(): Promise<string>
  writeText(text: string): Promise<void>
  read(): Promise<ClipboardCompatItem[]>
  write(items: ClipboardCompatItem[]): Promise<void>
}

function normalizeWritableMimeType(mimeType: string): string {
  return mimeType === 'application/rtf' ? 'text/rtf' : mimeType
}

function assertSupportedMimeType(mimeType: string): void {
  if (
    mimeType !== 'text/plain' &&
    mimeType !== 'text/html' &&
    mimeType !== 'text/rtf' &&
    mimeType !== 'application/rtf' &&
    mimeType !== 'image/png'
  ) {
    throw new Error(`Clipboard adapter does not support MIME type ${mimeType}.`)
  }
}

async function blobForType(item: ClipboardItemLike, mimeType: string): Promise<Blob> {
  const payload = await item.getType(mimeType)
  if (!(payload instanceof Blob)) {
    throw new TypeError(`Clipboard payload for ${mimeType} is not a Blob.`)
  }
  return payload
}

export function createElectronClipboardAdapter(runtime: ElectronClipboardRuntime): ElectronClipboardAdapter {
  const ClipboardItem = runtime.ClipboardItem
  const modernClipboard = typeof ClipboardItem === 'function'

  return {
    async readText(): Promise<string> {
      return await runtime.clipboard.readText()
    },

    async writeText(text: string): Promise<void> {
      await runtime.clipboard.writeText(text)
    },

    async read(): Promise<ClipboardCompatItem[]> {
      if (!modernClipboard) {
        const entries: ClipboardCompatEntry[] = []
        const text = await runtime.clipboard.readText()
        const html = runtime.clipboard.readHTML?.() ?? ''
        const rtf = runtime.clipboard.readRTF?.() ?? ''
        const image = runtime.clipboard.readImage?.()
        if (text) entries.push({ mimeType: 'text/plain', text })
        if (html) entries.push({ mimeType: 'text/html', text: html })
        if (rtf) entries.push({ mimeType: 'text/rtf', text: rtf })
        if (image && !image.isEmpty()) {
          entries.push({ mimeType: 'image/png', base64: image.toPNG().toString('base64') })
        }
        return entries.length > 0 ? [{ presentationStyle: 'unspecified', entries }] : []
      }

      const nativeItems = await (runtime.clipboard.read() as Promise<ClipboardItemLike[]>)
      const items: ClipboardCompatItem[] = []
      for (const item of nativeItems) {
        const entries: ClipboardCompatEntry[] = []
        for (const mimeType of item.types) {
          if (mimeType === 'text/plain' || mimeType === 'text/html' || mimeType === 'text/rtf') {
            entries.push({ mimeType, text: await (await blobForType(item, mimeType)).text() })
          } else if (mimeType === 'image/png') {
            const blob = await blobForType(item, mimeType)
            entries.push({ mimeType, base64: Buffer.from(await blob.arrayBuffer()).toString('base64') })
          }
        }
        if (entries.length > 0) items.push({ presentationStyle: 'unspecified', entries })
      }
      return items
    },

    async write(items: ClipboardCompatItem[]): Promise<void> {
      if (items.length === 0) throw new Error('Clipboard adapter expects at least one item.')

      if (modernClipboard) {
        const nativeItems = items.map((item) => {
          const payloads: Record<string, string | Blob> = {}
          for (const entry of item.entries) {
            assertSupportedMimeType(entry.mimeType)
            const mimeType = normalizeWritableMimeType(entry.mimeType)
            if (mimeType === 'image/png') {
              if (!entry.base64) throw new Error('Clipboard image/png entry expects base64 data.')
              payloads[mimeType] = new Blob([Buffer.from(entry.base64, 'base64')], { type: mimeType })
            } else {
              payloads[mimeType] = entry.text ?? ''
            }
          }
          return new ClipboardItem(payloads)
        })
        await runtime.clipboard.write(nativeItems)
        return
      }

      const data: LegacyClipboardData = {}
      for (const item of items) {
        for (const entry of item.entries) {
          assertSupportedMimeType(entry.mimeType)
          switch (normalizeWritableMimeType(entry.mimeType)) {
            case 'text/plain':
              data.text = entry.text ?? ''
              break
            case 'text/html':
              data.html = entry.text ?? ''
              break
            case 'text/rtf':
              data.rtf = entry.text ?? ''
              break
            case 'image/png':
              if (!entry.base64) throw new Error('Clipboard image/png entry expects base64 data.')
              data.image = runtime.createNativeImageFromBuffer(Buffer.from(entry.base64, 'base64'))
              break
          }
        }
      }
      await runtime.clipboard.write(data)
    },
  }
}
