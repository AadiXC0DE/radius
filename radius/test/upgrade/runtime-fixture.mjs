/* global console, process, URL, URLSearchParams */
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'

const page = readFileSync(new URL('./runtime-fixture.html', import.meta.url))
const escapeHtml = value => value.replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character])

export function createFixtureServer() {
  return createServer(async (request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    if (request.method === 'GET' && pathname === '/redirect') {
      response.writeHead(302, { Location: '/next?redirected=1' }).end()
    } else if (request.method === 'GET' && ['/', '/next', '/popup'].includes(pathname)) {
      response.end(page)
    } else if (request.method === 'POST' && pathname === '/post') {
      let body = ''
      try {
        for await (const chunk of request) {
          body += chunk
          if (body.length > 4096) {
            response.writeHead(413).end('Fixture request too large')
            return
          }
        }
        const value = new URLSearchParams(body).get('value') || ''
        response.end(`<title>Radius POST receipt</title><h1>POST received</h1><p id="receipt">${escapeHtml(value)}</p><a href="/">Runtime checks</a>`)
      } catch {
        response.destroy()
      }
    } else {
      response.writeHead(404).end('Not found')
    }
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = createFixtureServer()
  server.listen(Number(process.env.PORT || 18779), '127.0.0.1', () => {
    console.log(`Radius runtime fixture: http://localhost:${server.address().port}/`)
  })
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => server.close(() => process.exit(0)))
  }
}
