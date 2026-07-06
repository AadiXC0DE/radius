import http from 'node:http'
import https from 'node:https'

import { readBrowserHarnessContext } from '../runtime-options.ts'
import { browserHarnessToolResult } from '../../../browser-use/redaction.ts'
import type { ToolResult } from '../types.ts'

interface RpcConfig {
  url: string
  token: string
}

interface RpcPayload {
  jsonrpc: '2.0'
  id: string
  method: string
  params: {
    input: unknown
    context: Record<string, unknown> | null
  }
}

interface RpcResponse {
  result?: unknown
  error?: { message?: string }
}

function browserHarnessRpcConfig(): RpcConfig {
  const url = process.env.INSPECTOR_BROWSER_HARNESS_RPC_URL
  const token = process.env.INSPECTOR_BROWSER_HARNESS_RPC_TOKEN
  if (!url || !token) {
    throw new Error('Browser harness RPC is not configured for this Pi session.')
  }
  return { url, token }
}

// Most browser-harness RPCs are quick. A few drive multi-step editor flows that
// can legitimately run longer (figma_copy_svg navigates the Figma editor, retries
// flaky selection, walks the menu, and polls the clipboard), so they get a longer
// client timeout than the default.
const DEFAULT_RPC_TIMEOUT_MS = 35_000
const SLOW_RPC_METHOD_TIMEOUTS: Record<string, number> = {
  figma_copy_svg: 120_000,
}

function callBrowserHarnessRpc(
  url: string,
  token: string,
  payload: RpcPayload,
  timeoutMs: number = DEFAULT_RPC_TIMEOUT_MS,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let endpoint: URL
    try {
      endpoint = new URL(url)
    } catch {
      reject(new Error('Browser harness RPC URL is invalid.'))
      return
    }

    const body = JSON.stringify(payload)
    const transport = endpoint.protocol === 'https:' ? https : http
    const request = transport.request(
      {
        protocol: endpoint.protocol,
        hostname: endpoint.hostname,
        port: endpoint.port,
        path: endpoint.pathname + endpoint.search,
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + token,
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
        },
        timeout: timeoutMs,
      },
      (response) => {
        let responseBody = ''
        response.setEncoding('utf8')
        response.on('data', (chunk) => {
          responseBody += chunk
        })
        response.on('end', () => {
          const statusCode = response.statusCode ?? 0
          if (statusCode < 200 || statusCode >= 300) {
            reject(new Error(`Browser harness RPC failed with HTTP ${statusCode || 'unknown'}.`))
            return
          }

          let parsed: RpcResponse
          try {
            parsed = JSON.parse(responseBody || '{}') as RpcResponse
          } catch {
            reject(new Error('Browser harness RPC returned invalid JSON.'))
            return
          }
          if (parsed && parsed.error) {
            reject(new Error(parsed.error.message || 'Browser harness RPC failed.'))
            return
          }
          resolve(parsed ? parsed.result : undefined)
        })
      },
    )
    request.on('timeout', () => {
      request.destroy(new Error('Browser harness RPC request timed out.'))
    })
    request.on('error', reject)
    request.end(body)
  })
}

export async function browserHarnessRpcRequest(method: string, input: unknown): Promise<unknown> {
  const { url, token } = browserHarnessRpcConfig()
  return callBrowserHarnessRpc(
    url,
    token,
    {
      jsonrpc: '2.0',
      id: 'browser-harness-' + Date.now() + '-' + Math.random().toString(16).slice(2),
      method,
      params: {
        input,
        context: readBrowserHarnessContext(),
      },
    },
    SLOW_RPC_METHOD_TIMEOUTS[method] ?? DEFAULT_RPC_TIMEOUT_MS,
  )
}

export async function executeBrowserHarnessRpcTool(
  method: string,
  params: Record<string, unknown> | undefined,
): Promise<ToolResult> {
  return browserHarnessToolResult(await browserHarnessRpcRequest(method, params || {}))
}
