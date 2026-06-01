/**
 * Web platform primitives exposed to the browser_run sandbox so user code can
 * build `URL`s and use `AbortController` exactly like in a browser. The
 * actual `fetch` function is installed by the per-tab runtime so requests use
 * the page's browser network stack instead of Electron's main process.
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
  }
}
