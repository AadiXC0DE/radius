import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { parseAsyncQuestionReplies } from '../../src/shared/chat/async-question-replies'
import type { BrowserShellChatTurnSteerRequest, BrowserShellChatTurnSteerResponse } from '../../src/shared/chat/contracts'
import { prepareSteerFileAttachments } from '../../src/main/lib/chat/steer-file-attachments'

// Run the actual service methods, isolating Electron startup and the provider.
const source = ts.createSourceFile('chat-turn-service.ts', readFileSync(new URL(
  '../../src/main/lib/chat/chat-turn-service.ts', import.meta.url,
), 'utf8'), ts.ScriptTarget.Latest, true)
const service = source.statements.find((node): node is ts.ClassDeclaration =>
  ts.isClassDeclaration(node) && node.name?.text === 'ChatTurnService')!
const members = ['steerAttempts', 'steerTurn', 'deliverSteer'].map(name =>
  service.members.find(node => node.name?.getText(source) === name)!.getText(source))
const steerable = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'isTurnSteerable')!
const compiled = ts.transpileModule(`${steerable.getText(source)}
  class Service { ${members.join('\n')} }; exports.Service = Service`, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

export function steerServiceFixture(options: {
  prepare?: typeof prepareSteerFileAttachments
  dispatch?: () => Promise<string | null>
} = {}) {
  const notices: Record<string, unknown>[] = []
  const deliveries: { message: string; images: BrowserShellChatTurnSteerRequest['images'] }[] = []
  const exports = {} as { Service: new () => {
    steerTurn(request: BrowserShellChatTurnSteerRequest): Promise<BrowserShellChatTurnSteerResponse>
  } }
  vm.runInNewContext(compiled, {
    exports, Error, parseAsyncQuestionReplies,
    logChatSendDebug() {}, warnChatSendDebug() {},
    blockedWorkspaceActivity: () => false,
    prepareSteerFileAttachments: options.prepare ?? prepareSteerFileAttachments,
    normalizeProviderImagesForPi: async (images: BrowserShellChatTurnSteerRequest['images']) => ({ sourceTextParts: [], images }),
  })
  const active = { requestId: 'request', turnId: 'turn', cwd: '/test', phase: 'running' }
  const activeByTurnId = new Map([['turn', active]])
  const instance = Object.assign(new exports.Service(), {
    activeByTurnId,
    dispatchSteerToHarness: async (_active: unknown, message: string, images: BrowserShellChatTurnSteerRequest['images']) => {
      deliveries.push({ message, images })
      return options.dispatch ? options.dispatch() : null
    },
    appendServiceEvent: (_active: unknown, _kind: string, payload: Record<string, unknown>) => notices.push(payload),
  })
  return { active, activeByTurnId, notices, deliveries,
    steer: (request: Partial<BrowserShellChatTurnSteerRequest> = {}) => instance.steerTurn({
      turnId: 'turn', requestId: 'request', message: 'Read these attachments', ...request,
    }),
  }
}
