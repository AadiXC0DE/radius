import { chmod, mkdir, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outfile = resolve(root, 'dist/radius')
const packageJson = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
const installScript = await readFile(resolve(root, 'install/install.sh'), 'utf8')

await mkdir(dirname(outfile), { recursive: true })
await build({
  banner: { js: '#!/usr/bin/env node' },
  bundle: true,
  define: {
    __RADIUS_CLI_VERSION__: JSON.stringify(packageJson.version),
    __RADIUS_INSTALL_SCRIPT__: JSON.stringify(installScript),
  },
  entryPoints: [resolve(root, 'src/cli.ts')],
  format: 'esm',
  logLevel: 'info',
  outfile,
  platform: 'node',
  sourcemap: true,
  target: 'node20',
})
await build({
  bundle: true,
  entryPoints: [resolve(root, 'src/protocol.ts')],
  format: 'esm',
  logLevel: 'info',
  outfile: resolve(root, 'dist/protocol.js'),
  platform: 'node',
  sourcemap: true,
  target: 'node20',
})
await build({
  bundle: true,
  // Radius adds Macs through this file, and installs Radius on them: it carries the installer as the CLI does.
  define: { __RADIUS_INSTALL_SCRIPT__: JSON.stringify(installScript) },
  entryPoints: [resolve(root, 'src/machines-api.ts')],
  format: 'esm',
  logLevel: 'info',
  outfile: resolve(root, 'dist/machines.js'),
  platform: 'node',
  sourcemap: true,
  target: 'node20',
})
await chmod(outfile, 0o755)
