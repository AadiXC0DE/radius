import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  NEWTAB_URL,
  resolveInternalPageAlias,
} from '../../src/shared/internal-pages/urls.ts'
import {
  metadataWithDeferredNewtab,
  metadataWithoutDeferredNewtab,
  readActiveDeferredNewtabMetadata,
  readDeferredNewtabMetadata,
} from '../../src/shared/tabs/deferred-newtab.ts'

const repoRoot = resolve(import.meta.dirname, '../..')

function readRepoFile(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

function sliceBetween(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker)
  assert.notEqual(start, -1, `missing start marker: ${startMarker}`)
  const end = source.indexOf(endMarker, start)
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`)
  return source.slice(start, end)
}

// The stamp exactly as the main-process Cmd+T create paths write it: the
// resolved sol-core surface URL for the newtab chat page.
function cmdTStampMetadata(): unknown {
  return metadataWithDeferredNewtab(undefined, resolveInternalPageAlias(NEWTAB_URL), Date.now())
}

test('deferred-newtab stamp stays active while the tab is blank or at the stamped target', () => {
  const metadata = cmdTStampMetadata()

  // Unguarded read still sees the stamp regardless of URL.
  assert.notEqual(readDeferredNewtabMetadata(metadata), null)

  // Pre-load placeholders: stamp projects.
  for (const rawUrl of ['', '   ', 'about:blank', 'about:srcdoc', null, undefined]) {
    assert.notEqual(
      readActiveDeferredNewtabMetadata(metadata, rawUrl),
      null,
      `stamp must stay active at placeholder url: ${JSON.stringify(rawUrl)}`,
    )
  }

  // At the target in either form (user-facing alias or resolved sol-core
  // surface URL): stamp still applies, preserving the materialize flow.
  assert.notEqual(readActiveDeferredNewtabMetadata(metadata, NEWTAB_URL), null)
  assert.notEqual(
    readActiveDeferredNewtabMetadata(metadata, resolveInternalPageAlias(NEWTAB_URL)),
    null,
  )
})

test('deferred-newtab stamp is ignored once the tab really navigated (omnibox search, SPA, chat route)', () => {
  const metadata = cmdTStampMetadata()

  // Omnibox search / link click.
  assert.equal(readActiveDeferredNewtabMetadata(metadata, 'https://monkeytype.com/'), null)
  // SPA entry.
  assert.equal(readActiveDeferredNewtabMetadata(metadata, 'https://twitter.com/home'), null)
  // In-place chat route transition off the bare newtab target.
  assert.equal(readActiveDeferredNewtabMetadata(metadata, `${NEWTAB_URL}?id=abc123`), null)
})

test('metadataWithoutDeferredNewtab strips only the stamp and preserves sibling sol metadata', () => {
  const stamped = metadataWithDeferredNewtab(
    { sol: { coreSurface: { schemaVersion: 1 } }, other: 'kept' },
    resolveInternalPageAlias(NEWTAB_URL),
    123,
  )
  assert.notEqual(readDeferredNewtabMetadata(stamped), null)

  const cleared = metadataWithoutDeferredNewtab(stamped) as {
    sol?: { coreSurface?: unknown; deferredNewtab?: unknown }
    other?: string
  }
  assert.equal(readDeferredNewtabMetadata(cleared), null)
  assert.equal(cleared.other, 'kept')
  assert.deepEqual(cleared.sol?.coreSurface, { schemaVersion: 1 })
  assert.equal(cleared.sol?.deferredNewtab, undefined)

  // Clearing a stamp-only metadata collapses to undefined.
  assert.equal(
    metadataWithoutDeferredNewtab(
      metadataWithDeferredNewtab(undefined, resolveInternalPageAlias(NEWTAB_URL), 123),
    ),
    undefined,
  )
})

test('tab-manager clears the deferred-newtab stamp natively on first real navigation', () => {
  const source = readRepoFile('src/renderer/features/tabs/runtime/tab-manager.ts')
  const handler = sliceBetween(
    source,
    'const clearDeferredNewtabOnNavigation',
    "wc.addEventListener('page-title-updated', emit)",
  )

  // The clear must skip placeholders and target-loads (materialize flow for
  // genuinely-blank tabs must keep the stamp)...
  assert.match(handler, /isDeferredNewtabPlaceholderUrl\(committedUrl\)/)
  assert.match(handler, /deferredNewtabTargetMatchesUrl\(deferredNewtab, committedUrl\)/)
  // ...and clear at the source — NATIVE metadata via setMetadata — because
  // current-window events echo browser-side metadata back into handle state
  // on every fold, which would resurrect a renderer-only clear.
  assert.match(handler, /typed\.setMetadata\(nextMetadata\)/)
  assert.match(handler, /metadataWithoutDeferredNewtab\(currentMetadata\)/)

  // Both full navigations and SPA/in-page commits must run the clear.
  assert.match(source, /wc\.addEventListener\('did-navigate', clearDeferredNewtabOnNavigation\)/)
  assert.match(source, /wc\.addEventListener\('did-navigate-in-page', clearDeferredNewtabOnNavigation\)/)
  assert.match(source, /wc\.removeEventListener\('did-navigate', clearDeferredNewtabOnNavigation\)/)
  assert.match(source, /wc\.removeEventListener\('did-navigate-in-page', clearDeferredNewtabOnNavigation\)/)
})

test('runtime projections only apply the deferred-newtab stamp through the rawUrl guard', () => {
  const source = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')

  // tabFromWebContents + tabFromNativeSnapshotState project url/title with
  // the guarded read so a stale stamp cannot mask a navigated tab.
  const tabFromWebContents = sliceBetween(source, 'function tabFromWebContents', 'function tabFromNativeSnapshotState')
  assert.match(tabFromWebContents, /readActiveDeferredNewtabMetadata\(metadata, rawUrl\)/)
  const tabFromSnapshot = sliceBetween(source, 'function tabFromNativeSnapshotState', 'function hasWebContentsNamespace')
  assert.match(tabFromSnapshot, /readActiveDeferredNewtabMetadata\(metadata, rawUrl\)/)

  // Active-tab observeState projection guards with the observed URL.
  assert.match(source, /readActiveDeferredNewtabMetadata\(observedMetadata, observedUrl\)/)

  // Native activation preparation must never replace a navigated tab with the
  // deferred destination.
  const activationPreparation = sliceBetween(
    source,
    'const prepareDeferredNewtabForNativeActivation',
    'const runNativeHighlightSync',
  )
  assert.match(activationPreparation, /readActiveDeferredNewtabMetadata\(currentMetadata, rawUrl\)/)

  // The only unguarded read left is the explicit-navigation clear path.
  const unguardedReads = source.match(/readDeferredNewtabMetadata\(/g) ?? []
  assert.equal(
    unguardedReads.length,
    1,
    'expected exactly clearDeferredNewtabForNavigation to use the unguarded read',
  )
  const clearPath = sliceBetween(
    source,
    'const clearDeferredNewtabForNavigation',
    'const prepareDeferredNewtabForNativeActivation',
  )
  assert.match(clearPath, /readDeferredNewtabMetadata\(currentMetadata\)/)
})
