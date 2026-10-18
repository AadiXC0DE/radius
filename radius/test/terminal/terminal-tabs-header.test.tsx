// @vitest-environment jsdom
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { TerminalTabsHeader } from '../../src/renderer/features/terminal/terminal-tabs-header'

vi.mock('@renderer/components/native-tooltip', () => ({ default: ({ children }: { children: React.ReactNode }) => children }))
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('handles denied settings, follows changes, and ignores an older settings response', async () => {
  const container = document.createElement('div'); document.body.append(container)
  const root = createRoot(container)
  let changed = () => {}
  let finishOld: (value: unknown) => void = () => {}
  const get = vi.fn().mockRejectedValueOnce(new Error('MISSING_CAPABILITY'))
  const unsubscribe = vi.fn()
  const previous = window.browserShell
  window.browserShell = { projectSettings: { get, onChanged: (callback: () => void) => { changed = callback; return unsubscribe } } } as unknown as Window['browserShell']
  const noop = () => {}
  const response = (name: string) => ({ success: true, snapshot: { effective: { scripts: { runScripts: [{ id: name, name }] } } } })
  try {
    await act(async () => { root.render(<TerminalTabsHeader
      showSplitButton={false} showFullscreenButton={false} showMinimizeButton={false}
      activeInstanceId="terminal" canStartTerminal layoutGroupId="test" title="Terminal"
      projectPath="/project" onRunProjectScript={noop} tabs={[]} tabOrderKey="" tabDragVisual={null}
      onCloseTerminalTab={noop} onFullscreenTerminal={noop} onMinimizeTerminal={noop}
      onNewTerminal={noop} onOpenTerminalInSplit={noop} onSelectTerminal={noop}
      onTabPointerCancel={noop} onTabPointerDown={noop} onTabPointerMove={noop}
      onTabPointerUp={noop} setTabElementRef={noop}
    />) })
    expect(container.querySelector('select')).toBeNull()
    get.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve }))
    await act(async () => { changed() })
    get.mockResolvedValueOnce(response('New script'))
    await act(async () => { changed() })
    expect(container.querySelector('select')?.textContent).toContain('New script')
    await act(async () => { finishOld(response('Stale script')) })
    expect(container.querySelector('select')?.textContent).not.toContain('Stale script')
    await act(async () => { root.unmount() })
    expect(unsubscribe).toHaveBeenCalledOnce()
  } finally { window.browserShell = previous; container.remove() }
})
