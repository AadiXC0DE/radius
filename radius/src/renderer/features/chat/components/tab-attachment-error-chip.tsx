import * as React from 'react'
import { AlertTriangle } from 'lucide-react'

/**
 * Surface for `ContentFetchError` codes so the user sees *why* an
 * attached tab failed instead of silent omission. Mirrors Dia's
 * "tab attachment failed" chip behaviour from the reference doc.
 */
export interface TabAttachmentErrorChipProps {
  title: string
  url: string
  errorCode: string
  errorMessage?: string
  /** Optional retry handler; when provided, the chip becomes clickable. */
  onRetry?: () => void
}

const ERROR_LABELS: Record<string, string> = {
  excessiveHTMLPayload: 'Page too large',
  tabClosedDuringFetch: 'Tab closed before content loaded',
  domainBlockedForScrapes: 'Domain rate-limited; try again in a moment',
  invalidResponseStatusCode: 'Page returned an error status',
  invalidResponseData: 'Page returned no usable content',
  pdfOCRFailed: 'OCR failed; PDF may need a different method',
  PDFUtilitiesNotAvailable: 'PDF extractor unavailable on this build',
  NoPDFExtractionMethodsError: 'No PDF extractor matched this file',
  contentAccessedMoreThanOnceWithRefreshModeNone:
    'Cached content already consumed; refresh the tab to retry',
  emptyScrape: 'Page contained no extractable content',
  rateLimited: 'Slow down — too many requests',
  unsupportedURL: 'This URL type is not supported',
  extractorTimeout: 'Extractor timed out',
  extractorThrew: 'Extractor crashed unexpectedly',
  integrationError: 'Site integration failed',
}

export const TabAttachmentErrorChip: React.FC<TabAttachmentErrorChipProps> = (props) => {
  const label = ERROR_LABELS[props.errorCode] ?? `Couldn't load tab (${props.errorCode})`
  const inner = (
    <>
      <AlertTriangle className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
      <span className="block max-w-[220px] truncate" title={`${props.title}\n${props.url}\n${props.errorMessage ?? ''}`}>
        {props.title}: {label}
      </span>
    </>
  )

  if (props.onRetry) {
    return (
      <button
        type="button"
        onClick={props.onRetry}
        className="mention inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-sm text-amber-900 hover:bg-amber-100"
      >
        {inner}
      </button>
    )
  }

  return (
    <span className="mention inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-sm text-amber-900">
      {inner}
    </span>
  )
}
