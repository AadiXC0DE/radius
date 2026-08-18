import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function readSource(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

test('contentview defaults Chromium-owned browser UI to the Radius logomark logo', () => {
  const source = readSource('src/renderer/features/contentview/components/content-viewport.tsx')
  const brandingSource = readSource('src/renderer/shared/browser-branding.ts')
  const tabManagerSource = readSource('src/renderer/features/tabs/runtime/tab-manager.ts')
  const runtimeSource = readSource('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const typesSource = readSource('src/renderer/global.d.ts')
  const browserLogoAsset = resolve(repoRoot, '../packages/brand/src/assets/logos/logomark.png')

  assert.match(brandingSource, /RADIUS_DEFAULT_BROWSER_NAME = DEFAULT_RADIUS_BROWSER_NAME/)
  assert.match(brandingSource, /logomark\.png\?inline/)
  assert.match(brandingSource, /RADIUS_DEFAULT_BROWSER_LOGO = radiusLogomark/)
  assert.match(brandingSource, /resolveRadiusWebUiBranding/)
  assert.doesNotMatch(brandingSource, /RADIUS_WEBUI_LOGO_SVG/)
  assert.doesNotMatch(brandingSource, /data:image\/svg\+xml/)
  assert.doesNotMatch(brandingSource, /encodeURIComponent/)
  assert.doesNotMatch(brandingSource, /<image /)
  assert.match(source, /resolveRadiusWebUiBranding/)
  assert.match(source, /browserLogo = RADIUS_CONTENTVIEW_BRANDING\.browserLogo/)
  assert.match(source, /browserName = RADIUS_CONTENTVIEW_BRANDING\.browserName/)
  assert.doesNotMatch(source, /contentview-browser-logo\.png/)
  assert.match(tabManagerSource, /resolveRadiusWebUiBranding\(options\)/)
  assert.match(tabManagerSource, /browserName: this\.browserName/)
  assert.match(tabManagerSource, /browserLogo: this\.browserLogo/)
  assert.match(runtimeSource, /browserName: manager\.browserName/)
  assert.match(runtimeSource, /browserLogo: manager\.browserLogo/)
  assert.match(typesSource, /declare module '\*\?inline'/)
  assert.match(typesSource, /browserLogo\?: string/)
  assert.match(typesSource, /browserName\?: string/)
  assert.match(typesSource, /type ContentViewInputMode = 'browse' \| 'edit' \| 'none'/)
  assert.match(typesSource, /inputMode\?: ContentViewInputMode/)
  assert.equal(existsSync(browserLogoAsset), true)
})

test('contentview wrapper uses React-safe native attribute spellings', () => {
  const source = readSource('src/renderer/features/contentview/components/content-viewport.tsx')

  assert.match(source, /browserlogo: browserLogo/)
  assert.match(source, /browsername: browserName/)
  assert.match(source, /inputMode=\{inputMode\}/)
  assert.doesNotMatch(source, /browserLogo,\s*\n\s*browserName,/)
  assert.doesNotMatch(source, /inputmode: inputMode/)
})
