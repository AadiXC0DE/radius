import assert from 'node:assert/strict'
import test from 'node:test'

import { parseBrowserRunInput } from '../../src/main/features/browser-harness/operations/browser-harness-inputs.ts'
import { BrowserRunParams } from '../../src/main/lib/browser-use/parameter-schemas.ts'
import { prepareBrowserRunArguments } from '../../src/main/lib/browser-use/prepare-arguments.ts'
import { createBrowserHarnessToolDefinitions } from '../../src/main/lib/browser-use/tool-factory.ts'

test('browser_run exposes and normalizes a user-facing activity title', () => {
  const titleSchema = BrowserRunParams.properties?.title as Record<string, unknown> | undefined
  assert.deepEqual(titleSchema, {
    type: 'string',
    maxLength: 80,
    description: 'Short user-facing description of what the code does.',
  })

  assert.deepEqual(prepareBrowserRunArguments({
    title: '  Read   assignment\nrequirements  ',
    code: 'return document.title',
  }), {
    title: 'Read assignment requirements',
    code: 'return document.title',
  })

  assert.deepEqual(parseBrowserRunInput({
    title: '  Read   assignment\nrequirements  ',
    code: 'return document.title',
  }), {
    title: 'Read assignment requirements',
    code: 'return document.title',
    timeoutMs: 30_000,
  })

  const browserRun = createBrowserHarnessToolDefinitions(async () => ({ content: [] }))
    .find((definition) => definition.name === 'browser_run')
  assert.ok(browserRun)
  assert.match(browserRun.promptGuidelines?.join('\n') ?? '', /Always include title:/)
})
