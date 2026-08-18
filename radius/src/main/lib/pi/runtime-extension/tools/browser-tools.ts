import { executeBrowserHarnessRpcTool } from '../browser-harness/rpc-client.ts'
import {
  createBrowserHarnessToolDefinitions,
  createFigmaBrowserToolDefinitions,
} from '../../../browser-use/tool-factory.ts'

export const BROWSER_HARNESS_TOOL_DEFINITIONS =
  createBrowserHarnessToolDefinitions(executeBrowserHarnessRpcTool)

export const FIGMA_BROWSER_TOOL_DEFINITIONS =
  createFigmaBrowserToolDefinitions(executeBrowserHarnessRpcTool)
