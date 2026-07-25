import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'

import {
  SIDEBAR_PINNED_GROUP_MODEL_HEIGHT_PROPERTY,
  SIDEBAR_PINNED_GROUP_RUNTIME_HEIGHT_PROPERTY,
  SIDEBAR_SECTION_BOUNDARY_RUNTIME_Y_PROPERTY,
  applySidebarPinnedGroupRuntimeGeometry,
  resolveSidebarPinnedGroupGeometry,
} from '../../src/renderer/features/tabs/lib/sidebar-pinned-group-geometry.ts'
import {
  SIDEBAR_PINNED_GROUP_SECTION_MARGIN_TOP_PX,
} from '../../src/renderer/features/tabs/lib/sidebar-sections.ts'

test('pinned group geometry resolves runtime overrides without losing the structural model', () => {
  assert.deepEqual(resolveSidebarPinnedGroupGeometry({
    model: { heightPx: 484, rowsLength: 15 },
    runtimeHeightPx: 362,
  }), {
    boundaryTop: 362 + SIDEBAR_PINNED_GROUP_SECTION_MARGIN_TOP_PX,
    heightPx: 362,
    rowsLength: 1,
  })

  assert.deepEqual(resolveSidebarPinnedGroupGeometry({
    model: { heightPx: 484, rowsLength: 15 },
    runtimeHeightPx: null,
  }), {
    boundaryTop: 484 + SIDEBAR_PINNED_GROUP_SECTION_MARGIN_TOP_PX,
    heightPx: 484,
    rowsLength: 15,
  })
})

test('clearing runtime geometry reveals the latest React-owned height and boundary', () => {
  const dom = new JSDOM('<!doctype html><body><ul id="section"></ul><div id="boundary"></div></body>')
  try {
    const section = dom.window.document.querySelector<HTMLElement>('#section')
    const boundary = dom.window.document.querySelector<HTMLElement>('#boundary')
    assert.ok(section)
    assert.ok(boundary)

    section.style.setProperty(SIDEBAR_PINNED_GROUP_MODEL_HEIGHT_PROPERTY, '484px')
    boundary.style.setProperty(
      '--tabs-sidebar-section-boundary-y',
      `${484 + SIDEBAR_PINNED_GROUP_SECTION_MARGIN_TOP_PX}px`,
    )

    const runtimeGeometry = applySidebarPinnedGroupRuntimeGeometry({
      boundaryElement: boundary,
      model: { heightPx: 484, rowsLength: 15 },
      runtimeHeightPx: 362,
      sectionElement: section,
    })
    assert.equal(runtimeGeometry.heightPx, 362)
    assert.equal(
      section.style.getPropertyValue(SIDEBAR_PINNED_GROUP_RUNTIME_HEIGHT_PROPERTY),
      '362px',
    )
    assert.equal(
      boundary.style.getPropertyValue(SIDEBAR_SECTION_BOUNDARY_RUNTIME_Y_PROPERTY),
      `${362 + SIDEBAR_PINNED_GROUP_SECTION_MARGIN_TOP_PX}px`,
    )

    const structuralGeometry = applySidebarPinnedGroupRuntimeGeometry({
      boundaryElement: boundary,
      model: { heightPx: 484, rowsLength: 15 },
      runtimeHeightPx: null,
      sectionElement: section,
    })
    assert.equal(structuralGeometry.heightPx, 484)
    assert.equal(
      structuralGeometry.boundaryTop,
      484 + SIDEBAR_PINNED_GROUP_SECTION_MARGIN_TOP_PX,
    )
    assert.equal(
      section.style.getPropertyValue(SIDEBAR_PINNED_GROUP_RUNTIME_HEIGHT_PROPERTY),
      '',
    )
    assert.equal(
      boundary.style.getPropertyValue(SIDEBAR_SECTION_BOUNDARY_RUNTIME_Y_PROPERTY),
      '',
    )
    assert.equal(
      section.style.getPropertyValue(SIDEBAR_PINNED_GROUP_MODEL_HEIGHT_PROPERTY),
      '484px',
    )
    assert.equal(
      boundary.style.getPropertyValue('--tabs-sidebar-section-boundary-y'),
      `${484 + SIDEBAR_PINNED_GROUP_SECTION_MARGIN_TOP_PX}px`,
    )
    assert.equal(section.style.height, '')
  } finally {
    dom.window.close()
  }
})

test('a zero-height runtime override keeps an empty pinned boundary at zero', () => {
  assert.deepEqual(resolveSidebarPinnedGroupGeometry({
    model: { heightPx: 484, rowsLength: 15 },
    runtimeHeightPx: 0,
  }), {
    boundaryTop: 0,
    heightPx: 0,
    rowsLength: 0,
  })
})
