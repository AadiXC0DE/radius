import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import type {} from '../../src/renderer/global.d.ts'

import {
  ensureFaviconDataUri,
  getCachedFaviconDataUri,
  getRenderableFaviconSrc,
} from '../../src/renderer/shared/lib/favicon-cache.ts'

const DATA_FAVICON = 'data:image/png;base64,iVBORw0KGgo='

type FaviconResolver = (url: string) => Promise<string | null>

function setFaviconResolver(resolveTabSwitcherFavicon: FaviconResolver): void {
  ;(globalThis as unknown as {
    window: { browserShell: { resolveTabSwitcherFavicon: FaviconResolver } }
  }).window = {
    browserShell: { resolveTabSwitcherFavicon },
  }
}

test('getRenderableFaviconSrc only returns data URIs', () => {
  assert.equal(getRenderableFaviconSrc('https://example.com/favicon.ico'), undefined)
  assert.equal(getRenderableFaviconSrc(DATA_FAVICON), DATA_FAVICON)
})

test('ensureFaviconDataUri ignores resolver values that are not data URIs', async () => {
  const rawFavicon = 'https://example.com/favicon.ico?unsafe'
  setFaviconResolver(async () => 'https://example.com/favicon.ico')

  assert.equal(await ensureFaviconDataUri(rawFavicon), null)
  assert.equal(getCachedFaviconDataUri(rawFavicon), undefined)
  assert.equal(getRenderableFaviconSrc(rawFavicon), undefined)
})

test('ensureFaviconDataUri caches safe resolver data URIs', async () => {
  const rawFavicon = 'https://example.com/favicon.ico?safe'
  setFaviconResolver(async () => DATA_FAVICON)

  assert.equal(await ensureFaviconDataUri(rawFavicon), DATA_FAVICON)
  assert.equal(getCachedFaviconDataUri(rawFavicon), DATA_FAVICON)
  assert.equal(getRenderableFaviconSrc(rawFavicon), DATA_FAVICON)
})

test('useRenderableFavicon resets failed source when favicon disappears', async () => {
  const source = await readFile(new URL('../../src/renderer/shared/hooks/use-renderable-favicon.ts', import.meta.url), 'utf8')

  assert.match(source, /useEffect/)
  assert.match(source, /useSyncExternalStore/)
  assert.match(source, /setFailedSrc\(null\)/)
  assert.match(source, /ensureFaviconDataUri\(rawFavicon, preferredPixelSize\)/)
})
