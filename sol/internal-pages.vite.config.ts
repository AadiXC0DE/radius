import { readFileSync } from 'node:fs'
import { resolve } from 'path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

import {
  buildRendererSentryDefines,
  createSentrySourceMapPlugin,
  readPackageVersion,
  readSentrySourceMapsEnabled,
} from './build/sol-vite-sentry.ts'
import {
  buildSolViteAliases,
  SOL_VITE_DEDUPE,
  SOL_VITE_RESOLVE_EXTENSIONS,
} from './build/sol-vite-aliases.ts'

// Each Sol internal page is built as its own self-contained bundle so
// that asset URLs resolve correctly under the `sol://<page>` scheme
// (vite's multi-page mode shares an `assets/` dir at outDir root, which would
// not resolve once mapped through `contentViewPages.registerPage({ directory })`).
//
// Build a single page per invocation, selected by INTERNAL_PAGE.
//   pnpm vite build --config internal-pages.vite.config.ts --mode production
//   INTERNAL_PAGE=newtab pnpm vite build --config internal-pages.vite.config.ts
//
// Add new pages by creating `src/renderer/internal-pages/<name>/index.html`
// and re-running this build with INTERNAL_PAGE=<name>.

const PAGE = process.env.INTERNAL_PAGE ?? 'newtab'

// Mirror the chat-related aliases from electron.vite.config.ts so the
// internal pages can import inspector packages and the shared TipTap composer
// without resolving a second ProseMirror module graph.
//
// Sol lives at the monorepo root. Override with INSPECTOR_REPO to point at a
// different checkout.
const PACKAGES_DIR = process.env.INSPECTOR_REPO
  ? resolve(process.env.INSPECTOR_REPO, 'packages')
  : resolve(__dirname, '../packages')
const STUBS_DIR = resolve(__dirname, 'src/renderer/shared/inspector-stubs')
const packageMetadata = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as Record<string, unknown>
const packageVersion = readPackageVersion(packageMetadata)
const enableSourceMaps = readSentrySourceMapsEnabled()
const rendererSentryDefines = buildRendererSentryDefines(packageMetadata)

const alias = buildSolViteAliases({
  rootDir: __dirname,
  packagesDir: PACKAGES_DIR,
  stubsDir: STUBS_DIR,
  includeChatUiSrcRegex: true,
})

export default defineConfig({
  root: resolve(__dirname, `src/renderer/internal-pages/${PAGE}`),
  // Use relative asset URLs so the built HTML works under any scheme/host.
  base: './',
  resolve: {
    alias,
    extensions: [...SOL_VITE_RESOLVE_EXTENSIONS],
    dedupe: [...SOL_VITE_DEDUPE],
  },
  define: rendererSentryDefines,
  plugins: [react(), tailwindcss(), createSentrySourceMapPlugin(packageVersion)].filter(Boolean),
  worker: {
    format: 'es',
  },
  build: {
    outDir: resolve(__dirname, `out/internal-pages/${PAGE}`),
    emptyOutDir: true,
    sourcemap: enableSourceMaps,
    assetsDir: 'assets',
    rollupOptions: {
      input: resolve(__dirname, `src/renderer/internal-pages/${PAGE}/index.html`),
    },
  },
})
