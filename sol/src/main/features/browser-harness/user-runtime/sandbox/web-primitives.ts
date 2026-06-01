/**
 * Web platform primitives exposed to the browser_run sandbox so user code can
 * use familiar web-standard APIs (URL parsing, base64, text encoding, crypto,
 * structured cloning) without reaching for Node-only globals.
 *
 * Design rule: this surface is intentionally WEB-flavored, not Node-flavored.
 * The workbench is a JavaScript scratchpad for orchestration and data wrangling
 * around the `tab.*` facade; it is not a Node REPL. Web globals are added
 * freely (deterministic, non-sensitive, match the model's muscle memory from
 * inside browser pages), but Node globals (`Buffer`, `process`, `require`,
 * `fs`, ...) are deliberately omitted so the boundary between "workbench
 * cell" and "Electron main process" stays unambiguous.
 *
 * The real `fetch` is installed by the per-tab runtime so requests route
 * through the page's browser network stack instead of Electron's main
 * process; everything here is pure JS.
 */
export function createBrowserRunWebPrimitives(): Record<string, unknown> {
  return {
    AbortController: globalThis.AbortController,
    AbortSignal: globalThis.AbortSignal,
    Headers: globalThis.Headers,
    Request: globalThis.Request,
    Response: globalThis.Response,
    URL: globalThis.URL,
    URLSearchParams: globalThis.URLSearchParams,
    Blob: globalThis.Blob,
    File: globalThis.File,
    FormData: globalThis.FormData,
    TextEncoder: globalThis.TextEncoder,
    TextDecoder: globalThis.TextDecoder,
    atob: globalThis.atob.bind(globalThis),
    btoa: globalThis.btoa.bind(globalThis),
    structuredClone: globalThis.structuredClone.bind(globalThis),
    queueMicrotask: globalThis.queueMicrotask.bind(globalThis),
    crypto: globalThis.crypto,
  }
}
