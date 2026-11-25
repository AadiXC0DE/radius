import { SubagentStore } from '../../../src/main/lib/chat/subagent-store.ts'
if (process.argv[3] === 'context') {
  new SubagentStore(process.argv[2]).writeCodexContext('chat', { parentThreadId: 'parent', cwd: '/tmp', homePath: '/tmp/from-native-worker', configMode: 'user', remote: false })
  process.send?.('context-published', () => process.exit(0))
} else {
let release: (() => void) | undefined
process.on('message', message => {
  if (message === 'start') {
    try { release = new SubagentStore(process.argv[2]).acquireConversation('chat'); process.send?.(true) }
    catch { process.send?.(false) }
  } else if (message === 'release') { release?.(); process.exit(0) }
})
process.send?.('ready')
}
