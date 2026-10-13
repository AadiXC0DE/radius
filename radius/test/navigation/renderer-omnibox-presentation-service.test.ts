import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildRendererOmniboxLaunchPlan,
  RendererOmniboxPresentationService,
} from '../../src/renderer/features/navigation/services/renderer-omnibox-presentation-service.ts'
import type { OmnibarOverlayUpdateRequest } from '../../src/shared/omnibar-overlay/contracts.ts'
import { buildRadiusCoreExtensionSurfaceUrl } from '../../src/shared/radius-core-surfaces/index.ts'

function suggestion(id: string) {
  return {
    id,
    title: id,
    url: `https://${id}.example`,
  }
}

test('launch planning keeps chat and blank pages empty', () => {
  const plan = buildRendererOmniboxLaunchPlan({
    addressBarDisplayValue: 'New Chat',
    displayTitle: 'New Chat',
    promptId: 'prompt-1',
    searchDescription: 'Google Search',
    streamingAvailable: true,
    url: 'radius://chat/',
  })

  assert.equal(plan.initialValue, '')
  assert.equal(plan.opensAsEmptyChatInput, true)
  assert.equal(plan.opensAsEmptyInput, true)
  assert.equal(plan.placeholder, '')
  assert.equal(plan.canUseStreamingSession, true)
  assert.deepEqual(plan.suggestions, [])
})

test('launch planning selects the complete document URL instead of its sidebar title', () => {
  const plan = buildRendererOmniboxLaunchPlan({
    addressBarDisplayValue: 'Example / Docs',
    displaySubtitle: 'Docs',
    displayTitle: 'Example',
    promptId: 'prompt-2',
    searchDescription: 'Google Search',
    streamingAvailable: true,
    url: 'https://example.com/docs?query=a%20b&path=%2F#section',
  })

  assert.equal(plan.initialValue, 'https://example.com/docs?query=a%20b&path=%2F#section')
  assert.equal(plan.isShowingFriendlyUrlValue, false)
  assert.equal(plan.selectInitialText, true)
  assert.equal(plan.canUseStreamingSession, true)
  assert.deepEqual(plan.suggestions, [])
})

test('default actions only clear internal/blank pages, never a regular document address', () => {
  const defaults = [{
    id: 'new-terminal', title: 'New Terminal', url: '', type: 'radius-action',
    paletteAction: 'new-terminal' as const,
  }]
  const build = (url: string) => buildRendererOmniboxLaunchPlan({
    addressBarDisplayValue: 'Friendly title',
    promptId: 'selection',
    searchDescription: 'Google Search',
    streamingAvailable: true,
    defaultActions: defaults,
    url,
  })
  for (const url of [
    'https://www.google.com/?zx=1790035330520',
    'https://example.test/chat/terminal/diffs?q=%F0%9F%8C%8D#anchor',
    'http://localhost:3000/',
    'file:///tmp/document%20name.pdf',
    'blob:https://example.test/1234',
  ]) {
    const plan = build(url)
    assert.equal(plan.initialValue, url)
    assert.equal(plan.selectInitialText, true)
    assert.equal(plan.opensAsEmptyInput, false)
    assert.equal(plan.isShowingFriendlyUrlValue, false)
    assert.deepEqual(plan.suggestions, [])
  }
  for (const url of [
    '', 'not a URL', 'about:blank', 'radius://chat/', 'radius://chat/?id=conversation',
    'radius://terminal/', 'radius://diffs/', 'radius://files/', 'radius://project-settings/',
    'chrome://newtab/', 'chrome://settings/', 'chrome://history/',
    ...['chat', 'terminal', 'diffs'].map(name => buildRadiusCoreExtensionSurfaceUrl(name)!),
  ]) {
    const plan = build(url)
    assert.equal(plan.initialValue, '', url)
    assert.equal(plan.selectInitialText, false, url)
    assert.equal(plan.opensAsEmptyInput, true, url)
    assert.deepEqual(plan.suggestions, defaults, url)
  }
})

test('presentation state de-duplicates updates and retains selection metadata', async () => {
  const updates: OmnibarOverlayUpdateRequest[] = []
  const service = new RendererOmniboxPresentationService({
    now: () => 100,
    recordDuration: () => {},
    recordEvent: () => {},
    updateOverlay: async (request) => {
      updates.push(request)
      return true
    },
  })
  const initial = [suggestion('one')]
  service.beginPrompt('prompt-1', initial, null)

  assert.equal(await service.update({
    promptId: 'prompt-1',
    suggestions: initial,
    keywordMode: null,
  }), true)
  assert.equal(updates.length, 0)

  assert.equal(await service.update({
    promptId: 'prompt-1',
    suggestions: [suggestion('two')],
    keywordMode: null,
    metadata: {
      selection: { line: 0, state: 'normal', matchId: 'two' },
    },
  }), true)
  assert.equal(updates.length, 1)
  assert.deepEqual(updates[0]?.selection, {
    line: 0,
    state: 'normal',
    matchId: 'two',
  })

  await service.update({
    promptId: 'prompt-1',
    suggestions: [suggestion('three')],
    keywordMode: null,
  })
  assert.deepEqual(updates[1]?.selection, updates[0]?.selection)
})

test('stale prompt updates and completions cannot disturb a replacement prompt', async () => {
  const updates: OmnibarOverlayUpdateRequest[] = []
  let resolveOldUpdate: ((updated: boolean) => void) | null = null
  const oldUpdate = new Promise<boolean>((resolve) => { resolveOldUpdate = resolve })
  const service = new RendererOmniboxPresentationService({
    now: () => 100,
    recordDuration: () => {},
    recordEvent: () => {},
    updateOverlay: (request) => {
      updates.push(request)
      return request.promptId === 'old' ? oldUpdate : Promise.resolve(true)
    },
  })

  service.beginPrompt('old', [suggestion('old-initial')], null)
  const pending = service.update({
    promptId: 'old',
    suggestions: [suggestion('old-next')],
    keywordMode: null,
  })
  service.beginPrompt('new', [suggestion('new-initial')], null)
  resolveOldUpdate?.(true)
  await pending

  assert.equal(await service.update({
    promptId: 'old',
    suggestions: [suggestion('old-final')],
    keywordMode: null,
  }), false)
  assert.equal(await service.update({
    promptId: 'new',
    suggestions: [suggestion('new-initial')],
    keywordMode: null,
  }), true)
  assert.equal(updates.length, 1)
})

test('resetting a current prompt forces its next payload to be delivered', async () => {
  let updateCount = 0
  const service = new RendererOmniboxPresentationService({
    now: () => 100,
    recordDuration: () => {},
    recordEvent: () => {},
    updateOverlay: async () => {
      updateCount += 1
      return true
    },
  })
  const suggestions = [suggestion('same')]
  service.beginPrompt('prompt-1', suggestions, null)
  assert.equal(service.resetPrompt('prompt-1'), true)
  await service.update({
    promptId: 'prompt-1',
    suggestions,
    keywordMode: null,
  })

  assert.equal(updateCount, 1)
  assert.equal(service.finishPrompt('different'), false)
  assert.equal(service.finishPrompt('prompt-1'), true)
})
