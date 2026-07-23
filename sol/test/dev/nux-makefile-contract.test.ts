import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

const solRoot = join(import.meta.dirname, '../..')
const makefilePath = join(solRoot, '..', 'Makefile')

test('make dev-nux launches NUX with a fresh profile and mock keychain', async () => {
  const makefile = await readFile(makefilePath, 'utf8')

  assert.match(makefile, /^\.PHONY: .*dev-nux .*dev-nux-local-electron/m)
  assert.match(
    makefile,
    /dev-nux: ## Start Sol with a fresh temporary user profile so native NUX runs/,
  )
  assert.match(makefile, /mktemp -d "\$\$tmp_base\/sol-nux-user-data\.XXXXXX"/)
  assert.match(
    makefile,
    /SOL_DEV_USE_MOCK_KEYCHAIN=1 \\\n\s+BROWSER_SHELL_USER_DATA_DIR="\$\$user_data_dir" \\\n\s+\$\(MAKE\) \$\(NUX_DEV_TARGET\)/,
    'fresh NUX runs must force the mock keychain so API-key saves can use safeStorage in local dev',
  )
  assert.match(
    makefile,
    /dev-nux-local-electron:[\s\S]*\$\(MAKE\) dev-nux NUX_DEV_TARGET=dev-local-electron/,
  )
})
