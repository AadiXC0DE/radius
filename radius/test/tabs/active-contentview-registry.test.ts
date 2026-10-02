import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createActiveContentViewRegistry,
  RendererContentViewRegistryService,
} from '../../src/renderer/features/tabs/state/active-contentview-registry.ts'

function contentViewWithRect(rect: {
  bottom: number
  height: number
  left: number
  right: number
  top: number
  width: number
}): ContentViewElement {
  return {
    getBoundingClientRect: () => rect as DOMRect,
  } as unknown as ContentViewElement
}

test('active contentview registry can resolve a cell without activating it', () => {
  const registry = createActiveContentViewRegistry()
  const left = { id: 'left-view' } as unknown as ContentViewElement
  let rightFocusCount = 0
  const right = {
    id: 'right-view',
    focusGuest: () => {
      rightFocusCount += 1
      return true
    },
  } as unknown as ContentViewElement
  const emitted: Array<ContentViewElement | null> = []

  registry.bind('left-cell', left)
  registry.bind('right-cell', right)
  registry.setActiveCellId('left-cell')
  const unsubscribe = registry.subscribeActiveChange((element) => {
    emitted.push(element)
  })

  assert.equal(registry.getActive(), left)
  assert.equal(registry.getCell('right-cell'), right)
  assert.equal(registry.getCell('right-cell')?.focusGuest?.(), true)
  assert.equal(rightFocusCount, 1)
  assert.equal(registry.getActive(), left)
  assert.deepEqual(emitted, [])

  unsubscribe()
})

test('active contentview registry hands off between cells without an intermediate null notification', () => {
  const registry = createActiveContentViewRegistry()
  const first = { id: 'first-view' } as unknown as ContentViewElement
  const second = { id: 'second-view' } as unknown as ContentViewElement
  const emitted: Array<ContentViewElement | null> = []

  registry.bind('first-cell', first)
  registry.setActiveCellId('first-cell')
  const unsubscribe = registry.subscribeActiveChange((element) => {
    emitted.push(element)
  })

  registry.setActiveCellId('second-cell', { deferNotificationUntilBound: true })
  assert.equal(registry.getActiveCellId(), 'second-cell')
  assert.equal(registry.getActive(), null)
  assert.deepEqual(emitted, [])

  registry.bind('first-cell', null)
  registry.bind('second-cell', second)

  unsubscribe()
  assert.equal(registry.getActive(), second)
  assert.deepEqual(emitted, [second])
})

test('active contentview registry emits when one element is rebound to a new native tab', () => {
  const registry = createActiveContentViewRegistry()
  let boundWebContentsId = 1
  const reused = {
    getBoundWebContentsId: () => boundWebContentsId,
  } as unknown as ContentViewElement
  const emitted: Array<ContentViewElement | null> = []

  registry.bind('active-cell', reused)
  registry.setActiveCellId('active-cell')
  const unsubscribe = registry.subscribeActiveChange((element) => {
    emitted.push(element)
  })

  boundWebContentsId = 2
  registry.bind('active-cell', reused)
  registry.bind('active-cell', reused)

  unsubscribe()
  assert.deepEqual(emitted, [reused])
})

test('active contentview registry resolves a bound cell from a client point', () => {
  const registry = createActiveContentViewRegistry()
  const left = contentViewWithRect({ left: 0, top: 0, right: 200, bottom: 300, width: 200, height: 300 })
  const right = contentViewWithRect({ left: 200, top: 0, right: 500, bottom: 300, width: 300, height: 300 })

  registry.bind('left-cell', left)
  registry.bind('right-cell', right)

  assert.equal(registry.getCellIdAtClientPoint({ x: 50, y: 100 }), 'left-cell')
  assert.equal(registry.getCellIdAtClientPoint({ x: 300, y: 100 }), 'right-cell')
  assert.equal(registry.getCellIdAtClientPoint({ x: 700, y: 100 }), null)
})

test('active contentview registry prefers the smallest matching client rect', () => {
  const registry = createActiveContentViewRegistry()
  const outer = contentViewWithRect({ left: 0, top: 0, right: 500, bottom: 500, width: 500, height: 500 })
  const inner = contentViewWithRect({ left: 100, top: 100, right: 200, bottom: 200, width: 100, height: 100 })

  registry.bind('outer-cell', outer)
  registry.bind('inner-cell', inner)

  assert.equal(registry.getCellIdAtClientPoint({ x: 150, y: 150 }), 'inner-cell')
})

test('renderer contentview service rejects stale owner cleanup after handoff', () => {
  const service = new RendererContentViewRegistryService()
  const firstOwner = {}
  const secondOwner = {}
  const first = { id: 'first-view' } as unknown as ContentViewElement
  const second = { id: 'second-view' } as unknown as ContentViewElement
  const firstRegistry = service.forOwner(firstOwner)
  firstRegistry.bind('cell-1', first)
  firstRegistry.setActiveCellId('cell-1')
  assert.equal(service.getActive(), first)

  const secondRegistry = service.forOwner(secondOwner)
  secondRegistry.bind('cell-2', second)
  secondRegistry.setActiveCellId('cell-2')
  firstRegistry.bind('cell-1', null)
  assert.equal(service.getActive(), second)
  assert.equal(service.release(firstOwner), false)
  assert.equal(service.getActive(), second)
  assert.equal(service.release(secondOwner), true)
  assert.equal(service.getActive(), null)
})

test('renderer contentview getter is a receiver-independent live callback', () => {
  const service = new RendererContentViewRegistryService()
  const firstOwner = {}
  const first = { id: 'first' } as unknown as ContentViewElement
  const firstRegistry = service.forOwner(firstOwner)
  firstRegistry.bind('first-cell', first)
  firstRegistry.setActiveCellId('first-cell')
  const { getActive } = service
  // The tab runtime hands this function directly to the switcher's binding.
  const consumer = { getContentViewElement: getActive }
  assert.equal(getActive(), first)
  assert.equal(consumer.getContentViewElement(), first)

  const secondOwner = {}
  const second = { id: 'second' } as unknown as ContentViewElement
  const secondRegistry = service.forOwner(secondOwner)
  assert.equal(getActive(), null)
  secondRegistry.bind('second-cell', second)
  secondRegistry.setActiveCellId('second-cell')
  assert.equal(consumer.getContentViewElement(), second)
  assert.equal(service.release(firstOwner), false)
  assert.equal(getActive(), second)
  service.release(secondOwner)
  assert.equal(consumer.getContentViewElement(), null)
})

test('renderer contentview service emits one release before a replacement owner publishes', () => {
  const service = new RendererContentViewRegistryService()
  const firstOwner = {}
  const secondOwner = {}
  const first = { id: 'first-view' } as unknown as ContentViewElement
  const second = { id: 'second-view' } as unknown as ContentViewElement
  const firstRegistry = service.forOwner(firstOwner)
  const emitted: Array<ContentViewElement | null> = []
  firstRegistry.bind('cell-1', first)
  firstRegistry.setActiveCellId('cell-1')
  const unsubscribe = firstRegistry.subscribeActiveChange((element) => emitted.push(element))

  const secondRegistry = service.forOwner(secondOwner)
  secondRegistry.bind('cell-2', second)
  secondRegistry.setActiveCellId('cell-2')

  unsubscribe()
  assert.deepEqual(emitted, [null])
  assert.equal(firstRegistry.getActive(), null)
  assert.equal(secondRegistry.getActive(), second)
})
