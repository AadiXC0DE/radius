import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'

import {
  clearSidebarPinnedRuntimeTransformCommandFrame,
} from '../../src/renderer/features/tabs/lib/sidebar-pinned-runtime-preview.ts'

function installDom() {
  const dom = new JSDOM('<!doctype html><body><section id="pinned"></section></body>', {
    url: 'http://localhost/',
  })
  const previousWindow = globalThis.window
  const previousDocument = globalThis.document
  const previousHTMLElement = globalThis.HTMLElement
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
  })
  return {
    dom,
    restore() {
      Object.assign(globalThis, {
        window: previousWindow,
        document: previousDocument,
        HTMLElement: previousHTMLElement,
      })
      dom.window.close()
    },
  }
}

function makeRuntimeElement(document: Document, transform: string) {
  const element = document.createElement('button')
  element.dataset.sidebarPinnedRuntimeCleanupToken = 'stale-cleanup'
  element.dataset.sidebarPinnedRuntimeTransform = 'true'
    element.style.setProperty('transform', transform)
    element.style.setProperty('transform-origin', 'top left')
    element.style.setProperty(
    'transition',
    'transform 150ms cubic-bezier(0.22, 1, 0.36, 1)',
    'important',
  )
    element.style.setProperty('will-change', 'transform')
    element.style.setProperty('width', '52px')
  return element
}

test('committed pinned layout clears every runtime transform without a transition frame', () => {
  const environment = installDom()
  try {
    const { document, window } = environment.dom.window
    const section = document.querySelector<HTMLElement>('#pinned')
    assert.ok(section)
    section.dataset.sidebarPinnedRuntimeSection = 'true'
    section.style.minHeight = '88px'
    section.style.marginBottom = '-4px'

    const first = makeRuntimeElement(document, 'translate3d(69px, 0, 0)')
    const second = makeRuntimeElement(document, 'translate3d(-69px, 0, 0)')
    section.append(first, second)

    const computedStyleTransitions: string[] = []
    const originalGetComputedStyle = window.getComputedStyle.bind(window)
    window.getComputedStyle = ((element: Element) => {
      computedStyleTransitions.push((element as HTMLElement).style.getPropertyValue('transition'))
      return originalGetComputedStyle(element)
    }) as typeof window.getComputedStyle

    const itemElements = new Map<string, HTMLElement>([
      ['pinned:first', first],
      ['pinned:second', second],
    ])
    const transforms = new Map([
      ['pinned:first', first.style.transform],
      ['pinned:second', second.style.transform],
    ])

    clearSidebarPinnedRuntimeTransformCommandFrame(itemElements, transforms, section)

    assert.deepEqual(computedStyleTransitions, ['none', 'none'])
    assert.equal(transforms.size, 0)
    assert.equal(section.style.minHeight, '')
    assert.equal(section.style.marginBottom, '')
    assert.equal(section.dataset.sidebarPinnedRuntimeSection, undefined)
    for (const element of [first, second]) {
      assert.equal(element.style.transform, '')
      assert.equal(element.style.transition, '')
      assert.equal(element.style.transformOrigin, '')
      assert.equal(element.style.willChange, '')
      assert.equal(element.style.width, '')
      assert.equal(element.dataset.sidebarPinnedRuntimeCleanupToken, undefined)
      assert.equal(element.dataset.sidebarPinnedRuntimeTransform, undefined)
    }
  } finally {
    environment.restore()
  }
})

test('commit cleanup also removes stale runtime ownership outside the tracked transform map', () => {
  const environment = installDom()
  try {
    const { document } = environment.dom.window
    const tracked = makeRuntimeElement(document, 'translate3d(50px, 0, 0)')
    const stale = makeRuntimeElement(document, 'translate3d(-50px, 0, 0)')
    const itemElements = new Map<string, HTMLElement>([
      ['pinned:tracked', tracked],
      ['pinned:stale', stale],
    ])
    const transforms = new Map([['pinned:tracked', tracked.style.transform]])

    clearSidebarPinnedRuntimeTransformCommandFrame(itemElements, transforms)

    for (const element of [tracked, stale]) {
      assert.equal(element.style.transform, '')
      assert.equal(element.style.transition, '')
      assert.equal(element.dataset.sidebarPinnedRuntimeTransform, undefined)
    }
  } finally {
    environment.restore()
  }
})
