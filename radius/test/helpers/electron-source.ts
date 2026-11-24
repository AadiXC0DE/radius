import { existsSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import nodeTest, { type TestContext } from 'node:test'

const workspaceRoot = resolve(import.meta.dirname, '../../..')

function electronSourceRoot(sourceRoot = process.env.INSPECTOR_ELECTRON_SRC_ROOT): string {
  return sourceRoot || resolve(workspaceRoot, 'electron-dev/src')
}

export function resolveElectronSourcePath(
  relativePath: string,
  sourceRoot = process.env.INSPECTOR_ELECTRON_SRC_ROOT,
): string {
  return resolve(electronSourceRoot(sourceRoot), relativePath)
}

/**
 * True only when the Electron fork checkout is absent as a whole. With the
 * source present, a missing file is a real contract failure and still fails.
 */
function isMissingElectronCheckout(error: unknown): boolean {
  const root = electronSourceRoot()
  if (existsSync(root)) return false
  const { code, path } = (error ?? {}) as { code?: unknown; path?: unknown }
  return code === 'ENOENT' && typeof path === 'string'
    && (path.startsWith(root + sep) || path.includes(`${sep}electron-dev${sep}src${sep}`))
}

type ContractTestFn = (t: TestContext) => unknown

/**
 * `node:test`'s `test` for contracts that read the Electron fork source. When
 * the fork is not checked out (CI, most worktrees) those tests report as
 * skipped instead of failing with ENOENT; tests that only read Radius sources
 * keep running.
 */
export function electronSourceTest(name: string, optionsOrFn: object | ContractTestFn, maybeFn?: ContractTestFn) {
  const options = typeof optionsOrFn === 'function' ? {} : optionsOrFn
  const fn = typeof optionsOrFn === 'function' ? optionsOrFn : maybeFn
  if (!fn) throw new TypeError(`electronSourceTest(${JSON.stringify(name)}) needs a test function`)
  return nodeTest(name, options, async (t) => {
    try {
      await fn(t)
    } catch (error) {
      if (!isMissingElectronCheckout(error)) throw error
      t.skip(`Electron fork source not checked out: ${(error as { path: string }).path}`)
    }
  })
}
