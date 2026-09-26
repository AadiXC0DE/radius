import assert from 'node:assert/strict'

interface Token {
  text: string
  start: number
  end: number
}

// Lexical scopes only, not a C++ parser. Preserve literals and token boundaries;
// ignore comments so braces in prose or fixtures cannot terminate a code block.
function tokens(source: string): Token[] {
  const result: Token[] = []
  let index = 0
  while (index < source.length) {
    const rest = source.slice(index)
    const ignored = /^(?:\s+|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)/.exec(rest)
    if (ignored) {
      index += ignored[0].length
      continue
    }
    assert(!rest.startsWith('/*'), 'unterminated source comment')
    const raw = /^(?:u8|u|U|L)?R"([^ ()\\\t\r\n]{0,16})\(/.exec(rest)
    if (raw) {
      const terminator = `)${raw[1]}"`
      const end = source.indexOf(terminator, index + raw[0].length)
      assert(end >= 0, 'unterminated raw source literal')
      result.push({ text: source.slice(index, end + terminator.length), start: index, end: end + terminator.length })
      index = end + terminator.length
      continue
    }
    const token = /^(?:[A-Za-z_$][\w$]*|\d[\w'.]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|::|->|&&|\|\||==|!=|<=|>=|\+\+|--|<<|>>|[^\s])/.exec(rest)
    assert(token, 'unrecognized source token')
    assert(token[0] !== '"' && token[0] !== "'", 'unterminated source literal')
    result.push({ text: token[0], start: index, end: index + token[0].length })
    index += token[0].length
  }
  return result
}

function markerIndex(sourceTokens: Token[], marker: string): number {
  const expected = tokens(marker).map(token => token.text)
  assert(expected.length > 0, 'empty source marker')
  const matches: number[] = []
  for (let i = 0; i <= sourceTokens.length - expected.length; i++) {
    if (expected.every((text, j) => sourceTokens[i + j].text === text)) matches.push(i)
  }
  assert.equal(matches.length, 1, `source marker must match exactly once: ${marker} (found ${matches.length})`)
  return matches[0]
}

export function sourceBlock(source: string, marker: string): string {
  const parts = tokens(source)
  const start = markerIndex(parts, marker)
  let opening = start
  while (opening < parts.length && parts[opening].text !== '{') {
    assert(parts[opening].text !== ';', `declaration has no source block: ${marker}`)
    opening++
  }
  assert(opening < parts.length, `missing opening brace: ${marker}`)
  let depth = 0
  for (let i = opening; i < parts.length; i++) {
    if (parts[i].text === '{') depth++
    if (parts[i].text === '}' && --depth === 0) return source.slice(parts[start].start, parts[i].end)
  }
  assert.fail(`unclosed source block: ${marker}`)
}

export function sourceDeclaration(source: string, marker: string): string {
  const parts = tokens(source)
  const start = markerIndex(parts, marker)
  const end = parts.findIndex((token, i) => i >= start && token.text === ';')
  assert(end >= start, `unterminated declaration: ${marker}`)
  return source.slice(parts[start].start, parts[end].end)
}

export function assertCodeIncludes(source: string, fragment: string): void {
  const actual = tokens(source).map(token => token.text)
  const expected = tokens(fragment).map(token => token.text)
  assert(expected.length > 0, 'empty source fragment')
  assert(actual.some((_, i) => expected.every((text, j) => actual[i + j] === text)), `missing code fragment: ${fragment}`)
}
