import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'

/**
 * Runs selected top-level declarations of a main-process module that cannot be
 * imported under plain Node (it imports Electron or app singletons), with
 * every free name it uses supplied by the caller. The declarations are the
 * production code itself, transpiled as written; only their collaborators are
 * fakes. This is the same technique test/settings/toggle-dispatch.test.mjs
 * uses for the settings action dispatcher.
 *
 * - `names`: function, class, `const` or `let` declarations to load, in
 *   source order (`export` is dropped).
 * - `globals`: the collaborators those declarations reference.
 * - The result holds every loaded name. Module-level `let` bindings are
 *   exposed as live getter/setter properties, so a test can read or seed the
 *   module state the code mutates.
 */
// The loaded declarations are untyped production code; callers index them freely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function loadSourceDeclarations<T extends Record<string, unknown> = Record<string, any>>(
  relativePathFromRadius: string,
  names: readonly string[],
  globals: Record<string, unknown> = {},
): T {
  const path = resolve(import.meta.dirname, '../..', relativePathFromRadius)
  const sourceFile = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
  const wanted = new Set(names)
  const found = new Set<string>()
  const letNames: string[] = []
  const chunks: string[] = []

  for (const statement of sourceFile.statements) {
    let declared: string[] = []
    if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name) {
      declared = [statement.name.text]
    } else if (ts.isVariableStatement(statement)) {
      declared = statement.declarationList.declarations
        .map(declaration => (ts.isIdentifier(declaration.name) ? declaration.name.text : ''))
        .filter(Boolean)
      if ((statement.declarationList.flags & ts.NodeFlags.Let) !== 0) {
        letNames.push(...declared.filter(name => wanted.has(name)))
      }
    }
    if (!declared.some(name => wanted.has(name))) continue
    declared.forEach(name => found.add(name))
    chunks.push(statement.getText(sourceFile).replace(/^export\s+/, ''))
  }

  const missing = names.filter(name => !found.has(name))
  if (missing.length > 0) {
    throw new Error(`${relativePathFromRadius} no longer declares: ${missing.join(', ')}`)
  }

  const accessors = names.map(name => (letNames.includes(name)
    ? `get ${name}() { return ${name} }, set ${name}(value) { ${name} = value }`
    : `${name}`))
  const script = `${chunks.join('\n\n')}\n;return { ${accessors.join(', ')} }`
  const output = ts.transpileModule(script, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    fileName: path,
  }).outputText

  // Evaluated in this realm (not a vm context) so arrays, objects and errors
  // the code returns compare normally with node:assert.
  const globalNames = Object.keys(globals)
  const factory = new Function(...globalNames, `"use strict";\n${output}`) as (...values: unknown[]) => T
  return factory(...globalNames.map(name => globals[name]))
}
