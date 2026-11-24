import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  CHAT_RUNTIME_PRESENTATION_MEMORY_LIMIT,
  readChatRuntimePresentation,
  rememberChatRuntimePresentation,
  type ChatRuntimePresentation,
} from '../../src/shared/chat/chat-runtime-presentation-memory.ts'

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  }
}

function runtime(model = 'claude-code/opus', modelLabel = 'Opus'): ChatRuntimePresentation {
  return {
    selection: {
      provider: 'claude-code',
      model,
      intelligenceLevel: 'high',
      speed: 'standard',
      agentExecutionMode: 'project',
      permissionMode: 'ask',
      chatMode: 'agent',
    },
    modelLabel,
    modelIcon: 'claude',
    intelligenceLabel: 'High',
    intelligenceBars: 3,
    intelligenceTotalBars: 4,
    showIntelligence: true,
    showSpeed: false,
  }
}

test('a chat reads back the runtime it last presented, and only its own', () => {
  const storage = memoryStorage()
  assert.equal(readChatRuntimePresentation(storage, 'chat-a'), null)

  assert.equal(rememberChatRuntimePresentation(storage, 'chat-a', runtime()), true)
  assert.equal(rememberChatRuntimePresentation(storage, 'chat-b', runtime('codex-bridge/gpt-6-astra', '6 Astra')), true)

  assert.deepEqual(readChatRuntimePresentation(storage, 'chat-a'), runtime())
  assert.equal(readChatRuntimePresentation(storage, 'chat-b')?.modelLabel, '6 Astra')
  assert.equal(readChatRuntimePresentation(storage, 'chat-c'), null)
  assert.equal(readChatRuntimePresentation(storage, null), null)
  assert.equal(readChatRuntimePresentation(null, 'chat-a'), null)
})

test('an unchanged runtime is not rewritten and a new pick replaces the old one', () => {
  const storage = memoryStorage()
  assert.equal(rememberChatRuntimePresentation(storage, 'chat-a', runtime()), true)
  assert.equal(rememberChatRuntimePresentation(storage, 'chat-a', runtime()), false)
  assert.equal(rememberChatRuntimePresentation(storage, 'chat-a', runtime('claude-code/sonnet', 'Sonnet')), true)
  assert.equal(readChatRuntimePresentation(storage, 'chat-a')?.selection.model, 'claude-code/sonnet')
})

test('a remembered runtime never carries the host selection revision', () => {
  const storage = memoryStorage()
  const withRevision = runtime()
  rememberChatRuntimePresentation(storage, 'chat-a', {
    ...withRevision,
    selection: { ...withRevision.selection, revision: 42 },
  })
  assert.equal('revision' in (readChatRuntimePresentation(storage, 'chat-a')?.selection ?? {}), false)
})

test('invalid or corrupt entries read as nothing remembered', () => {
  const storage = memoryStorage()
  assert.equal(
    rememberChatRuntimePresentation(storage, 'chat-a', { ...runtime(), modelLabel: '' }),
    false,
  )
  storage.setItem('radius:chat-runtime-presentation:v1:chat-b', '{not json')
  assert.equal(readChatRuntimePresentation(storage, 'chat-b'), null)
  storage.setItem('radius:chat-runtime-presentation:v1:chat-c', JSON.stringify({ modelLabel: 'Opus' }))
  assert.equal(readChatRuntimePresentation(storage, 'chat-c'), null)
})

test('the memory keeps the most recent chats and evicts the oldest', () => {
  const storage = memoryStorage()
  for (let index = 0; index < CHAT_RUNTIME_PRESENTATION_MEMORY_LIMIT + 5; index += 1) {
    rememberChatRuntimePresentation(storage, `chat-${index}`, runtime())
  }
  // Touching an old chat moves it to the fresh end before the next eviction.
  rememberChatRuntimePresentation(storage, 'chat-5', runtime('claude-code/sonnet', 'Sonnet'))
  rememberChatRuntimePresentation(storage, 'chat-new', runtime())

  assert.equal(readChatRuntimePresentation(storage, 'chat-0'), null)
  assert.equal(readChatRuntimePresentation(storage, 'chat-4'), null)
  assert.equal(readChatRuntimePresentation(storage, 'chat-6'), null)
  assert.equal(readChatRuntimePresentation(storage, 'chat-5')?.modelLabel, 'Sonnet')
  assert.equal(readChatRuntimePresentation(storage, 'chat-new')?.modelLabel, 'Opus')
  // One key per chat plus the index.
  assert.equal(storage.values.size, CHAT_RUNTIME_PRESENTATION_MEMORY_LIMIT + 1)
})

test('reopening a chat on the same runtime keeps it ahead of chats nobody opened since', () => {
  const storage = memoryStorage()
  rememberChatRuntimePresentation(storage, 'reopened-daily', runtime())
  for (let index = 0; index < CHAT_RUNTIME_PRESENTATION_MEMORY_LIMIT - 1; index += 1) {
    rememberChatRuntimePresentation(storage, `other-${index}`, runtime())
  }
  // Opened again with nothing changed: no new value, but it is the newest again.
  assert.equal(rememberChatRuntimePresentation(storage, 'reopened-daily', runtime()), false)
  rememberChatRuntimePresentation(storage, 'one-more', runtime())

  assert.equal(readChatRuntimePresentation(storage, 'reopened-daily')?.modelLabel, 'Opus')
  assert.equal(readChatRuntimePresentation(storage, 'other-0'), null, 'the least recently used chat is the one evicted')
  assert.equal(readChatRuntimePresentation(storage, 'other-1')?.modelLabel, 'Opus')

  // The newest chat reopened again writes nothing at all.
  const writes: string[] = []
  const counting = { ...storage, setItem: (key: string, value: string) => { writes.push(key); storage.setItem(key, value) } }
  assert.equal(rememberChatRuntimePresentation(counting, 'one-more', runtime()), false)
  assert.deepEqual(writes, [])
})

test('storage failures never throw into the boot path', () => {
  const failing = {
    getItem: () => { throw new Error('denied') },
    setItem: () => { throw new Error('denied') },
  }
  assert.equal(readChatRuntimePresentation(failing, 'chat-a'), null)
  assert.equal(rememberChatRuntimePresentation(failing, 'chat-a', runtime()), false)
})

test('the chat page paints and keeps a restored chat on its remembered runtime', () => {
  const read = (path: string) => readFileSync(new URL(`../../src/renderer/internal-pages/chat/${path}`, import.meta.url), 'utf8')
  const boot = read('boot.ts')
  const bootShell = read('boot-shell.ts')
  const main = read('main.tsx')

  // Boot: read before the shell paints; an inherited split keeps its birth seed.
  assert.match(boot, /if \(!bootChatId \|\| inheritedRuntimeSeed\) return null/)
  assert.match(boot, /readChatRuntimePresentation\(presentationSeedStorage, bootChatId\)/)
  assert.match(boot, /chatRuntime: chatBootRuntime\?\.runtime,/)
  assert.match(bootShell, /options\.chatRuntime \? \{ runtime: options\.chatRuntime \} : options\.presentationSeed/)

  // React: the remembered runtime outranks the shared default, never a snapshot.
  assert.match(main, /BOOT_CHAT_RUNTIME\.chatId === \(resolvedChatId \?\? null\)/)
  // A runtime the host put in the URL for this chat outranks what the page remembers.
  assert.match(boot, /if \(tabScopedUrlSeed\) return \{ chatId: bootChatId, runtime: tabScopedUrlSeed\.runtime \}/)
  assert.match(main, /if \(!snapshotRuntime\) return localRuntimeOverride \?\? rememberedChatRuntime \?\? defaultRuntime/)
  // Presentation only: an existing chat sends once its own snapshot has arrived.
  assert.match(main, /const presentingRememberedRuntime = !snapshot\?\.runtime && !sendsOwnChoice && rememberedChatRuntime !== null/)
  assert.match(main, /const awaitingChatSnapshot = Boolean\(resolvedChatId\) && !snapshot && !sendsOwnChoice/)
  assert.match(main, /const runtimeSelectionAuthoritative = Boolean\(snapshot\?\.runtime\)\n\s+\|\| \(runtimeDefaultsAuthoritative && !presentingRememberedRuntime && !awaitingChatSnapshot\)/)
  assert.match(main, /if \(!runtimeSelectionAuthoritative\) \{\n\s+return false/)
  // Only host-confirmed runtimes are recorded.
  assert.match(main, /if \(!resolvedChatId \|\| !hasHostRuntime\) return\n/)
  // A label that is still the raw model id (catalog not loaded) is not recorded.
  assert.match(main, /if \(presentation\.modelLabel === runtime\.model\) return\n\s+rememberChatRuntimePresentation\(/)
})
