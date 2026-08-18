import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes, randomUUID } from 'node:crypto'

export type BrowserHarnessRpcConfig = {
  url: string
  token: string
}

export type BrowserHarnessRpcPayload = {
  method?: string
  params?: unknown
}

export type BrowserHarnessRpcHandler = (payload: BrowserHarnessRpcPayload) => Promise<unknown>

type JsonRpcRequest = {
  jsonrpc?: '2.0'
  id?: string | number | null
  method?: string
  params?: unknown
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk) => {
      body += chunk
      if (body.length > 1_000_000) {
        reject(new Error('Browser harness RPC payload is too large.'))
        req.destroy()
      }
    })
    req.on('end', () => resolve(body))
    req.on('error', reject)
  })
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify(payload))
}

export class BrowserHarnessRpcServer {
  private server: Server | null = null
  private config: BrowserHarnessRpcConfig | null = null
  private starting: Promise<BrowserHarnessRpcConfig> | null = null
  private readonly handleRpc: BrowserHarnessRpcHandler

  constructor(handleRpc: BrowserHarnessRpcHandler) {
    this.handleRpc = handleRpc
  }

  async ensureStarted(): Promise<BrowserHarnessRpcConfig> {
    if (this.config) return this.config
    if (this.starting) return this.starting

    this.starting = new Promise<BrowserHarnessRpcConfig>((resolve, reject) => {
      const token = `${randomUUID()}-${randomBytes(16).toString('hex')}`
      const server = createServer((req, res) => {
        void this.handleRequest(req, res, token)
      })
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        if (!address || typeof address === 'string') {
          reject(new Error('Browser harness RPC server did not bind to a TCP port.'))
          return
        }
        this.server = server
        this.config = {
          url: `http://127.0.0.1:${address.port}/rpc`,
          token,
        }
        resolve(this.config)
      })
    }).finally(() => {
      this.starting = null
    })

    return this.starting
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse, token: string): Promise<void> {
    try {
      if (req.method !== 'POST' || req.url !== '/rpc') {
        sendJson(res, 404, { error: 'not_found' })
        return
      }

      const authorization = req.headers.authorization
      const expected = `Bearer ${token}`
      if (authorization !== expected && req.headers['x-inspector-browser-harness-token'] !== token) {
        sendJson(res, 401, {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32001, message: 'Unauthorized browser harness RPC request.' },
        })
        return
      }

      const body = await readRequestBody(req)
      const request = JSON.parse(body) as JsonRpcRequest
      const result = await this.handleRpc({
        method: request.method,
        params: request.params,
      })
      sendJson(res, 200, {
        jsonrpc: '2.0',
        id: request.id ?? null,
        result,
      })
    } catch (error) {
      sendJson(res, 200, {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32000,
          message: error instanceof Error ? error.message : String(error),
        },
      })
    }
  }

  close(): void {
    this.server?.close()
    this.server = null
    this.config = null
  }
}
