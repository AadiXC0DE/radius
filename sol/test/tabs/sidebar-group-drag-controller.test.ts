import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'

import {
  findSidebarGroupHeaderDragIgnoredElement,
  shouldBlockSidebarGroupDragForManagedGroup,
} from '../../src/renderer/features/tabs/hooks/use-sidebar-group-drag-controller.ts'

function query(html: string, selector: string): Element {
  const document = new JSDOM(html).window.document
  const element = document.querySelector(selector)
  assert.ok(element, `expected ${selector} to exist`)
  return element
}

test('sidebar group header drag can start from the group name', () => {
  const target = query(
    `
      <div class="tabs-sidebar__group-header">
        <button class="tabs-sidebar__group-name">
          <span class="label-text">Project tabs</span>
        </button>
      </div>
    `,
    '.label-text',
  )

  assert.equal(findSidebarGroupHeaderDragIgnoredElement(target), null)
})

test('sidebar group header drag still ignores real header controls', () => {
  const target = query(
    `
      <div class="tabs-sidebar__group-header">
        <button class="tabs-sidebar__group-toggle">
          <span class="toggle-icon"></span>
        </button>
      </div>
    `,
    '.toggle-icon',
  )

  assert.equal(
    findSidebarGroupHeaderDragIgnoredElement(target)?.className,
    'tabs-sidebar__group-toggle',
  )
})

test('sidebar group header drag ignores edit inputs', () => {
  const target = query(
    `
      <div class="tabs-sidebar__group-header">
        <input class="tabs-sidebar__group-input" value="Project tabs" />
      </div>
    `,
    '.tabs-sidebar__group-input',
  )

  assert.equal(
    findSidebarGroupHeaderDragIgnoredElement(target)?.className,
    'tabs-sidebar__group-input',
  )
})

test('sidebar group drag allows transient managed agent groups', () => {
  assert.equal(
    shouldBlockSidebarGroupDragForManagedGroup({
      kind: 'agent',
      managed: true,
      pinned: false,
    }),
    false,
  )
})

test('sidebar group drag still blocks ordinary non-pinned managed groups', () => {
  assert.equal(
    shouldBlockSidebarGroupDragForManagedGroup({
      kind: 'project-chat',
      managed: true,
      pinned: false,
    }),
    true,
  )
  assert.equal(
    shouldBlockSidebarGroupDragForManagedGroup({
      managed: true,
      pinned: false,
    }),
    true,
  )
  assert.equal(
    shouldBlockSidebarGroupDragForManagedGroup({
      kind: 'project-chat',
      managed: true,
      pinned: true,
    }),
    false,
  )
})
