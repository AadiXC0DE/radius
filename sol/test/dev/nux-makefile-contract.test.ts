import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

const solRoot = join(import.meta.dirname, '../..')
const makefilePath = join(solRoot, '..', 'Makefile')
const websiteRoot = join(solRoot, '..', 'website')

test('make dev-nux launches NUX with a fresh profile and mock keychain', async () => {
  const makefile = await readFile(makefilePath, 'utf8')

  assert.match(makefile, /^\.PHONY: .*dev-nux .*dev-nux-local-electron/m)
  assert.match(
    makefile,
    /dev-nux: ## Start Radius with a fresh temporary user profile so native NUX runs/,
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

test('Make-launched backends isolate Next output from Radial', async () => {
  const [makefile, nextConfig, devServer, tsconfig] = await Promise.all([
    readFile(makefilePath, 'utf8'),
    readFile(join(websiteRoot, 'next.config.mjs'), 'utf8'),
    readFile(join(websiteRoot, 'scripts/dev-server.js'), 'utf8'),
    readFile(join(websiteRoot, 'tsconfig.json'), 'utf8'),
  ])

  assert.match(
    makefile,
    /dev-backend:[\s\S]*PORT=\$\(BACKEND_PORT\) INSPECTOR_NEXT_DIST_DIR=\.next-sol npm run dev/,
  )
  assert.match(
    makefile,
    /\(cd website && PORT=\$\(BACKEND_PORT\) INSPECTOR_NEXT_DIST_DIR=\.next-sol/,
  )
  assert.match(nextConfig, /process\.env\.INSPECTOR_NEXT_DIST_DIR\?\.trim\(\)/)
  assert.match(
    nextConfig,
    /distDir: isDevelopment && developmentDistDir \? developmentDistDir : '\.next'/,
  )
  assert.match(devServer, /process\.env\.INSPECTOR_NEXT_DIST_DIR \|\| '\.next'/)
  assert.match(devServer, /INSPECTOR_NEXT_BUNDLER === 'turbopack'/)
  assert.match(devServer, /: 'webpack'/)
  assert.match(devServer, /`--\$\{nextBundler\}`/)
  assert.match(tsconfig, /"\.next-sol\/types\/\*\*\/\*\.ts"/)
  assert.match(tsconfig, /"\.next-sol\/dev\/types\/\*\*\/\*\.ts"/)
})
