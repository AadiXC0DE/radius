// @vitest-environment jsdom
// Capability policy plus preservation controls. No product implementation mocked.
import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { VisualizationHost } from '@inspector/chat-core/visualization'
import VisualizationPreview from '../VisualizationPreview'
import { ToolHostProvider } from '../../tools/ToolHostContext'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
class Port {
  onmessage: ((event: { data: unknown }) => void) | null = null
  postMessage = vi.fn(); start = vi.fn(); close = vi.fn()
}
class Channel {
  static instances: Channel[] = []
  port1 = new Port(); port2 = new Port()
  constructor() { Channel.instances.push(this) }
}
const groups = [{ id: 'appearance', label: 'Appearance', visible: true, controls: [
  { id: 'spacing', label: 'Spacing', kind: 'slider', min: 0, max: 40, step: 1, value: 16, initial: 16 },
] }]
const annotations = [{ label: 'Summary', selector: '#summary', variant: '', note: 'Retain this saved feedback.' }]
let container: HTMLDivElement, root: Root, host: VisualizationHost
const dialogDescriptors = new Map(['show', 'showModal', 'close'].map(name => [name, Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name)]))
const button = (label: string) => [...container.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent === label)
const send = async (data: unknown, port = Channel.instances.at(-1)!.port1) => act(async () => port.onmessage?.({ data }))
const emitGroups = async (value: unknown) => send({ type: 'design-controls', groups: value })
const click = async (label: string) => { expect(button(label)).toBeDefined(); await act(async () => button(label)!.click()) }
async function mount(notes: unknown[] = [], sourceId = 'source') {
  host.load = vi.fn(async () => ({ artifactId: 'fixture', html: '<p id="summary">Sample</p>', widgetState: null, designState: { annotations: notes } }))
  await act(async () => root.render(<ToolHostProvider value={{ visualization: host, isGlobalStreaming: false, pendingMcpToolCalls: [], approvalMode: 'run_everything' }}>
    <VisualizationPreview reference={{ path: '/fixture/sample.html', title: 'Sample' }} sourceId={sourceId} isStreaming={false} />
  </ToolHostProvider>))
  expect(container.querySelector('iframe')).not.toBeNull()
  await act(async () => container.querySelector('iframe')!.dispatchEvent(new Event('load')))
  await send({ type: 'ready' })
}
beforeEach(() => {
  Channel.instances = []; vi.stubGlobal('MessageChannel', Channel); vi.stubGlobal('IntersectionObserver', undefined)
  for (const name of dialogDescriptors.keys()) Object.defineProperty(HTMLDialogElement.prototype, name, {
    configurable: true, value: function (this: HTMLDialogElement) { this.open = name !== 'close' },
  })
  container = document.createElement('div'); document.body.append(container); root = createRoot(container)
  host = { conversationId: 'conversation', load: vi.fn(), saveWidgetState: vi.fn(), saveDesignState: vi.fn(async () => {}), openExternal: vi.fn(), sendFollowUp: vi.fn() }
})
afterEach(() => {
  act(() => root?.unmount()); container?.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals()
  for (const [name, descriptor] of dialogDescriptors) {
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor)
    else Reflect.deleteProperty(HTMLDialogElement.prototype, name)
  }
})

it.each([
  ['none', []], ['empty group', [{ ...groups[0], controls: [] }]],
  ['hidden group', [{ ...groups[0], visible: false }]],
  ['invalid control', [{ ...groups[0], controls: [{ ...groups[0].controls[0], step: 0 }] }]],
] as const)('C2: %s offers Feedback with fresh annotation access; Expand stays available', async (_name, value) => {
  await mount(); await emitGroups(value)
  expect(button('Expand')).toBeDefined()
  expect(button('Design controls')).toBeUndefined()
  expect(button('Feedback')?.disabled).toBe(false)
  await click('Feedback')
  expect(button('Annotate')).toBeDefined()
  expect(button('View original')).toBeUndefined()
  expect(button('Reset changes')).toBeUndefined()
  expect(container.querySelector('fieldset')).toBeNull()
  expect(container.querySelector('.radius-viz-design')?.getAttribute('aria-label')).toBe('Visualization feedback')
  await click('Annotate')
  expect(Channel.instances.at(-1)!.port1.postMessage).toHaveBeenCalledWith({ type: 'annotate', enabled: true })
})
it('C2 positive control: validated controls render, save changes, and retain the iframe across Expand', async () => {
  await mount(); await emitGroups(groups)
  const frame = container.querySelector('iframe')
  await click('Design controls')
  expect(container.querySelector('input[type=range]')).not.toBeNull()
  await emitGroups([{ ...groups[0], controls: [{ id: 'enabled', label: 'Enabled', kind: 'toggle', value: false, initial: false }] }])
  await act(async () => container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click())
  expect(host.saveDesignState).toHaveBeenCalledWith('fixture', { values: { enabled: true }, annotations: [] })
  await click('Expand'); expect(container.querySelector('iframe')).toBe(frame)
  await click('Collapse'); expect(container.querySelector('iframe')).toBe(frame)
})
it('C2: capability removal keeps empty Feedback open for new annotations without replacing the iframe', async () => {
  await mount(); await emitGroups(groups); await click('Design controls')
  const frame = container.querySelector('iframe')
  await emitGroups([])
  expect(button('Design controls')).toBeUndefined()
  expect(button('Feedback')?.getAttribute('aria-expanded')).toBe('true')
  expect(container.querySelector('.radius-viz-design')).not.toBeNull()
  expect(button('Annotate')).toBeDefined()
  expect(button('View original')).toBeUndefined()
  expect(button('Reset changes')).toBeUndefined()
  expect(container.querySelector('input[type=range]')).toBeNull()
  expect(container.querySelector('iframe')).toBe(frame)
})
it('C2: losing controls exits original preview without disabling feedback or returning controls', async () => {
  await mount(); await emitGroups(groups); await click('Design controls'); await click('View original')
  expect(button('Send feedback…')?.disabled).toBe(true)
  await emitGroups([])
  expect(button('Send feedback…')?.disabled).toBe(false)
  expect(Channel.instances.at(-1)!.port1.postMessage).toHaveBeenCalledWith({ type: 'design-preview', original: false })
  await emitGroups(groups)
  expect(container.querySelector('fieldset')?.disabled).toBe(false)
  expect(button('View original')?.getAttribute('aria-pressed')).toBe('false')
})
it('C2: iframe reload invalidates controls until the new bridge declares them', async () => {
  await mount(); await emitGroups(groups)
  const oldPort = Channel.instances.at(-1)!.port1
  await act(async () => container.querySelector('iframe')!.dispatchEvent(new Event('load')))
  await send({ type: 'design-controls', groups }, oldPort) // stale port must not restore eligibility
  expect(button('Feedback')?.disabled).toBe(true)
  await send({ type: 'ready' })
  expect(button('Design controls')).toBeUndefined()
  expect(button('Feedback')?.disabled).toBe(false)
  await emitGroups(groups); expect(button('Design controls')?.disabled).toBe(false)
})
it('C2: saved annotations without controls remain accessible as Feedback, not Design controls', async () => {
  await mount(annotations); await emitGroups([])
  expect(button('Design controls')).toBeUndefined()
  const feedback = button('Feedback')!
  expect(feedback).toBeDefined(); expect(feedback.disabled).toBe(false); expect(feedback.tabIndex).toBe(0)
  feedback.focus(); expect(document.activeElement).toBe(feedback)
  await click('Feedback')
  const textarea = container.querySelector<HTMLTextAreaElement>('textarea')!
  expect(textarea.value).toBe(annotations[0].note); expect(textarea.getAttribute('aria-label')).toBe('Feedback for Summary')
  textarea.focus(); expect(document.activeElement).toBe(textarea)
  expect(button('View original')).toBeUndefined(); expect(button('Reset changes')).toBeUndefined()
  await click('Send feedback…'); expect(container.querySelector('.radius-viz-confirm')?.textContent).toContain(annotations[0].note)
  expect(host.sendFollowUp).not.toHaveBeenCalled()
  await click('Cancel'); expect(host.sendFollowUp).not.toHaveBeenCalled()
  await mount(annotations, 'remounted-source'); await emitGroups([]); await click('Feedback')
  expect(container.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe(annotations[0].note)
})
it('C2 preservation control: saved notes remain focusable, confirmable, and removable after controls disappear', async () => {
  await mount(annotations); await emitGroups(groups); await click('Design controls')
  await emitGroups([])
  const textarea = container.querySelector<HTMLTextAreaElement>('textarea')!
  expect(textarea.value).toBe(annotations[0].note)
  expect(textarea.tabIndex).toBe(0); textarea.focus(); expect(document.activeElement).toBe(textarea)
  await click('Send feedback…')
  expect(container.querySelector('.radius-viz-confirm')?.textContent).toContain(annotations[0].note)
  expect(host.sendFollowUp).not.toHaveBeenCalled(); await click('Cancel')
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Remove feedback for Summary"]')!.click())
  expect(host.saveDesignState).toHaveBeenCalledWith('fixture', { values: {}, annotations: [] })
  await mount(annotations, 'saved-note-remount'); await emitGroups([])
  await click(button('Feedback') ? 'Feedback' : 'Design controls')
  expect(container.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe(annotations[0].note)
})
it('C2 control: source change discards old controls and closes the previous bridge', async () => {
  await mount(); await emitGroups(groups)
  const oldPort = Channel.instances.at(-1)!.port1
  await mount([], 'other-source'); await emitGroups([])
  expect(oldPort.close).toHaveBeenCalled()
  await send({ type: 'design-controls', groups }, oldPort)
  expect(button('Design controls')).toBeUndefined()
  expect(button('Feedback')?.disabled).toBe(false)
})

it('C2 baseline preservation: a generic artifact with zero notes can create, edit, save, and confirm fresh feedback', async () => {
  await mount(); await emitGroups([])
  // This characterization intentionally accepts the old label. The policy tests
  // above separately require Feedback, so a cosmetic failure cannot hide a loss
  // of the existing annotation capability.
  await click(button('Feedback') ? 'Feedback' : 'Design controls')
  const port = Channel.instances.at(-1)!.port1
  await click('Annotate')
  expect(port.postMessage).toHaveBeenCalledWith({ type: 'annotate', enabled: true })
  expect(button('Annotate')?.getAttribute('aria-pressed')).toBe('true')
  // Exercise the real preview at the bridge message boundary. jsdom does not
  // establish a trusted iframe click; that remains separate runtime evidence.
  await send({ type: 'annotation', label: 'Sample', selector: '#summary', variant: '' })
  const note = { label: 'Sample', selector: '#summary', variant: '', note: '' }
  expect(host.saveDesignState).toHaveBeenCalledWith('fixture', { values: {}, annotations: [note] })
  expect(port.postMessage).toHaveBeenCalledWith({ type: 'annotate', enabled: false })
  expect(button('Annotate')?.getAttribute('aria-pressed')).toBe('false')
  const textarea = container.querySelector<HTMLTextAreaElement>('textarea')!
  expect(textarea.getAttribute('aria-label')).toBe('Feedback for Sample')
  textarea.focus(); expect(document.activeElement).toBe(textarea)
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Make the summary clearer.')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const saved = { ...note, note: 'Make the summary clearer.' }
  expect(host.saveDesignState).toHaveBeenLastCalledWith('fixture', { values: {}, annotations: [saved] })
  await click('Send feedback…')
  expect(container.querySelector('.radius-viz-confirm')?.textContent).toContain(saved.note)
  expect(host.sendFollowUp).not.toHaveBeenCalled()
  await click('Cancel'); expect(host.sendFollowUp).not.toHaveBeenCalled()
  await click('Send feedback…'); await click('Send to chat')
  expect(host.sendFollowUp).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(saved.note))
  await mount([saved], 'fresh-note-remount'); await emitGroups([])
  await click(button('Feedback') ? 'Feedback' : 'Design controls')
  expect(container.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe(saved.note)
})

it.each(['source', 'conversation'] as const)('C2 baseline preservation: %s changes reject late annotations from the old bridge', async boundary => {
  await mount(); await emitGroups([])
  const oldPort = Channel.instances.at(-1)!.port1
  if (boundary === 'conversation') host = { ...host, conversationId: 'other-conversation' }
  await mount([], boundary === 'source' ? 'other-source' : 'source')
  expect(oldPort.close).toHaveBeenCalled()
  await send({ type: 'annotation', label: 'Stale', selector: '#stale', variant: '' }, oldPort)
  expect(host.saveDesignState).not.toHaveBeenCalled()
  expect(container.querySelector('textarea')).toBeNull()
  await send({ type: 'annotation', label: 'Current', selector: '#current', variant: '' })
  expect(host.saveDesignState).toHaveBeenCalledExactlyOnceWith('fixture', {
    values: {}, annotations: [{ label: 'Current', selector: '#current', variant: '', note: '' }],
  })
})
