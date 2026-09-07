import assert from 'node:assert/strict'
import test from 'node:test'
import { assertCodeIncludes, sourceBlock, sourceDeclaration } from '../helpers/source-contract'

test('source block ignores neighboring declarations, comments and literal braces', () => {
  const source = 'void Before() {}\nvoid Target(int n) { /* } */ if (n) { Send("}"); } // }\n}\nvoid After() {}'
  const body = sourceBlock(source, 'void Target(')
  assert.match(body, /Send/)
  assert(!body.includes('After'))
  assert.equal(sourceBlock(source.replace('void After() {}', '// unrelated feature removed'), 'void Target('), body)
})

test('source block preserves raw literals, escaped literals and digit separators', () => {
  const source = String.raw`void Target() { auto a = R"html( } " { )html"; auto b = "\\\"}"; auto n = 1'000; } void After() {}`
  assert(!sourceBlock(source, 'void Target(').includes('After'))
})

test('source markers fail closed on missing or ambiguous owners', () => {
  assert.throws(() => sourceBlock('void Other() {}', 'void Target('), /found 0/)
  assert.throws(() => sourceBlock('void Target() {} void Target(int n) {}', 'void Target('), /found 2/)
  assert.throws(() => sourceBlock('void Target(); void Other() {}', 'void Target('), /no source block/)
  assert.throws(() => sourceBlock('void Target() {', 'void Target('), /unclosed/)
  assert.throws(() => sourceBlock('void Target() { /*', 'void Target('), /unterminated/)
})

test('declarations do not rely on platform comments or neighboring types', () => {
  const declaration = 'void Show(\n BrowserWindowInterface* browser);'
  assert.equal(sourceDeclaration(`#if !ANDROID\n${declaration}\n#endif // desktop`, 'void Show('), declaration)
})

test('code assertions tolerate formatting but reject meaningful mutations', () => {
  assertCodeIncludes('if (allowed) {\n target->Send( /* comment */ url); }', 'if (allowed) { target->Send(url); }')
  assert.throws(() => assertCodeIncludes('if (allowed) { target->Send(other); }', 'target->Send(url)'), /missing code/)
  assert.throws(() => assertCodeIncludes('returnfoo;', 'return foo;'), /missing code/)
  assert.throws(() => assertCodeIncludes('Send("a b");', 'Send("ab");'), /missing code/)
  assert.throws(() => assertCodeIncludes('// target->Send(url);', 'target->Send(url)'), /missing code/)
  assert.throws(() => assertCodeIncludes('Send("target->Send(url)");', 'target->Send(url)'), /missing code/)
})
