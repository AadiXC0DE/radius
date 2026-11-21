// @vitest-environment jsdom
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import pageSource from '../../src/renderer/internal-pages/chat/main.tsx?raw'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'
import type { ChatMessage } from '@inspector/contracts'
import { ChatScrollableTranscript } from '../../../packages/chat-ui/src/shells/ChatScrollableTranscript'
import { QueuedMessagesPanel } from '../../../packages/chat-ui/src/composer/QueuedMessagesPanel'
import type { ChatInputQueueFeature } from '../../../packages/chat-ui/src/composer/composerTypes'
import { buildUserMessageEntryRecords } from '../../src/renderer/features/chat/components/chat-surface.helpers'
import { getConfirmedUserMessageIds, isPendingUserMessageConfirmed, type PendingUserMessage } from '../../src/renderer/internal-pages/chat/pending-user-message-reconciliation'
import type { ChatPageQueuedMessageSnapshot } from '../../src/shared/internal-pages/contracts/chat'

vi.mock('@lobehub/icons', () => ({ Claude: () => null }))

// Exercise the page's actual queue projection and click handler without booting
// its native window, workspace/terminal services, or first-chat initialization.
const source = ts.createSourceFile('main.tsx', pageSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const page = source.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === 'ChatInternalPage')!
const queue = page.body!.statements.flatMap(node => ts.isVariableStatement(node) ? [...node.declarationList.declarations] : [])
  .find(node => node.name.getText(source) === 'queueFeature')!
const factory = (queue.initializer as ts.CallExpression).arguments[0] as ts.ArrowFunction
const branch = (factory.body as ts.Block).statements[0] as ts.IfStatement
const projection = (branch.thenStatement as ts.Block).statements.find(ts.isReturnStatement)!.expression as ts.ObjectLiteralExpression
const fields = projection.properties.filter(node => node.name && ['messages', 'onSteer'].includes(node.name.getText(source)))
const pendingEntry = source.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === 'pendingMessageToEntry')!
const compiled = ts.transpileModule(`
export function queueProjection({ hostQueuedMessages, pendingUserMessages, setPendingUserMessages, isStreaming, canSteerActiveTurn, resolvedChatId, snapshot, postChatCommand }) {
  return { ${fields.map(node => node.getText(source)).join(',')} }
}
export ${pendingEntry.getText(source)}
`, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
const production = {} as {
  queueProjection: (bindings: Record<string, unknown>) => ChatInputQueueFeature
  pendingMessageToEntry: (message: PendingUserMessage, index: number, baseMessageIndex: number, baseTurnIndex: number) => ReturnType<typeof buildUserMessageEntryRecords>[number]['entry']
}
new Function('exports', compiled)(production)

it.each(['accepted', 'rejected'])('clicking Steer immediately replaces the queue chip and reconciles when %s', async result => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('requestAnimationFrame', () => 0)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const postChatCommand = vi.fn()
  let reject = () => {}
  const queued: ChatPageQueuedMessageSnapshot = { id: 'queued', text: 'Use the new approach', inputText: 'Use the new approach', html: '', imageAttachments: [], quoteAttachments: [] }
  const initial: ChatMessage = { id: 'original', role: 'user', parts: [{ type: 'text', text: 'Initial message' }] }
  function Harness({ messages, queue }: { messages: ChatMessage[]; queue: ChatPageQueuedMessageSnapshot[] }) {
    const [pending, setPending] = React.useState<PendingUserMessage[]>([])
    reject = () => setPending(current => current.filter(message => message.clientMessageId !== 'queue-steer-queued'))
    const confirmedIds = getConfirmedUserMessageIds(messages)
    React.useEffect(() => {
      setPending(current => current.filter(message => !isPendingUserMessageConfirmed(message, confirmedIds)))
    }, [messages]) // Same host-snapshot reconciliation as the page.
    const entries = buildUserMessageEntryRecords(messages).map(record => record.entry)
    const visible = [...entries, ...pending.filter(message => !isPendingUserMessageConfirmed(message, confirmedIds))
      .map((message, index) => production.pendingMessageToEntry(message, index, messages.length, entries.length))]
    const queueFeature = production.queueProjection({
      hostQueuedMessages: queue, pendingUserMessages: pending, setPendingUserMessages: setPending,
      isStreaming: true, canSteerActiveTurn: true, resolvedChatId: 'chat',
      snapshot: { session: { activeTurnId: null, activeTurnIndex: null } }, postChatCommand,
    })
    return <>
      <ChatScrollableTranscript userMessageEntries={visible} agentRunEntries={[]}
        renderUserMessage={entry => <p data-user={entry.key}>{entry.text}</p>}
        renderAgentItem={() => null} isStreaming suppressEmptyState containOffscreenTurnGroups={false} />
      <QueuedMessagesPanel queueFeature={queueFeature} />
    </>
  }
  try {
    await act(async () => root.render(<Harness messages={[initial]} queue={[queued]} />))
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Steer with queued message"]')!.click())
    // No host reply or native turn ID exists yet.
    expect(postChatCommand).toHaveBeenCalledExactlyOnceWith({ type: 'queue-steer', chatId: 'chat', queuedMessageId: 'queued' })
    expect(container.querySelector('[data-chat-queued-message]')).toBeNull()
    expect(container.querySelectorAll('[data-user="queue-steer-queued"]')).toHaveLength(1)
    expect(container.querySelector('[data-chat-steer-intent]')?.textContent).toBe('Steer')
    if (result === 'accepted') {
      const steer: ChatMessage = { id: 'confirmed', role: 'user', parts: [{ type: 'text', text: queued.text }], metadata: { clientMessageId: 'queue-steer-queued', delivery: 'steer' } }
      await act(async () => root.render(<Harness messages={[initial, steer]} queue={[]} />))
      expect(container.querySelectorAll('[data-user="queue-steer-queued"]')).toHaveLength(1)
      expect(container.querySelector('[data-chat-queued-message]')).toBeNull()
    } else {
      await act(async () => reject())
      expect(container.querySelector('[data-user="queue-steer-queued"]')).toBeNull()
      expect(container.querySelector('[data-chat-queued-message]')?.textContent).toContain(queued.text)
    }
  } finally {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  }
})
