/**
 * Registers a PDF extractor with `ContentFetchController` so URLs ending
 * in `.pdf` (or matching `application/pdf` content-type) route through
 * the PDF pipeline rather than the generic HTML→Markdown path.
 */

import { registerExtractor } from '../content-fetch-controller.ts'
import { extractFromPDFUrl } from './pdf-content-fetch-controller.ts'
import type { Extractor } from '../content-fetch-controller.ts'

const PDF_URL_RE = /\.pdf(\?|$)/i

const PDF_EXTRACTOR: Extractor = {
  name: 'pdf',
  match(url: string): number | undefined {
    return PDF_URL_RE.test(url) ? 110 : undefined
  },
  async run(ctx) {
    const url = ctx.descriptor.url ?? ''
    const result = await extractFromPDFUrl(url, { enableOCR: true })
    return {
      markdown: result.fullText,
      methods: result.methodsUsed,
      title: ctx.descriptor.title ?? url,
    }
  },
}

registerExtractor(PDF_EXTRACTOR)

export const __test = { PDF_URL_RE }
