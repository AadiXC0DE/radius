import type {
  ImportedBookmarkNode,
  CookiesSetDetails,
  ImportedHistoryEntry,
  ImportedPassword,
} from 'electron'
export type ImportCookie = CookiesSetDetails & {
  name: string
  value: string
  creationDate?: number
  lastAccessDate?: number
}
export type ImportAddressField =
  | 'NAME_FULL'
  | 'COMPANY_NAME'
  | 'ADDRESS_HOME_STREET_ADDRESS'
  | 'ADDRESS_HOME_CITY'
  | 'ADDRESS_HOME_STATE'
  | 'ADDRESS_HOME_ZIP'
  | 'ADDRESS_HOME_COUNTRY'
  | 'PHONE_HOME_WHOLE_NUMBER'
  | 'EMAIL_ADDRESS'
export type ImportAddress = {
  fields: Array<{ type: ImportAddressField; value: string }>
  languageCode?: string
}
export type ImportCard = {
  name: string
  cardNumber: string
  expirationMonth: string
  expirationYear: string
  nickname?: string
}
export type ImportBatch =
  | { kind: 'passwords'; entries: ImportedPassword[]; skipped?: number; warnings?: string[]; retryable?: boolean }
  | { kind: 'cookies'; entries: ImportCookie[] }
  | { kind: 'bookmarks'; entries: ImportedBookmarkNode[] }
  | { kind: 'history'; entries: ImportedHistoryEntry[] }
  | { kind: 'addresses'; entries: ImportAddress[] }
  | { kind: 'cards'; entries: ImportCard[] }
export type ImportStore = ImportBatch['kind']
export type ImportWriteResult = {
  count: number
  skipped: number
  /** The part of `skipped` that was already in the destination. */
  duplicates?: number
  warnings: string[]
  notes?: string[]
  retryable?: boolean
}
export interface ImportDestinationWriter {
  write(batch: ImportBatch): Promise<ImportWriteResult>
}
