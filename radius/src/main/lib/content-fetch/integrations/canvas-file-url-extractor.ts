/**
 * Canvas (Instructure) file-URL integration — port of Dia's
 * `CanvasFileURL/v1.js`. Three guards then API call → returns a signed
 * PDF URL the PDF pipeline can download.
 *
 * Companion classifier: `canHaveCanvasPDF(url)` mirrors Swift's
 * `URL+Canvas.swift::canHaveCanvasPDF`.
 */

import {
  IntegrationError,
  registerIntegration,
  type Integration,
  type IntegrationContext,
} from './integration-controller.ts'

export interface CanvasFileURLResponse {
  fileURL: string
}

const CANVAS_GUARD_AND_RESOLVE_JS = `(async () => {
  const host = location.hostname || '';
  if (!/instructure\\.com$/.test(host)) {
    throw new Error('VALIDATION:host is not instructure.com');
  }
  const path = location.pathname || '';
  if (!/(\\/files|\\/pages|\\/assignments)/.test(path)) {
    throw new Error('VALIDATION:path missing files/pages/assignments segment');
  }
  if (!document.querySelector('.ef-file-preview-overlay')) {
    throw new Error('NOT_FOUND:.ef-file-preview-overlay missing');
  }
  let fileID = null;
  const pathFile = /\\/files\\/(\\d+)/.exec(path);
  if (pathFile) fileID = pathFile[1];
  if (!fileID) {
    const params = new URLSearchParams(location.search);
    const preview = params.get('preview');
    if (preview && /^\\d+$/.test(preview)) fileID = preview;
  }
  if (!fileID) {
    const dl = document.querySelector('a.ef-file-preview-header-download');
    const m = dl && dl.getAttribute('href');
    if (m) {
      const re = /\\/files\\/(\\d+)\\//.exec(m);
      if (re) fileID = re[1];
    }
  }
  if (!fileID) {
    const fr = document.querySelector('iframe.ef-file-preview-frame');
    const src = fr && fr.getAttribute('src');
    if (src) {
      const re = /\\/files\\/(\\d+)\\//.exec(src);
      if (re) fileID = re[1];
    }
  }
  if (!fileID) throw new Error('NOT_FOUND:could not resolve fileID');
  const apiUrl = location.origin + '/api/v1/files/' + fileID + '/public_url';
  const resp = await fetch(apiUrl, { credentials: 'include' });
  if (!resp.ok) throw new Error('NETWORK:public_url fetch failed status=' + resp.status);
  const json = await resp.json();
  const fileURL = json.public_url;
  if (typeof fileURL !== 'string' || fileURL.length === 0) {
    throw new Error('VALIDATION:public_url missing in API response');
  }
  const head = await fetch(fileURL, { method: 'HEAD' });
  const ct = head.headers.get('content-type') || '';
  if (!/application\\/pdf/i.test(ct)) {
    throw new Error('VALIDATION:HEAD content-type is not application/pdf (got ' + ct + ')');
  }
  return { fileURL };
})()`

export function canHaveCanvasPDF(url: string): boolean {
  try {
    const u = new URL(url)
    if (!/instructure\.com$/i.test(u.hostname)) return false
    return /(\/files|\/pages|\/assignments)/.test(u.pathname)
  } catch {
    return false
  }
}

const INTEGRATION: Integration<CanvasFileURLResponse> = {
  name: 'canvas-file-url',
  version: 1,
  match(url: string): number | undefined {
    return canHaveCanvasPDF(url) ? 100 : undefined
  },
  async run(ctx: IntegrationContext): Promise<CanvasFileURLResponse> {
    try {
      return await ctx.evaluateInPage<CanvasFileURLResponse>(CANVAS_GUARD_AND_RESOLVE_JS)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      const m = /^([A-Z_]+):(.*)$/.exec(msg)
      if (m) {
        const [, cat, rest] = m
        if (cat === 'NETWORK' || cat === 'VALIDATION' || cat === 'NOT_FOUND' || cat === 'PARSING') {
          throw new IntegrationError(cat, rest)
        }
      }
      throw new IntegrationError('PARSING', msg)
    }
  },
  validate(response: unknown): CanvasFileURLResponse {
    if (!response || typeof response !== 'object') {
      throw new IntegrationError('VALIDATION', 'canvas response not an object')
    }
    const r = response as Record<string, unknown>
    if (typeof r.fileURL !== 'string') {
      throw new IntegrationError('VALIDATION', 'fileURL missing')
    }
    return { fileURL: r.fileURL }
  },
}

registerIntegration(INTEGRATION)

export const __test = { CANVAS_GUARD_AND_RESOLVE_JS }
