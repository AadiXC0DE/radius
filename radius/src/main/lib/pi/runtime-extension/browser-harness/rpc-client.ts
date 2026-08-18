import { readBrowserHarnessContext } from '../runtime-options.ts'
import { browserHarnessToolResult } from '../../../browser-use/redaction.ts'
import {
  browserHarnessRpcRequest as sharedBrowserHarnessRpcRequest,
  type BrowserHarnessRpcEndpoint,
} from '../../../browser-use/rpc.ts'
import type { ToolResult } from '../types.ts'

// Pi child-process transport to the browser-harness RPC server. The HTTP client itself
// is the shared browser-use transport (lib/browser-use/rpc.ts); this wrapper supplies
// pi's endpoint source (environment variables set by the agent host) and pi's
// runtime-options context.

function browserHarnessRpcConfig(): BrowserHarnessRpcEndpoint {
  const url = process.env.INSPECTOR_BROWSER_HARNESS_RPC_URL
  const token = process.env.INSPECTOR_BROWSER_HARNESS_RPC_TOKEN
  if (!url || !token) {
    throw new Error('Browser harness RPC is not configured for this Pi session.')
  }
  return { url, token }
}

export async function browserHarnessRpcRequest(method: string, input: unknown): Promise<unknown> {
  return sharedBrowserHarnessRpcRequest(browserHarnessRpcConfig(), method, input, readBrowserHarnessContext())
}

export async function executeBrowserHarnessRpcTool(
  method: string,
  params: Record<string, unknown> | undefined,
): Promise<ToolResult> {
  return browserHarnessToolResult(await browserHarnessRpcRequest(method, params || {}))
}
