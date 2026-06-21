import test from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'

import {
  buildReadonlyPageEvalSource,
  type PageEvalSourceKind,
} from '../../src/main/features/browser-harness/page-session/page-eval-facade.ts'

type ReadonlyEvalOptions = {
  args?: unknown[]
  source: string
  sourceKind?: PageEvalSourceKind
}

function makePageContext() {
  const rawDocument = {
    title: 'Example page',
    cookie: 'session=secret',
    defaultView: null,
    querySelector(selector: string) {
      assert.equal(this, rawDocument)
      return { selector }
    },
  }
  const rawLocation = {
    href: 'https://example.test/path?q=1#section',
    origin: 'https://example.test',
    protocol: 'https:',
    host: 'example.test',
    hostname: 'example.test',
    port: '',
    pathname: '/path',
    search: '?q=1',
    hash: '#section',
    assign() {
      throw new Error('raw location.assign should not run')
    },
    replace() {
      throw new Error('raw location.replace should not run')
    },
    reload() {
      throw new Error('raw location.reload should not run')
    },
  }

  return {
    Array,
    Error,
    Object,
    Promise,
    Proxy,
    Reflect,
    Set,
    String,
    Symbol,
    WeakMap,
    document: rawDocument,
    location: rawLocation,
    rawDocument,
  }
}

async function evaluateReadonly(options: ReadonlyEvalOptions): Promise<unknown> {
  const expression = buildReadonlyPageEvalSource({
    serializedArgs: JSON.stringify(options.args ?? []),
    source: options.source,
    sourceKind: options.sourceKind ?? 'function',
  })
  return runInNewContext(expression, makePageContext())
}

test('buildReadonlyPageEvalSource evaluates page reads through read-only facades', async () => {
  const result = await evaluateReadonly({
    args: ['main'],
    source: `(selector) => ({
      title: document.title,
      href: location.href,
      pathname: location.pathname,
      cookie: document.cookie,
      storageType: typeof localStorage,
      sessionStorageType: typeof sessionStorage,
      indexedDBType: typeof indexedDB,
      selector: document.querySelector(selector).selector,
      sameWindow: window === self && self === globalThis && frames === window && top === window && parent === window,
      defaultViewMatches: document.defaultView === window,
    })`,
  })

  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    title: 'Example page',
    href: 'https://example.test/path?q=1#section',
    pathname: '/path',
    cookie: '',
    storageType: 'undefined',
    sessionStorageType: 'undefined',
    indexedDBType: 'undefined',
    selector: 'main',
    sameWindow: true,
    defaultViewMatches: true,
  })
})

test('buildReadonlyPageEvalSource blocks common page mutation surfaces', async () => {
  await assert.rejects(
    () => evaluateReadonly({ source: '() => { window.answer = 42 }' }),
    /Writing window\.answer is blocked/,
  )
  await assert.rejects(
    () => evaluateReadonly({ source: '() => { leakedGlobal = 42 }' }),
    /Assignment to undeclared global "leakedGlobal" is blocked/,
  )
  await assert.rejects(
    () => evaluateReadonly({ source: "() => location.assign('/next')" }),
    /location\.assign\(\) is blocked/,
  )

  const cookieResult = await evaluateReadonly({
    source: "() => { document.cookie = 'session=changed'; return document.cookie }",
  })
  assert.equal(cookieResult, '')
})

test('buildReadonlyPageEvalSource supports expression sources and rejects dynamic import', async () => {
  assert.equal(
    await evaluateReadonly({
      source: 'document.title + " " + location.pathname',
      sourceKind: 'expression',
    }),
    'Example page /path',
  )

  assert.throws(
    () => buildReadonlyPageEvalSource({
      serializedArgs: '[]',
      source: '() => import("https://example.test/module.js")',
      sourceKind: 'function',
    }),
    /Dynamic import\(\) is not allowed/,
  )
})
