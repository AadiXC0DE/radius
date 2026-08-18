import test from 'node:test'
import assert from 'node:assert/strict'

import {
  StreamingDetokenizer,
  TokenizerReplacementRegistry,
  createHeuristicTokenizer,
  getTokenizerRegistry,
  resetTokenizerRegistry,
} from '../../../src/main/lib/content-fetch/tokenizer.ts'

test('heuristic tokenizer counts roughly 4 chars per token for ASCII text', () => {
  const t = createHeuristicTokenizer()
  const r = t.encode('hello world')
  // 'hello' = 5 chars → 2 tokens; ' ' = 1 token; 'world' = 5 chars → 2 tokens.
  assert.equal(r.tokenCount, 5)
})

test('heuristic tokenizer truncates at the requested boundary', () => {
  const t = createHeuristicTokenizer()
  const text = 'one two three four five six seven eight'
  const out = t.truncate(text, 3)
  assert.equal(out.truncated, true)
  assert.ok(out.text.length <= text.length)
  assert.equal(out.tokenCount, 3)
})

test('TokenizerReplacementRegistry returns the exact match before family fallback', () => {
  const reg = new TokenizerReplacementRegistry()
  const a = createHeuristicTokenizer('a')
  const b = createHeuristicTokenizer('b')
  reg.registerProvider('gpt-5', a)
  reg.register('gpt-5.5-codex', b)
  assert.equal(reg.resolve('gpt-5.5-codex').name, 'b')
  assert.equal(reg.resolve('gpt-5-fast').name, 'a')
})

test('TokenizerReplacementRegistry falls back to global default when nothing matches', () => {
  const reg = new TokenizerReplacementRegistry()
  const fallback = createHeuristicTokenizer('default-fallback')
  reg.setFallback(fallback)
  assert.equal(reg.resolve('unknown-model').name, 'default-fallback')
  assert.equal(reg.resolve(undefined).name, 'default-fallback')
})

test('singleton tokenizer registry seeds Pi and model-family fallbacks', () => {
  resetTokenizerRegistry()
  const reg = getTokenizerRegistry()
  assert.equal(reg.resolve('pi').isHeuristic, true)
  assert.equal(reg.resolve('gpt-5-fast').isHeuristic, true)
})

test('StreamingDetokenizer fires onSpan for each token range', () => {
  const tokenizer = createHeuristicTokenizer()
  const spans: string[] = []
  const detok = new StreamingDetokenizer({
    tokenizer,
    onSpan: (s) => spans.push(s.text),
  })
  detok.push('hello world')
  assert.ok(spans.length > 0)
})
