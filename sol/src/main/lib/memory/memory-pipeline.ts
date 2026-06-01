import { openAgentChatDatabase } from '../chat/chat-sqlite.ts'
import {
  SOL_MEMORY_ENABLED,
  solMemoryRoot,
} from './memory-config.ts'
import { SolMemoryStore } from './memory-sqlite.ts'
import {
  readSolOpenAICodexCredential,
  runSolMemoryStageOne,
} from './memory-stage-one.ts'
import { runSolMemoryStageTwo } from './memory-stage-two.ts'

let running = false

function hasMemoryCredential(): boolean {
  return readSolOpenAICodexCredential() !== null
}

async function runSolMemoryPipeline(options: { currentThreadId?: string | null } = {}): Promise<void> {
  if (!SOL_MEMORY_ENABLED) return
  if (running) return
  if (!hasMemoryCredential()) return

  running = true
  try {
    const db = openAgentChatDatabase()
    const store = new SolMemoryStore(db)
    await runSolMemoryStageOne(store, {
      currentThreadId: options.currentThreadId ?? null,
    })
    await runSolMemoryStageTwo(store, solMemoryRoot())
  } catch (error) {
    console.warn('[sol-memory] background pipeline failed:', error instanceof Error ? error.message : String(error))
  } finally {
    running = false
  }
}

export function startSolMemoryStartupTask(options: {
  currentThreadId?: string | null
} = {}): void {
  if (!SOL_MEMORY_ENABLED) return
  setImmediate(() => {
    void runSolMemoryPipeline({ currentThreadId: options.currentThreadId ?? null })
  })
}
