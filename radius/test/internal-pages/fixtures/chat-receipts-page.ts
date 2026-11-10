import { FirstChatSubmit } from '../../../src/renderer/internal-pages/chat/first-chat-submit'
import { ChatCommandResultWaiter } from '../../../src/renderer/internal-pages/chat/chat-command-result-waiter'
import { setChatDeliveryReporter } from '../../../src/shared/observability/chat-delivery-diagnostics'
import type { ChatPageCommandResult } from '../../../src/shared/internal-pages/contracts/chat'
import type { NewtabStartChatResult } from '../../../src/shared/internal-pages/newtab-commands'
import type {} from '../../../src/renderer/lib/internal-pages/types'

const bridge = window.contentViewPage!
const outbox = new FirstChatSubmit(100, 1_500)
const waiter = new ChatCommandResultWaiter(1_500)
const state = { received: [] as Array<{ channel: string; sequence?: number }>,
  first: 'idle', question: 'idle', edited: 'idle', events: [] as string[] }
setChatDeliveryReporter(stage => state.events.push(stage))
for (const channel of new Set([...bridge.info.allowedEmbedderChannels,
  'newtab:start-chat-result', 'chat:command-result', 'chat:visibility-state', 'fixture:forbidden'])) {
  bridge.onMessage(channel, (payload: unknown) => {
    const fixture = payload as { sequence?: number; active?: boolean; confirmedIds?: string[] }
    state.received.push({ channel, sequence: fixture?.sequence })
    if (channel === 'newtab:start-chat-result') outbox.settle(payload as NewtabStartChatResult)
    if (channel === 'chat:command-result') waiter.settle(payload as ChatPageCommandResult)
    if (channel === 'chat:visibility-state' && fixture.active) outbox.finishStarting()
    if (channel === 'chat:snapshot' && fixture.confirmedIds) {
      outbox.reconcile(new Set(fixture.confirmedIds), 'fixture-chat', 1)
      waiter.reconcile(new Set(fixture.confirmedIds), 'fixture-chat')
    }
  })
}
Object.assign(window, { fixture: {
  state,
  sendAll() {
    for (const channel of [...bridge.info.allowedPageChannels, 'fixture:forbidden']) {
      bridge.postMessage(channel, { fixture: true })
    }
    bridge.postMessage('radius-api:ready-request', { barrier: true })
  },
  startFirst() {
    state.first = 'pending'
    void outbox.submit({ clientMessageId: 'first', prompt: 'synthetic fixture' }, payload =>
      bridge.postMessage('newtab:start-chat', payload)).then(result => {
      state.first = result.ok ? 'accepted' : 'failed'
    })
  },
  startCommand(kind: 'question' | 'edited') {
    state[kind] = 'pending'
    void waiter.wait(kind, { operation: kind === 'question' ? 'question-answer' : 'resubmit',
      conversationId: 'fixture-chat' }).then(result => {
      state[kind] = result.ok ? 'accepted' : 'failed'
    })
  },
  status() { return { ...state, starting: outbox.getIsStarting(), pending: outbox.pendingClientMessageId ?? null } },
} })
