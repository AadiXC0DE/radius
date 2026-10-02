import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import test from 'node:test'
import ts from 'typescript'
import { CLAUDE_CODE_MESSAGE_COVERAGE } from '../../src/main/lib/claude-code/claude-code-message-coverage.ts'

test('every installed SDK message discriminant has an explicit support assessment', () => {
  const require = createRequire(import.meta.url)
  const source = ts.createSourceFile('sdk.d.ts', readFileSync(
    join(dirname(require.resolve('@anthropic-ai/claude-agent-sdk')), 'sdk.d.ts'), 'utf8',
  ), ts.ScriptTarget.Latest, true)
  const aliases = new Map(source.statements.filter(ts.isTypeAliasDeclaration).map((node) => [node.name.text, node.type]))
  const keys = new Set<string>()
  function visit(type: ts.TypeNode): void {
    if (ts.isUnionTypeNode(type)) return type.types.forEach(visit)
    if (ts.isTypeReferenceNode(type)) {
      const alias = aliases.get(type.typeName.getText(source))
      assert.ok(alias, `unresolved SDK message alias: ${type.getText(source)}`)
      return visit(alias)
    }
    assert.ok(ts.isTypeLiteralNode(type), `unrecognized SDK message shape: ${type.getText(source).slice(0, 80)}`)
    const value = (name: string) => {
      const field = type.members.find((member) => ts.isPropertySignature(member) && member.name.getText(source) === name)
      if (!field || !ts.isPropertySignature(field) || !field.type || !ts.isLiteralTypeNode(field.type)) return undefined
      return ts.isStringLiteral(field.type.literal) ? field.type.literal.text : undefined
    }
    const kind = value('type')
    assert.ok(kind, 'SDK message has no literal type')
    keys.add(kind === 'system' ? `system/${value('subtype')}` : kind)
  }
  visit(aliases.get('SDKMessage')!)
  assert.deepEqual(Object.keys(CLAUDE_CODE_MESSAGE_COVERAGE).sort(), [...keys].sort())
})
