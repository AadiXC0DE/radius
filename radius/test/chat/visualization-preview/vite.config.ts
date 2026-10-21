import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { buildRadiusViteAliases, RADIUS_VITE_DEDUPE, RADIUS_VITE_RESOLVE_EXTENSIONS } from '../../../build/radius-vite-aliases'
import { ChatVisualizationStore } from '../../../src/main/lib/chat/chat-visualization-store'
import { openAgentChatDatabase } from '../../../src/main/lib/chat/chat-sqlite'

const radius = resolve(__dirname, '../../..')
const file = resolve(__dirname, 'fragment.html')
const identity = { conversationId: 'visualization-test', sourceId: 'run', path: file }
const db = openAgentChatDatabase({ dbPath: resolve(mkdtempSync(resolve(tmpdir(), 'radius-viz-preview-')), 'chat.sqlite') })
const store = new ChatVisualizationStore(db)
store.capture(identity)
export default defineConfig({
  root: __dirname,
  resolve: { extensions: [...RADIUS_VITE_RESOLVE_EXTENSIONS], dedupe: [...RADIUS_VITE_DEDUPE], alias: buildRadiusViteAliases({ rootDir: radius, packagesDir: resolve(radius, '../packages'), stubsDir: resolve(radius, 'src/renderer/shared/inspector-stubs') }) },
  plugins: [react(), { name: 'visualization-test-storage', configureServer(server) {
    server.middlewares.use('/api', async (request, response) => {
      try {
        let body = ''
        for await (const chunk of request) { body += chunk; if (body.length > 32768) throw new Error('Request too large') }
        let value: unknown
        if (request.url === '/reference') value = { marker: '\uE200visualize\uE202' + JSON.stringify({ path: file, mode: 'wide', title: 'Interactive preview' }) + '\uE201' }
        else if (request.url === '/load') value = store.load(identity)
        else if (request.url === '/state') { store.saveState({ ...JSON.parse(body), conversationId: identity.conversationId }); value = { ok: true } }
        else throw new Error('Unknown route')
        response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(value))
      } catch (error) { response.statusCode = 400; response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ error: String(error) })) }
    })
  } }],
  server: { host: '127.0.0.1', port: 58534, strictPort: true, fs: { allow: [resolve(radius, '..')] } },
})
