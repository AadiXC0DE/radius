import assert from 'node:assert/strict'
import test from 'node:test'

import { maybeGenerateConversationTitle } from '../../src/renderer/features/chat/services/chat-title-service'

function chatContext(conversationId: string): Parameters<typeof maybeGenerateConversationTitle>[0]['context'] {
  return {
    identity: {
      scopeId: 'scope-1',
      sessionId: 'session-1',
      conversationId,
    },
    runtime: {
      provider: 'pi',
      model: 'test-model',
    },
  } as Parameters<typeof maybeGenerateConversationTitle>[0]['context']
}

test('chat title generation prefers Prompt API when LanguageModel is available', async () => {
  const globalWithWindow = globalThis as { LanguageModel?: unknown; window?: unknown }
  const previousWindow = globalWithWindow.window
  const previousLanguageModel = globalWithWindow.LanguageModel
  const fallbackRequests: unknown[] = []
  const createOptions: unknown[] = []
  const promptInputs: unknown[] = []
  let destroyed = false

  globalWithWindow.window = {
    browserShell: {
      generateChatTitle: async (request: unknown) => {
        fallbackRequests.push(request)
        return { title: 'Fallback Title' }
      },
    },
  }
  globalWithWindow.LanguageModel = {
    availability: async () => 'available',
    create: async (options: unknown) => {
      createOptions.push(options)
      return {
        prompt: async (input: unknown) => {
          promptInputs.push(input)
          return '"Prompt API Title"'
        },
        destroy: () => {
          destroyed = true
        },
      }
    },
  }

  const titles: string[] = []
  try {
    await maybeGenerateConversationTitle({
      conversationId: 'prompt-api-title-generation',
      currentLabel: 'New Chat',
      context: chatContext('prompt-api-title-generation'),
      userMessage: 'Please help me debug why my OAuth callback opens the wrong profile.',
      onTitle: (title) => titles.push(title),
    })
  } finally {
    globalWithWindow.window = previousWindow
    if (previousLanguageModel === undefined) {
      delete globalWithWindow.LanguageModel
    } else {
      globalWithWindow.LanguageModel = previousLanguageModel
    }
  }

  assert.deepEqual(titles, ['Prompt API Title'])
  assert.equal(fallbackRequests.length, 0)
  assert.equal(destroyed, true)
  assert.equal(createOptions.length, 1)
  assert.equal(promptInputs.length, 1)
  const createConfig = createOptions[0] as { initialPrompts?: Array<{ role?: string; content?: string }> }
  assert.equal(createConfig.initialPrompts?.[0]?.role, 'system')
  assert.match(createConfig.initialPrompts?.[0]?.content ?? '', /concise chat title/)
  assert.match(JSON.stringify(promptInputs[0]), /OAuth callback/)
})

test('chat title generation uses Prompt API exposed on the renderer window', async () => {
  const globalWithWindow = globalThis as { LanguageModel?: unknown; window?: unknown }
  const previousWindow = globalWithWindow.window
  const previousLanguageModel = globalWithWindow.LanguageModel
  const fallbackRequests: unknown[] = []
  const promptInputs: unknown[] = []

  if (previousLanguageModel === undefined) {
    delete globalWithWindow.LanguageModel
  } else {
    globalWithWindow.LanguageModel = undefined
  }

  globalWithWindow.window = {
    LanguageModel: {
      availability: async () => 'available',
      create: async () => ({
        prompt: async (input: unknown) => {
          promptInputs.push(input)
          return [{ type: 'text', value: 'Title: Window Prompt API Rename' }]
        },
        destroy: () => {},
      }),
    },
    browserShell: {
      generateChatTitle: async (request: unknown) => {
        fallbackRequests.push(request)
        return { title: 'Fallback Title' }
      },
    },
  }

  const titles: string[] = []
  try {
    await maybeGenerateConversationTitle({
      conversationId: 'window-prompt-api-title-generation',
      currentLabel: 'New Chat',
      context: chatContext('window-prompt-api-title-generation'),
      userMessage: 'Rename this Radius chat from the renderer Prompt API.',
      onTitle: (title) => titles.push(title),
    })
  } finally {
    globalWithWindow.window = previousWindow
    if (previousLanguageModel === undefined) {
      delete globalWithWindow.LanguageModel
    } else {
      globalWithWindow.LanguageModel = previousLanguageModel
    }
  }

  assert.deepEqual(titles, ['Window Prompt API Rename'])
  assert.equal(fallbackRequests.length, 0)
  assert.equal(promptInputs.length, 1)
})

test('chat title generation falls back when Prompt API is unavailable', async () => {
  const globalWithWindow = globalThis as { LanguageModel?: unknown; window?: unknown }
  const previousWindow = globalWithWindow.window
  const previousLanguageModel = globalWithWindow.LanguageModel
  const generatedRequests: unknown[] = []
  let createCalled = false

  globalWithWindow.window = {
    browserShell: {
      generateChatTitle: async (request: unknown) => {
        generatedRequests.push(request)
        return { title: 'Pi Fallback Title' }
      },
    },
  }
  globalWithWindow.LanguageModel = {
    availability: async () => 'unavailable',
    create: async () => {
      createCalled = true
      return {
        prompt: async () => 'Should Not Run',
      }
    },
  }

  const titles: string[] = []
  try {
    await maybeGenerateConversationTitle({
      conversationId: 'prompt-api-unavailable-fallback',
      currentLabel: 'New Chat',
      context: chatContext('prompt-api-unavailable-fallback'),
      userMessage: 'Why did the local model fail to load?',
      onTitle: (title) => titles.push(title),
    })
  } finally {
    globalWithWindow.window = previousWindow
    if (previousLanguageModel === undefined) {
      delete globalWithWindow.LanguageModel
    } else {
      globalWithWindow.LanguageModel = previousLanguageModel
    }
  }

  assert.equal(createCalled, false)
  assert.equal(generatedRequests.length, 1)
  assert.deepEqual(titles, ['Pi Fallback Title'])
})

test('chat title generation falls back when Prompt API availability throws', async () => {
  const globalWithWindow = globalThis as { LanguageModel?: unknown; window?: unknown }
  const previousWindow = globalWithWindow.window
  const previousLanguageModel = globalWithWindow.LanguageModel
  const generatedRequests: unknown[] = []

  globalWithWindow.window = {
    browserShell: {
      generateChatTitle: async (request: unknown) => {
        generatedRequests.push(request)
        return { title: 'Recovered Fallback Title' }
      },
    },
  }
  globalWithWindow.LanguageModel = {
    availability: async () => {
      throw new Error('availability failed')
    },
    create: async () => ({
      prompt: async () => 'Should Not Run',
    }),
  }

  const titles: string[] = []
  try {
    await maybeGenerateConversationTitle({
      conversationId: 'prompt-api-availability-throws-fallback',
      currentLabel: 'New Chat',
      context: chatContext('prompt-api-availability-throws-fallback'),
      userMessage: 'Can this recover from an API probe failure?',
      onTitle: (title) => titles.push(title),
    })
  } finally {
    globalWithWindow.window = previousWindow
    if (previousLanguageModel === undefined) {
      delete globalWithWindow.LanguageModel
    } else {
      globalWithWindow.LanguageModel = previousLanguageModel
    }
  }

  assert.equal(generatedRequests.length, 1)
  assert.deepEqual(titles, ['Recovered Fallback Title'])
})

test('chat title generation rejects Chromium echo Prompt API responses', async () => {
  const globalWithWindow = globalThis as { LanguageModel?: unknown; window?: unknown }
  const previousWindow = globalWithWindow.window
  const previousLanguageModel = globalWithWindow.LanguageModel
  const generatedRequests: unknown[] = []

  globalWithWindow.window = {
    browserShell: {
      generateChatTitle: async (request: unknown) => {
        generatedRequests.push(request)
        return { title: 'Clean Fallback Title' }
      },
    },
  }
  globalWithWindow.LanguageModel = {
    availability: async () => 'available',
    create: async () => ({
      prompt: async () =>
        'On-device model is not available in Chromium, this API is just echoing back the input:\nUser message:\nRename this chat.',
      destroy: () => {},
    }),
  }

  const titles: string[] = []
  try {
    await maybeGenerateConversationTitle({
      conversationId: 'prompt-api-echo-fallback',
      currentLabel: 'New Chat',
      context: chatContext('prompt-api-echo-fallback'),
      userMessage: 'Rename this chat.',
      onTitle: (title) => titles.push(title),
    })
  } finally {
    globalWithWindow.window = previousWindow
    if (previousLanguageModel === undefined) {
      delete globalWithWindow.LanguageModel
    } else {
      globalWithWindow.LanguageModel = previousLanguageModel
    }
  }

  assert.equal(generatedRequests.length, 1)
  assert.deepEqual(titles, ['Clean Fallback Title'])
})

test('chat title generation rejects local on-device debug Prompt API echoes', async () => {
  const globalWithWindow = globalThis as { LanguageModel?: unknown; window?: unknown }
  const previousWindow = globalWithWindow.window
  const previousLanguageModel = globalWithWindow.LanguageModel
  const generatedRequests: unknown[] = []

  globalWithWindow.window = {
    browserShell: {
      generateChatTitle: async (request: unknown) => {
        generatedRequests.push(request)
        return { title: 'Debug Echo Fallback Title' }
      },
    },
  }
  globalWithWindow.LanguageModel = {
    availability: async () => 'available',
    create: async () => ({
      prompt: async () =>
        'CPU backendFastest inferenceTopK: 3, Temp: 0.800000011920929System: Generate a concise chat title from the user message. Return only the title, no quotes, no markdown, no explanation. End.User: User message:\\nRename this chat.\\n\\nTitle: End.Model:',
      destroy: () => {},
    }),
  }

  const titles: string[] = []
  try {
    await maybeGenerateConversationTitle({
      conversationId: 'prompt-api-debug-echo-fallback',
      currentLabel: 'New Chat',
      context: chatContext('prompt-api-debug-echo-fallback'),
      userMessage: 'Rename this chat.',
      onTitle: (title) => titles.push(title),
    })
  } finally {
    globalWithWindow.window = previousWindow
    if (previousLanguageModel === undefined) {
      delete globalWithWindow.LanguageModel
    } else {
      globalWithWindow.LanguageModel = previousLanguageModel
    }
  }

  assert.equal(generatedRequests.length, 1)
  assert.deepEqual(titles, ['Debug Echo Fallback Title'])
})

test('chat title generation treats internal page Chat label as generic', async () => {
  const globalWithWindow = globalThis as { LanguageModel?: unknown; window?: unknown }
  const previousWindow = globalWithWindow.window
  const previousLanguageModel = globalWithWindow.LanguageModel
  const generatedRequests: unknown[] = []
  globalWithWindow.window = {
    browserShell: {
      generateChatTitle: async (request: unknown) => {
        generatedRequests.push(request)
        return { title: 'URL Title Regression' }
      },
    },
  }

  const titles: string[] = []
  try {
    await maybeGenerateConversationTitle({
      conversationId: 'internal-chat-title-generic-chat',
      currentLabel: 'Chat',
      context: chatContext('internal-chat-title-generic-chat'),
      userMessage: 'Why is the URL bar title stuck?',
      onTitle: (title) => titles.push(title),
    })
  } finally {
    globalWithWindow.window = previousWindow
    if (previousLanguageModel === undefined) {
      delete globalWithWindow.LanguageModel
    } else {
      globalWithWindow.LanguageModel = previousLanguageModel
    }
  }

  assert.equal(generatedRequests.length, 1)
  assert.deepEqual(titles, ['URL Title Regression'])
})
