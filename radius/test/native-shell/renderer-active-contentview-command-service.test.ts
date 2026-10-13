import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererActiveContentViewCommandService,
  type ActiveContentViewCommandHandlers,
  type RendererActiveContentViewCommandRuntimeBinding,
} from '../../src/renderer/features/tabs/runtime/renderer-active-contentview-command-service.ts'
import type { WebContentsHandle } from '../../src/renderer/features/tabs/runtime/tab-manager.ts'
import {
  RendererContentViewRegistryService,
} from '../../src/renderer/features/tabs/state/active-contentview-registry.ts'

class FakeContentView extends EventTarget {
  constructor(public boundWebContentsId: number) {
    super()
  }

  getBoundWebContentsId(): number {
    return this.boundWebContentsId
  }
}

function contentView(value: FakeContentView): ContentViewElement {
  return value as unknown as ContentViewElement
}

function webContents(id: number): WebContentsHandle {
  return { id, isDestroyed: false } as unknown as WebContentsHandle
}

function commandEvent(
  type: string,
  fields: Record<string, unknown>,
  options: EventInit = {},
): Event {
  const event = new Event(type, options)
  Object.assign(event, fields)
  return event
}

test('active contentview command service owns listeners for the exact active identity', () => {
  const contentViews = new RendererContentViewRegistryService()
  const service = new RendererActiveContentViewCommandService(contentViews)
  const owner = {}
  const element = new FakeContentView(7)
  const registry = contentViews.forOwner(owner)
  const target = webContents(7)
  const pageMessages: unknown[][] = []
  const navigations: string[] = []
  const binding: RendererActiveContentViewCommandRuntimeBinding = {
    buildHandlers: () => ({
      handlePageMessage: (channel, payload) => {
        pageMessages.push([channel, payload])
        return true
      },
      observeStateUrl: (url) => {
        navigations.push(url)
        return true
      },
    }),
    getActiveTabId: () => 7,
    getWebContentsById: (tabId) => tabId === 7 ? target : null,
  }

  registry.bind('cell-7', contentView(element))
  registry.setActiveCellId('cell-7')
  service.bind(owner, binding)

  element.dispatchEvent(commandEvent('internal-page-message', {
    channel: 'newtab:test',
    args: { value: 1 },
  }))
  const navigationEvent = commandEvent('will-navigate', {
    url: 'radius://newtab/?command=test',
  }, { cancelable: true })
  element.dispatchEvent(navigationEvent)

  assert.deepEqual(pageMessages, [['newtab:test', { value: 1 }]])
  assert.deepEqual(navigations, ['radius://newtab/?command=test'])
  assert.equal(navigationEvent.defaultPrevented, true)

  assert.equal(service.release(owner), true)
  element.dispatchEvent(commandEvent('internal-page-message', {
    channel: 'newtab:after-release',
  }))
  assert.equal(pageMessages.length, 1)
})

test('active contentview command service fences a reused element by native tab identity', () => {
  const contentViews = new RendererContentViewRegistryService()
  const service = new RendererActiveContentViewCommandService(contentViews)
  const owner = {}
  const element = new FakeContentView(1)
  const registry = contentViews.forOwner(owner)
  const handles = new Map([
    [1, webContents(1)],
    [2, webContents(2)],
  ])
  let activeTabId = 1
  const handlerTargets: number[] = []
  const handledTargets: number[] = []
  const buildHandlers = (target: WebContentsHandle): ActiveContentViewCommandHandlers => {
    handlerTargets.push(target.id)
    return {
      handlePageMessage: () => {
        handledTargets.push(target.id)
        return true
      },
      observeStateUrl: () => false,
    }
  }
  const binding: RendererActiveContentViewCommandRuntimeBinding = {
    buildHandlers,
    getActiveTabId: () => activeTabId,
    getWebContentsById: (tabId) => handles.get(tabId) ?? null,
  }

  registry.bind('active-cell', contentView(element))
  registry.setActiveCellId('active-cell')
  service.bind(owner, binding)
  element.dispatchEvent(commandEvent('internal-page-message', { channel: 'first' }))

  element.boundWebContentsId = 2
  registry.bind('active-cell', contentView(element))
  element.dispatchEvent(commandEvent('internal-page-message', { channel: 'mismatched' }))

  activeTabId = 2
  service.bind(owner, binding)
  element.dispatchEvent(commandEvent('internal-page-message', { channel: 'second' }))

  assert.deepEqual(handlerTargets, [1, 2])
  assert.deepEqual(handledTargets, [1, 2])
})

test('active contentview command service ignores stale owner cleanup', () => {
  const contentViews = new RendererContentViewRegistryService()
  const service = new RendererActiveContentViewCommandService(contentViews)
  const firstOwner = {}
  const secondOwner = {}
  const firstElement = new FakeContentView(1)
  const secondElement = new FakeContentView(2)
  const handledTargets: number[] = []
  const bindings = (tabId: number): RendererActiveContentViewCommandRuntimeBinding => ({
    buildHandlers: () => ({
      handlePageMessage: () => {
        handledTargets.push(tabId)
        return true
      },
      observeStateUrl: () => false,
    }),
    getActiveTabId: () => tabId,
    getWebContentsById: (candidate) => candidate === tabId ? webContents(tabId) : null,
  })

  const firstRegistry = contentViews.forOwner(firstOwner)
  firstRegistry.bind('cell-1', contentView(firstElement))
  firstRegistry.setActiveCellId('cell-1')
  service.bind(firstOwner, bindings(1))

  const secondRegistry = contentViews.forOwner(secondOwner)
  secondRegistry.bind('cell-2', contentView(secondElement))
  secondRegistry.setActiveCellId('cell-2')
  service.bind(secondOwner, bindings(2))

  assert.equal(service.release(firstOwner), false)
  firstElement.dispatchEvent(commandEvent('internal-page-message', { channel: 'stale' }))
  secondElement.dispatchEvent(commandEvent('internal-page-message', { channel: 'current' }))
  assert.deepEqual(handledTargets, [2])
  assert.equal(service.release(secondOwner), true)
})
