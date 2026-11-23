import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RADIUS_CONTENT_PANE_BACKGROUND_DARK,
  RADIUS_CONTENT_PANE_BACKGROUND_LIGHT,
  RADIUS_CONTENT_WEB_PREFERENCES,
  radiusContentPaneBackgroundColor,
  radiusContentWebPreferences,
} from '../../src/renderer/features/tabs/runtime/content-web-preferences'

// A new content tab paints its pane background before the first frame. The
// color is resolved from the host document's theme at creation time and rides
// on the webPreferences feature string the fork hands to each render frame.

type FakeRoot = {
  dataset: Record<string, string | undefined>
  classList: { contains(name: string): boolean }
}

function installHostDocument(options: {
  paneBg?: string
  theme?: string
  darkClass?: boolean
  throwOnStyle?: boolean
}): () => void {
  const root: FakeRoot = {
    dataset: options.theme ? { theme: options.theme } : {},
    classList: { contains: (name) => name === 'dark' && options.darkClass === true },
  }
  const globals = globalThis as Record<string, unknown>
  const previousDocument = globals.document
  const previousWindow = globals.window
  globals.document = { documentElement: root }
  globals.window = {
    getComputedStyle: () => {
      if (options.throwOnStyle) throw new Error('style unavailable')
      return { getPropertyValue: (name: string) => (name === '--pane-bg-solid' ? options.paneBg ?? '' : '') }
    },
  }
  return () => {
    globals.document = previousDocument
    globals.window = previousWindow
  }
}

test('pane background follows the host theme token when it is a hex color', (t) => {
  t.after(installHostDocument({ paneBg: '  #123abc ' }))
  assert.equal(radiusContentPaneBackgroundColor(), '#123abc')
  t.after(installHostDocument({ paneBg: '#fff' }))
  assert.equal(radiusContentPaneBackgroundColor(), '#fff')
})

test('pane background falls back to the light or dark constant when the token is missing or not hex', (t) => {
  t.after(installHostDocument({}))
  assert.equal(radiusContentPaneBackgroundColor(), RADIUS_CONTENT_PANE_BACKGROUND_LIGHT)

  t.after(installHostDocument({ paneBg: 'rgb(0, 0, 0)', theme: 'dark' }))
  assert.equal(radiusContentPaneBackgroundColor(), RADIUS_CONTENT_PANE_BACKGROUND_DARK)

  t.after(installHostDocument({ darkClass: true }))
  assert.equal(radiusContentPaneBackgroundColor(), RADIUS_CONTENT_PANE_BACKGROUND_DARK)
})

test('pane background is light when the host document cannot be read', (t) => {
  t.after(installHostDocument({ throwOnStyle: true, theme: 'dark' }))
  assert.equal(radiusContentPaneBackgroundColor(), RADIUS_CONTENT_PANE_BACKGROUND_LIGHT)
})

test('content webPreferences keep the base features and append the creation-time background', (t) => {
  t.after(installHostDocument({ theme: 'dark' }))
  const dark = radiusContentWebPreferences()
  assert.equal(dark, `${RADIUS_CONTENT_WEB_PREFERENCES},backgroundColor=${RADIUS_CONTENT_PANE_BACKGROUND_DARK}`)
  assert.match(dark, /plugins=yes/)

  // Resolved per call: a theme switch changes the next tab's preferences.
  t.after(installHostDocument({ paneBg: '#abcdef' }))
  assert.equal(radiusContentWebPreferences(), `${RADIUS_CONTENT_WEB_PREFERENCES},backgroundColor=#abcdef`)
})
