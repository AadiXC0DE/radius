/**
 * Tool Definition Compressor
 *
 * Deduplicates and compresses tool definitions to save context.
 * MCP tools are especially verbose, so this can save significant tokens.
 */
import { DEFAULT_TOOL_COMPRESSION_CONFIG } from './config';
import { estimateTokens } from './token-counter';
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
];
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
]);
// ============================================================================
// Compression Helpers
// ============================================================================
/**
 * Generate a hash for a tool definition (for deduplication)
 */
function hashToolDefinition(tool) {
    const key = JSON.stringify({
        name: tool.name,
        params: tool.parameters,
    });
    // Simple hash function
    let hash = 0;
    for (let i = 0; i < key.length; i++) {
        const char = key.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash & hash; // Convert to 32-bit integer
    }
    return hash.toString(36);
}
/**
 * Compress a JSON schema by removing verbose properties
 */
function compressSchema(schema, aggressive = false) {
    if (!schema || typeof schema !== 'object')
        return schema;
    const compressed = {};
    for (const [key, value] of Object.entries(schema)) {
        // Skip properties we want to strip
        if (SCHEMA_PROPERTIES_TO_STRIP.includes(key)) {
            // Special case: keep short enums
            if (key === 'enum' && Array.isArray(value) && value.length <= 10) {
                compressed[key] = value;
            }
            continue;
        }
        // Strip verbose descriptions in aggressive mode
        if (aggressive && key === 'description' && typeof value === 'string') {
            // Keep only first sentence
            const firstSentence = value.split(/[.!?]\s/)[0];
            if (firstSentence && firstSentence.length < value.length - 10) {
                compressed[key] = firstSentence + '.';
            }
            else {
                compressed[key] = value;
            }
            continue;
        }
        // Recursively compress nested objects
        if (value && typeof value === 'object') {
            if (Array.isArray(value)) {
                compressed[key] = value.map(item => typeof item === 'object' && item !== null
                    ? compressSchema(item, aggressive)
                    : item);
            }
            else {
                compressed[key] = compressSchema(value, aggressive);
            }
        }
        else {
            compressed[key] = value;
        }
    }
    return compressed;
}
/**
 * Check if a tool is well-known (can use abbreviated description)
 */
function isWellKnownTool(name) {
    const lowerName = name.toLowerCase();
    return WELL_KNOWN_TOOLS.has(lowerName) ||
        Array.from(WELL_KNOWN_TOOLS).some(known => lowerName.includes(known));
}
/**
 * Get abbreviated description for well-known tools
 */
function getAbbreviatedDescription(name) {
    const lowerName = name.toLowerCase();
    if (lowerName.includes('read'))
        return 'Read file contents';
    if (lowerName.includes('write'))
        return 'Write file contents';
    if (lowerName.includes('edit') || lowerName.includes('str_replace'))
        return 'Edit file';
    if (lowerName.includes('grep'))
        return 'Search file contents';
    if (lowerName.includes('ls') || lowerName.includes('list'))
        return 'List directory';
    if (lowerName.includes('bash') || lowerName.includes('shell') || lowerName.includes('terminal')) {
        return 'Run shell command';
    }
    if (lowerName.includes('browser'))
        return 'Browser automation';
    if (lowerName.includes('search'))
        return 'Search';
    if (lowerName.includes('glob'))
        return 'Find files by pattern';
    return name;
}
// ============================================================================
// Tool Definition Compressor Service
// ============================================================================
class ToolDefinitionCompressorImpl {
    config;
    recentlyUsedTools = [];
    maxRecentTools = 100;
    constructor(config = DEFAULT_TOOL_COMPRESSION_CONFIG) {
        this.config = config;
    }
    /**
     * Compress a set of tool definitions
     */
    compress(tools) {
        if (tools.length === 0) {
            return {
                tools: [],
                referenceMap: new Map(),
                tokensSaved: 0,
                originalCount: 0,
                compressedCount: 0,
            };
        }
        const originalCount = tools.length;
        const originalTokens = this.estimateToolTokens(tools);
        let processedTools = [...tools];
        // Step 1: Deduplicate
        if (this.config.deduplicateTools) {
            processedTools = this.deduplicateTools(processedTools);
        }
        // Step 2: Compress schemas
        if (this.config.compressSchemas) {
            processedTools = processedTools.map(tool => this.compressTool(tool));
        }
        // Step 3: Limit to max tools (prioritize recently used)
        if (processedTools.length > this.config.maxToolDefinitions) {
            processedTools = this.prioritizeTools(processedTools);
        }
        const compressedTokens = this.estimateToolTokens(processedTools);
        return {
            tools: processedTools,
            referenceMap: new Map(), // For future use with references
            tokensSaved: originalTokens - compressedTokens,
            originalCount,
            compressedCount: processedTools.length,
        };
    }
    /**
     * Deduplicate tool definitions
     */
    deduplicateTools(tools) {
        const seen = new Map();
        for (const tool of tools) {
            const key = tool.name;
            if (!seen.has(key)) {
                seen.set(key, tool);
            }
            // If duplicate, keep the one with more complete definition
            else {
                const existing = seen.get(key);
                const existingSize = JSON.stringify(existing).length;
                const newSize = JSON.stringify(tool).length;
                if (newSize > existingSize) {
                    seen.set(key, tool);
                }
            }
        }
        return Array.from(seen.values());
    }
    /**
     * Compress a single tool definition
     */
    compressTool(tool) {
        const compressed = { name: tool.name };
        // Compress or abbreviate description
        if (tool.description) {
            if (isWellKnownTool(tool.name)) {
                compressed.description = getAbbreviatedDescription(tool.name);
            }
            else if (tool.description.length > 200) {
                // Keep first sentence for long descriptions
                const firstSentence = tool.description.split(/[.!?]\s/)[0];
                compressed.description = firstSentence ? firstSentence + '.' : tool.description.slice(0, 200) + '...';
            }
            else {
                compressed.description = tool.description;
            }
        }
        // Compress parameters schema
        if (tool.parameters) {
            compressed.parameters = compressSchema(tool.parameters, isWellKnownTool(tool.name) // Aggressive compression for well-known tools
            );
        }
        // Preserve MCP metadata
        if (tool.isMcp !== undefined)
            compressed.isMcp = tool.isMcp;
        if (tool.mcpServerId)
            compressed.mcpServerId = tool.mcpServerId;
        return compressed;
    }
    /**
     * Prioritize tools, keeping recently used and limiting total
     */
    prioritizeTools(tools) {
        // Score tools: recently used get higher priority
        const scored = tools.map((tool, originalIndex) => {
            const recentIndex = this.recentlyUsedTools.indexOf(tool.name);
            const recencyScore = recentIndex >= 0
                ? (this.maxRecentTools - recentIndex) * 10
                : 0;
            // Boost well-known tools
            const wellKnownBoost = isWellKnownTool(tool.name) ? 100 : 0;
            return {
                tool,
                score: recencyScore + wellKnownBoost - originalIndex * 0.01,
            };
        });
        // Sort by score descending
        scored.sort((a, b) => b.score - a.score);
        // Keep top N
        return scored.slice(0, this.config.maxToolDefinitions).map(s => s.tool);
    }
    /**
     * Record that a tool was used (for prioritization)
     */
    recordToolUsage(toolName) {
        // Remove if already in list
        const existingIndex = this.recentlyUsedTools.indexOf(toolName);
        if (existingIndex >= 0) {
            this.recentlyUsedTools.splice(existingIndex, 1);
        }
        // Add to front
        this.recentlyUsedTools.unshift(toolName);
        // Trim to max
        if (this.recentlyUsedTools.length > this.maxRecentTools) {
            this.recentlyUsedTools = this.recentlyUsedTools.slice(0, this.maxRecentTools);
        }
    }
    /**
     * Estimate token count for tool definitions
     */
    estimateToolTokens(tools) {
        let total = 0;
        for (const tool of tools) {
            total += estimateTokens(tool.name);
            total += estimateTokens(tool.description ?? '');
            total += estimateTokens(JSON.stringify(tool.parameters ?? {}));
            total += 20; // Overhead per tool
        }
        return total;
    }
    /**
     * Check if compression would be beneficial
     */
    shouldCompress(tools) {
        return tools.length > this.config.maxToolDefinitions ||
            this.estimateToolTokens(tools) > 5000; // Threshold for compression benefit
    }
    /**
     * Get compression estimate
     */
    estimateCompression(tools) {
        const currentTokens = this.estimateToolTokens(tools);
        // Simulate compression
        const uniqueTools = this.deduplicateTools(tools);
        const compressedTools = uniqueTools.map(t => this.compressTool(t));
        const limitedTools = compressedTools.length > this.config.maxToolDefinitions
            ? compressedTools.slice(0, this.config.maxToolDefinitions)
            : compressedTools;
        const estimatedTokens = this.estimateToolTokens(limitedTools);
        return {
            currentTokens,
            estimatedTokens,
            estimatedSavings: currentTokens - estimatedTokens,
            wouldRemoveTools: tools.length - limitedTools.length,
        };
    }
    /**
     * Update configuration
     */
    setConfig(config) {
        this.config = { ...this.config, ...config };
    }
    /**
     * Get current configuration
     */
    getConfig() {
        return { ...this.config };
    }
    /**
     * Clear recently used tools cache
     */
    clearUsageHistory() {
        this.recentlyUsedTools = [];
    }
}
// ============================================================================
// Singleton Export
// ============================================================================
export const ToolDefinitionCompressor = new ToolDefinitionCompressorImpl();
// Export class for testing
export { ToolDefinitionCompressorImpl };
// Export helpers for testing
export { compressSchema, hashToolDefinition, isWellKnownTool, getAbbreviatedDescription };
