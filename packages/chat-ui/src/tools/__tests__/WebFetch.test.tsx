// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ToolItem } from '@inspector/chat-core'
import { WebFetchTool } from '../WebFetch/Container'
import { ToolHostProvider, useToolHostContext } from '../ToolHostContext'
import { shimmerTextStyles } from '../../styles/shimmerStyles'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// These guard lifecycle content only. jsdom does not measure browser layout;
// clipping must additionally be reproduced and checked in the packaged app.
const url = 'https://a-deliberately-long-public-documentation-host.example.org/reference'
const domain = new URL(url).hostname
const item = (status: ToolItem['status']): ToolItem => ({
  kind: 'tool', key: 'fetch', runId: 'run', callId: 'fetch', toolName: 'WebFetch',
  status, label: 'Fetching page',
})

function Host({ streaming, children }: { streaming: boolean; children: React.ReactNode }) {
  const defaults = useToolHostContext()
  return <ToolHostProvider value={{ ...defaults, isGlobalStreaming: streaming, shimmerStyle: shimmerTextStyles }}>
    {children}
  </ToolHostProvider>
}

describe.each(['light', 'dark'])('WebFetch content in %s theme', (theme) => {
  let container: HTMLDivElement
  let root: Root
  beforeEach(() => {
    container = document.createElement('div')
    container.className = theme
    document.body.appendChild(container)
    root = createRoot(container)
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
  })

  async function render(status: ToolItem['status'], streaming: boolean, result?: unknown) {
    await act(async () => root.render(<Host streaming={streaming}>
      <WebFetchTool item={item(status)} payload={{ args: { url, prompt: 'Read the public heading.' }, result }} />
    </Host>))
  }

  it('keeps the loading label and full domain in the DOM during streaming', async () => {
    await render('streaming', true)
    expect(container.querySelector('header')?.textContent).toBe(`Fetching${domain}`)
    expect(container.querySelector('footer')).toBeNull()
    expect(container.querySelector('a')).toBeNull()
    expect(container.querySelector('header .animate-spin')).not.toBeNull()
  })

  it('bounds the loading domain separately from the status label', async () => {
    await render('streaming', true)
    const target = container.querySelector(`[title="${domain}"]`)
    expect(target).not.toBeNull()
    expect(target?.classList.contains('truncate')).toBe(true)
    expect(target?.classList.contains('min-w-0')).toBe(true)
    expect(target?.parentElement?.classList.contains('flex')).toBe(true)
    expect(target?.parentElement?.classList.contains('min-w-0')).toBe(true)
    expect(target?.previousElementSibling?.classList.contains('shrink-0')).toBe(true)
  })

  it('replaces loading with the result, status, redirect, and link on completion', async () => {
    await render('streaming', true)
    const finalUrl = 'https://example.org/final'
    await render('completed', false, { success: { url, final_url: finalUrl, status_code: 200, response: 'Public heading' } })
    expect(container.querySelector('header')?.textContent).toContain(domain)
    expect(container.querySelector('header')?.textContent).toContain('200')
    expect(container.querySelector('a')?.getAttribute('href')).toBe(url)
    expect(container.querySelector('footer')?.textContent).toContain(`Redirected to ${finalUrl}`)
    expect(container.querySelector('footer')?.textContent).toContain('Fetched')
    expect(container.textContent).toContain('Public heading')
    expect(container.querySelector('.animate-spin')).toBeNull()
  })

  it('removes the spinner when the host turn stops before the row completes', async () => {
    await render('started', true)
    await render('started', false)
    expect(container.querySelector('.animate-spin')).toBeNull()
    expect(container.querySelector('header')?.textContent).not.toContain('Fetching')
    expect(container.textContent).toContain(domain)
  })

  it('replaces the loading card with the failure message without a success footer', async () => {
    await render('started', true)
    await render('completed', false, { error: { message: 'The public test URL could not be fetched.' } })
    expect(container.textContent).toContain('Failed to fetch')
    expect(container.textContent).toContain(domain)
    expect(container.textContent).toContain('The public test URL could not be fetched.')
    expect(container.querySelector('footer')).toBeNull()
    expect(container.querySelector('.animate-spin')).toBeNull()
  })
})
