/**
 * Tool Definition Compressor
 * 
 * Deduplicates and compresses tool definitions to save context.
 * MCP tools are especially verbose, so this can save significant tokens.
 */

import type { ToolDefinition, ToolDefinitionCompressionConfig, CompressedToolSet } from './types'
import { DEFAULT_TOOL_COMPRESSION_CONFIG } from './config'
import { estimateTokens } from './token-counter'

// ============================================================================
// Constants
// ============================================================================

/**
 * Properties to strip from schemas for compression
 */
const SCHEMA_PROPERTIES_TO_STRIP = [
  'examples',
  '$schema',
  '$id',
  'title',
  'default',
  'const',
  'enum', // Only strip if array length > 10
  'definitions',
  '$defs',
]

/**
 * Well-known tools that don't need full descriptions
 */
const WELL_KNOWN_TOOLS = new Set([
  'read',
  'write',
  'edit',
  'grep',
  'ls',
  'bash',
  'shell',
  'terminal',
  'browser',
  'web_search',
  'glob',
  'file',
  'directory',
])

// ============================================================================
// Compression Helpers
// ============================================================================

/**
 * Generate a hash for a tool definition (for deduplication)
 */
function hashToolDefinition(tool: ToolDefinition): string {
  const key = JSON.stringify({
    name: tool.name,
    params: tool.parameters,
  })
  
  // Simple hash function
  let hash = 0
  for (let i = 0; i < key.length; i++) {
    const char = key.charCodeAt(i)
    hash = ((hash << 5) - hash) + char
    hash = hash & hash // Convert to 32-bit integer
  }
  return hash.toString(36)
}

/**
 * Compress a JSON schema by removing verbose properties
 */
function compressSchema(
  schema: Record<string, unknown>,
  aggressive: boolean = false
): Record<string, unknown> {
  if (!schema || typeof schema !== 'object') return schema
  
  const compressed: Record<string, unknown> = {}
  
  for (const [key, value] of Object.entries(schema)) {
    // Skip properties we want to strip
    if (SCHEMA_PROPERTIES_TO_STRIP.includes(key)) {
      // Special case: keep short enums
      if (key === 'enum' && Array.isArray(value) && value.length <= 10) {
        compressed[key] = value
      }
      continue
    }
    
    // Strip verbose descriptions in aggressive mode
    if (aggressive && key === 'description' && typeof value === 'string') {
      // Keep only first sentence
      const firstSentence = value.split(/[.!?]\s/)[0]
      if (firstSentence && firstSentence.length < value.length - 10) {
        compressed[key] = firstSentence + '.'
      } else {
        compressed[key] = value
      }
      continue
    }
    
    // Recursively compress nested objects
    if (value && typeof value === 'object') {
      if (Array.isArray(value)) {
        compressed[key] = value.map(item => 
          typeof item === 'object' && item !== null
            ? compressSchema(item as Record<string, unknown>, aggressive)
            : item
        )
      } else {
        compressed[key] = compressSchema(value as Record<string, unknown>, aggressive)
      }
    } else {
      compressed[key] = value
    }
  }
  
  return compressed
}

/**
 * Check if a tool is well-known (can use abbreviated description)
 */
function isWellKnownTool(name: string): boolean {
  const lowerName = name.toLowerCase()
  return WELL_KNOWN_TOOLS.has(lowerName) ||
    Array.from(WELL_KNOWN_TOOLS).some(known => lowerName.includes(known))
}

/**
 * Get abbreviated description for well-known tools
 */
function getAbbreviatedDescription(name: string): string {
  const lowerName = name.toLowerCase()
  
  if (lowerName.includes('read')) return 'Read file contents'
  if (lowerName.includes('write')) return 'Write file contents'
  if (lowerName.includes('edit') || lowerName.includes('str_replace')) return 'Edit file'
  if (lowerName.includes('grep')) return 'Search file contents'
  if (lowerName.includes('ls') || lowerName.includes('list')) return 'List directory'
  if (lowerName.includes('bash') || lowerName.includes('shell') || lowerName.includes('terminal')) {
    return 'Run shell command'
  }
  if (lowerName.includes('browser')) return 'Browser automation'
  if (lowerName.includes('search')) return 'Search'
  if (lowerName.includes('glob')) return 'Find files by pattern'
  
  return name
}

// ============================================================================
// Tool Definition Compressor Service
// ============================================================================

class ToolDefinitionCompressorImpl {
  private config: ToolDefinitionCompressionConfig
  private recentlyUsedTools: string[] = []
  private maxRecentTools = 100

  constructor(config: ToolDefinitionCompressionConfig = DEFAULT_TOOL_COMPRESSION_CONFIG) {
    this.config = config
  }

  /**
   * Compress a set of tool definitions
   */
  compress(tools: ToolDefinition[]): CompressedToolSet {
    if (tools.length === 0) {
      return {
        tools: [],
        referenceMap: new Map(),
        tokensSaved: 0,
        originalCount: 0,
        compressedCount: 0,
      }
    }
    
    const originalCount = tools.length
    const originalTokens = this.estimateToolTokens(tools)
    
    let processedTools = [...tools]
    
    // Step 1: Deduplicate
    if (this.config.deduplicateTools) {
      processedTools = this.deduplicateTools(processedTools)
    }
    
    // Step 2: Compress schemas
    if (this.config.compressSchemas) {
      processedTools = processedTools.map(tool => this.compressTool(tool))
    }
    
    // Step 3: Limit to max tools (prioritize recently used)
    if (processedTools.length > this.config.maxToolDefinitions) {
      processedTools = this.prioritizeTools(processedTools)
    }
    
    const compressedTokens = this.estimateToolTokens(processedTools)
    
    return {
      tools: processedTools,
      referenceMap: new Map(), // For future use with references
      tokensSaved: originalTokens - compressedTokens,
      originalCount,
      compressedCount: processedTools.length,
    }
  }

  /**
   * Deduplicate tool definitions
   */
  private deduplicateTools(tools: ToolDefinition[]): ToolDefinition[] {
    const seen = new Map<string, ToolDefinition>()
    
    for (const tool of tools) {
      const key = tool.name
      if (!seen.has(key)) {
        seen.set(key, tool)
      }
      // If duplicate, keep the one with more complete definition
      else {
        const existing = seen.get(key)!
        const existingSize = JSON.stringify(existing).length
        const newSize = JSON.stringify(tool).length
        if (newSize > existingSize) {
          seen.set(key, tool)
        }
      }
    }
    
    return Array.from(seen.values())
  }

  /**
   * Compress a single tool definition
   */
  private compressTool(tool: ToolDefinition): ToolDefinition {
    const compressed: ToolDefinition = { name: tool.name }
    
    // Compress or abbreviate description
    if (tool.description) {
      if (isWellKnownTool(tool.name)) {
        compressed.description = getAbbreviatedDescription(tool.name)
      } else if (tool.description.length > 200) {
        // Keep first sentence for long descriptions
        const firstSentence = tool.description.split(/[.!?]\s/)[0]
        compressed.description = firstSentence ? firstSentence + '.' : tool.description.slice(0, 200) + '...'
      } else {
        compressed.description = tool.description
      }
    }
    
    // Compress parameters schema
    if (tool.parameters) {
      compressed.parameters = compressSchema(
        tool.parameters,
        isWellKnownTool(tool.name) // Aggressive compression for well-known tools
      )
    }
    
    // Preserve MCP metadata
    if (tool.isMcp !== undefined) compressed.isMcp = tool.isMcp
    if (tool.mcpServerId) compressed.mcpServerId = tool.mcpServerId
    
    return compressed
  }

  /**
   * Prioritize tools, keeping recently used and limiting total
   */
  private prioritizeTools(tools: ToolDefinition[]): ToolDefinition[] {
    // Score tools: recently used get higher priority
    const scored = tools.map((tool, originalIndex) => {
      const recentIndex = this.recentlyUsedTools.indexOf(tool.name)
      const recencyScore = recentIndex >= 0 
        ? (this.maxRecentTools - recentIndex) * 10 
        : 0
      
      // Boost well-known tools
      const wellKnownBoost = isWellKnownTool(tool.name) ? 100 : 0
      
      return {
        tool,
        score: recencyScore + wellKnownBoost - originalIndex * 0.01,
      }
    })
    
    // Sort by score descending
    scored.sort((a, b) => b.score - a.score)
    
    // Keep top N
    return scored.slice(0, this.config.maxToolDefinitions).map(s => s.tool)
  }

  /**
   * Record that a tool was used (for prioritization)
   */
  recordToolUsage(toolName: string): void {
    // Remove if already in list
    const existingIndex = this.recentlyUsedTools.indexOf(toolName)
    if (existingIndex >= 0) {
      this.recentlyUsedTools.splice(existingIndex, 1)
    }
    
    // Add to front
    this.recentlyUsedTools.unshift(toolName)
    
    // Trim to max
    if (this.recentlyUsedTools.length > this.maxRecentTools) {
      this.recentlyUsedTools = this.recentlyUsedTools.slice(0, this.maxRecentTools)
    }
  }

  /**
   * Estimate token count for tool definitions
   */
  estimateToolTokens(tools: ToolDefinition[]): number {
    let total = 0
    for (const tool of tools) {
      total += estimateTokens(tool.name)
      total += estimateTokens(tool.description ?? '')
      total += estimateTokens(JSON.stringify(tool.parameters ?? {}))
      total += 20 // Overhead per tool
    }
    return total
  }

  /**
   * Check if compression would be beneficial
   */
  shouldCompress(tools: ToolDefinition[]): boolean {
    return tools.length > this.config.maxToolDefinitions ||
      this.estimateToolTokens(tools) > 5000 // Threshold for compression benefit
  }

  /**
   * Get compression estimate
   */
  estimateCompression(tools: ToolDefinition[]): {
    currentTokens: number
    estimatedTokens: number
    estimatedSavings: number
    wouldRemoveTools: number
  } {
    const currentTokens = this.estimateToolTokens(tools)
    
    // Simulate compression
    const uniqueTools = this.deduplicateTools(tools)
    const compressedTools = uniqueTools.map(t => this.compressTool(t))
    const limitedTools = compressedTools.length > this.config.maxToolDefinitions
      ? compressedTools.slice(0, this.config.maxToolDefinitions)
      : compressedTools
    
    const estimatedTokens = this.estimateToolTokens(limitedTools)
    
    return {
      currentTokens,
      estimatedTokens,
      estimatedSavings: currentTokens - estimatedTokens,
      wouldRemoveTools: tools.length - limitedTools.length,
    }
  }

  /**
   * Update configuration
   */
  setConfig(config: Partial<ToolDefinitionCompressionConfig>): void {
    this.config = { ...this.config, ...config }
  }

  /**
   * Get current configuration
   */
  getConfig(): ToolDefinitionCompressionConfig {
    return { ...this.config }
  }

  /**
   * Clear recently used tools cache
   */
  clearUsageHistory(): void {
    this.recentlyUsedTools = []
  }
}

// ============================================================================
// Singleton Export
// ============================================================================

export const ToolDefinitionCompressor = new ToolDefinitionCompressorImpl()

// Export class for testing
export { ToolDefinitionCompressorImpl }

// Export helpers for testing
export { compressSchema, hashToolDefinition, isWellKnownTool, getAbbreviatedDescription }
