// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { TaskToolPresentation } from '../Task/Presentation'
import { TodosToolPresentation } from '../Todos/Presentation'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

describe('tool card toggles', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
  })

  function render(element: React.ReactElement) {
    act(() => {
      root.render(element)
    })
  }

  function getButton(name: string): HTMLButtonElement {
    const button = Array.from(container.querySelectorAll('button')).find(
      (candidate) => (candidate.getAttribute('aria-label') ?? candidate.textContent?.trim()) === name,
    )
    if (!button) throw new Error(`No button named "${name}"`)
    return button
  }

  function click(element: HTMLElement) {
    act(() => {
      element.click()
    })
  }

  it('lets a Task card be expanded without hovering it first', () => {
    render(
      <TaskToolPresentation
        description="Survey the repo"
        active={false}
        wasCancelled={false}
        activityText="Done"
        contentHistory={[{ type: 'text', content: 'Found three packages.' }]}
      />,
    )

    const toggle = getButton('Expand task')
    expect(toggle.type).toBe('button')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')

    toggle.focus()
    expect(document.activeElement).toBe(toggle)

    click(toggle)
    expect(getButton('Collapse task').getAttribute('aria-expanded')).toBe('true')
    expect(container.textContent).toContain('Found three packages.')

    click(getButton('Collapse task'))
    expect(getButton('Expand task').getAttribute('aria-expanded')).toBe('false')
    expect(container.textContent).not.toContain('Found three packages.')
  })

  it('exposes the Todos header row as a toggle button', () => {
    render(
      <TodosToolPresentation
        active={false}
        globalIsStreaming={false}
        todos={[
          { id: '1', content: 'Write the fix', status: 'in_progress' },
          { id: '2', content: 'Add a test', status: 'pending' },
        ]}
      />,
    )

    const toggle = getButton('2 todos · Write the fix')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(container.textContent).not.toContain('Add a test')

    click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(container.textContent).toContain('Add a test')
  })
})
