export interface InternalPageStateStore<TDocument> {
  load(documentKey: string | null | undefined): TDocument | null
  save(documentKey: string, document: TDocument): boolean
  update(documentKey: string, updater: (current: TDocument) => TDocument): TDocument | null
  storageKey(documentKey: string): string
}

export interface InternalPageStateStoreOptions<TDocument> {
  namespace: string
  normalize: (documentKey: string, value: unknown) => TDocument
  storage?: Storage
}

function canUseStorage(storage: Storage | null): storage is Storage {
  return storage !== null && typeof storage.getItem === 'function' && typeof storage.setItem === 'function'
}

function browserStorage(): Storage | null {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'
    ? window.localStorage
    : null
}

export function createInternalPageStateStore<TDocument>({
  namespace,
  normalize,
  storage,
}: InternalPageStateStoreOptions<TDocument>): InternalPageStateStore<TDocument> {
  const storageKey = (documentKey: string): string =>
    `${namespace}:${encodeURIComponent(documentKey)}`

  const load = (documentKey: string | null | undefined): TDocument | null => {
    const normalizedDocumentKey = documentKey?.trim()
    const currentStorage = storage ?? browserStorage()
    if (!normalizedDocumentKey || !canUseStorage(currentStorage)) return null

    try {
      const raw = currentStorage.getItem(storageKey(normalizedDocumentKey))
      return normalize(normalizedDocumentKey, raw ? JSON.parse(raw) : null)
    } catch {
      return normalize(normalizedDocumentKey, null)
    }
  }

  const save = (documentKey: string, document: TDocument): boolean => {
    const normalizedDocumentKey = documentKey.trim()
    const currentStorage = storage ?? browserStorage()
    if (!normalizedDocumentKey || !canUseStorage(currentStorage)) return false

    try {
      currentStorage.setItem(storageKey(normalizedDocumentKey), JSON.stringify(document))
      return true
    } catch {
      return false
    }
  }

  return {
    load,
    save,
    update(documentKey, updater) {
      const normalizedDocumentKey = documentKey.trim()
      const currentStorage = storage ?? browserStorage()
      if (!normalizedDocumentKey || !canUseStorage(currentStorage)) return null
      const current = load(normalizedDocumentKey) ?? normalize(normalizedDocumentKey, null)
      const next = updater(current)
      return save(normalizedDocumentKey, next) ? next : null
    },
    storageKey,
  }
}
