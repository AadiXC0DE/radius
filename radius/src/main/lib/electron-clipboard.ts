import * as electron from 'electron'

import {
  createElectronClipboardAdapter,
  type ElectronClipboardRuntime,
} from './electron-clipboard-adapter.ts'

type ElectronWithClipboardItem = typeof electron & {
  ClipboardItem?: ElectronClipboardRuntime['ClipboardItem']
}

const electronWithClipboardItem = electron as ElectronWithClipboardItem

export const electronClipboard = createElectronClipboardAdapter({
  clipboard: electron.clipboard as ElectronClipboardRuntime['clipboard'],
  ClipboardItem: electronWithClipboardItem.ClipboardItem,
  createNativeImageFromBuffer: (buffer) => electron.nativeImage.createFromBuffer(buffer),
})

export type {
  ClipboardCompatEntry,
  ClipboardCompatItem,
} from './electron-clipboard-adapter.ts'
