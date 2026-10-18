import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { parseAsyncQuestionReplies, serializeAsyncQuestionReplies } from '../../src/shared/chat/async-question-replies.ts'
import type { BrowserShellChatTurnSteerRequest, BrowserShellChatTurnSteerResponse } from '../../src/shared/chat/contracts.ts'
import { projectChatTurnForViewport } from '../../src/main/lib/chat/chat-turn-viewport-projection.ts'
import * as canonicalModule from '../../../packages/chat-core/src/agent/canonical-radius-events.ts'

// Exercise the production service method without starting Electron or providers.
const source = ts.createSourceFile('chat-turn-service.ts', readFileSync(new URL(
  '../../src/main/lib/chat/chat-turn-service.ts', import.meta.url,
), 'utf8'), ts.ScriptTarget.Latest, true)
const service = source.statements.find((node): node is ts.ClassDeclaration =>
  ts.isClassDeclaration(node) && node.name?.text === 'ChatTurnService')!
const method = service.members.find((node) => node.name?.getText(source) === 'steerTurn')!
const compiled = ts.transpileModule(`class Service { ${method.getText(source)} }; exports.Service = Service`, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const canonical = (canonicalModule as typeof canonicalModule & { default?: typeof canonicalModule }).default ?? canonicalModule

function fixture() {
  const notices: Record<string, unknown>[] = []
  let accept: (result: string | null) => void = () => {}
  const delivery = new Promise<string | null>((resolve) => { accept = resolve })
  const exports = {} as { Service: new () => {
    steerTurn(request: BrowserShellChatTurnSteerRequest): Promise<BrowserShellChatTurnSteerResponse>
  } }
  vm.runInNewContext(compiled, {
    exports, parseAsyncQuestionReplies,
    logChatSendDebug() {}, warnChatSendDebug() {},
    blockedWorkspaceActivity: () => false, isTurnSteerable: () => true,
    normalizeProviderImagesForPi: async () => ({ sourceTextParts: [], images: undefined }),
  })
  const active = { requestId: 'request', turnId: 'turn', cwd: '/test' }
  const instance = Object.assign(new exports.Service(), {
    activeByTurnId: new Map([['turn', active]]),
    dispatchSteerToHarness: () => delivery,
    appendServiceEvent: (_active: unknown, kind: string, payload: Record<string, unknown>) => {
      assert.equal(kind, 'system.notice')
      notices.push(payload)
    },
  })
  return { notices, accept, steer: (message: string) => instance.steerTurn({ turnId: 'turn', requestId: 'request', message }) }
}

const questionAnswer = serializeAsyncQuestionReplies([{ questionItemId: 'format', question: 'Format?', answer: 'Markdown' }])
for (const [name, message, steeringSource] of [
  ['ordinary message', 'Also include examples', 'user'],
  ['question answer', questionAnswer, 'question-answer'],
  ['malformed answer envelope', '<send_user_message_question_reply>[]</send_user_message_question_reply>', 'user'],
] as const) {
  test(`${name} is tagged only after acceptance and keeps its presentation after journal replay`, async () => {
    const f = fixture()
    const result = f.steer(message)
    await Promise.resolve()
    assert.equal(f.notices.length, 0)
    f.accept(null)
    assert.equal((await result).ok, true)
    assert.equal(f.notices.length, 1)
    assert.equal(f.notices[0].message, 'Steered conversation')
    assert.equal((f.notices[0].details as Record<string, unknown>).steeringSource, steeringSource)
    const event = canonical.createCanonicalRadiusAgentEvent({
      conversationId: 'chat', turnId: 'turn', runId: 'run', source: 'codex-bridge', seq: 1,
      kind: 'system.notice', payload: f.notices[0], createdAt: 1,
    })
    const projection = projectChatTurnForViewport(0, JSON.parse(JSON.stringify([event])))
    const notice = projection.agentRuns.flatMap((run) => run.items).find((item) => item.kind === 'system')
    assert.equal(notice?.details?.steeringSource, steeringSource)
    const work = projection.renderManifest.workBlocks[0]
    assert.equal(work.pinnedStatusBlocks.length, steeringSource === 'question-answer' ? 0 : 1)
    assert.equal(work.segments[0].kind, 'steering')
  })
}

test('rejected question answers and ordinary steers leave no confirmation marker', async () => {
  for (const message of [questionAnswer, 'Ordinary steer']) {
    const f = fixture()
    const result = f.steer(message)
    f.accept('turn ended')
    assert.equal((await result).ok, false)
    assert.equal(f.notices.length, 0)
  }
})
