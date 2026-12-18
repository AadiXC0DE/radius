import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { buildRadiusViteAliases, RADIUS_VITE_DEDUPE, RADIUS_VITE_RESOLVE_EXTENSIONS } from '../build/radius-vite-aliases.ts'

const radiusDir = resolve(__dirname, '..')
export default {
  root: __dirname,
  resolve: {
    alias: buildRadiusViteAliases({
      rootDir: radiusDir,
      packagesDir: resolve(radiusDir, '../packages'),
      stubsDir: resolve(radiusDir, 'src/renderer/shared/inspector-stubs'),
    }),
    dedupe: [...RADIUS_VITE_DEDUPE],
    extensions: [...RADIUS_VITE_RESOLVE_EXTENSIONS],
  },
  server: { port: 5199, strictPort: true, fs: { allow: [resolve(radiusDir, '..')] } },
  plugins: [react(), tailwindcss()],
}
