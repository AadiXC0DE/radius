export type NuxLegalDocument = 'terms' | 'privacy'

// Native callbacks select a document, never an arbitrary navigation URL.
export function nuxLegalDocumentUrl(document: unknown): string | null {
  if (document === 'terms') return 'https://radiusbrowser.com/terms'
  if (document === 'privacy') return 'https://radiusbrowser.com/privacy'
  return null
}
