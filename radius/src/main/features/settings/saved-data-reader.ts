import { BrowserWindow, session } from 'electron'
import type { SavedDataKind, SavedDataItem } from './saved-data-settings'

/** Only projected metadata crosses this bridge. Password values and complete
 * payment numbers never enter a Settings snapshot or its action payloads. */
export const SAVED_DATA_METADATA_SCRIPT = String.raw`async function (kind) {
  if (kind === 'passwords') {
    const api = globalThis.chrome?.passwordsPrivate;
    if (!api) throw new Error('Password service unavailable');
    const entries = await api.getSavedPasswordList();
    return entries.map(entry => ({id:String(entry.id),kind:'password',
      title:entry.urls?.shown || entry.affiliatedDomains?.[0]?.name || 'Saved login',
      subtitle:String(entry.username || '')}));
  }
  const api = globalThis.chrome?.autofillPrivate;
  if (!api) throw new Error('Autofill service unavailable');
  const [cards,addresses] = await Promise.all([api.getCreditCardList(),api.getAddressList()]);
  return [
    ...cards.map(card => ({id:String(card.guid),kind:'card',
      title:String(card.nickname || card.network || card.metadata?.summaryLabel || 'Payment card'),
      subtitle:[String(card.cardNumber || '').replace(/\D/g,'').slice(-4),
        card.expirationMonth && card.expirationYear ? card.expirationMonth+'/'+card.expirationYear : ''].filter(Boolean).join(' · ')})),
    ...addresses.map(address => ({id:String(address.guid),kind:'address',
      title:String(address.metadata?.summaryLabel || address.fields?.find(f=>f.type==='NAME_FULL')?.value || 'Address'),
      subtitle:String(address.metadata?.summarySublabel || address.fields?.find(f=>f.type==='ADDRESS_HOME_CITY')?.value || '')}))
  ];
}`

export async function readSavedDataMetadata(partition: string, kind: SavedDataKind, signal?: AbortSignal): Promise<Omit<SavedDataItem, 'profileId' | 'profileName'>[]> {
  signal?.throwIfAborted()
  const source = session.fromPartition(partition)
  if (!source.isChromeWebUIEnabled()) throw new Error('Native Settings is unavailable')
  const url = kind === 'passwords' ? 'chrome://password-manager/passwords' : 'chrome://settings/addresses'
  const window = new BrowserWindow({ show: false, webPreferences: { session: source, nodeIntegration: false, contextIsolation: true, sandbox: true } })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, next) => { if (next !== url) event.preventDefault() })
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: (() => void) | undefined
  try {
    return await Promise.race([
      (async () => {
        await window.loadURL(url)
        if (window.webContents.getURL() !== url) throw new Error('Unexpected manager page')
        return await window.webContents.executeJavaScript(`(${SAVED_DATA_METADATA_SCRIPT})(${JSON.stringify(kind)})`)
      })(),
      new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('Saved data did not load')), 15_000) }),
      new Promise<never>((_resolve, reject) => {
        abort = () => reject(new Error('Saved data request cancelled'))
        signal?.addEventListener('abort', abort, { once: true })
        if (signal?.aborted) abort()
      }),
    ])
  } finally {
    clearTimeout(timer)
    if (abort) signal?.removeEventListener('abort', abort)
    if (!window.isDestroyed()) window.destroy()
  }
}

