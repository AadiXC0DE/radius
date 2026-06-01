/**
 * Conversation Summarizer
 * 
 * Generates concise summaries of older conversation history to save context.
 * Preserves key information like file paths mentioned, decisions made,
 * and important tool outcomes.
 */

import type { ChatMessageLike } from '@inspector/contracts'
import type { ConversationSummary, SummarizationOptions } from './types'
import { estimateTokens } from './token-counter'
import { createLogger } from '@inspector/logger'

const log = createLogger('chat')

// ============================================================================
// Constants
// ============================================================================

/**
 * Maximum characters for local summary generation
 * Longer conversations should use the model for summarization
 */
const MAX_LOCAL_SUMMARY_INPUT_CHARS = 10000

/**
 * Target summary length in characters
 */
const TARGET_SUMMARY_CHARS = 2000

// ============================================================================
// Summarization Helpers
// ============================================================================

/**
 * Extract text content from a message
 */
function extractMessageText(message: ChatMessageLike): string {
  const textParts: string[] = []
  
  for (const part of message.parts ?? []) {
    if (part.type === 'text') {
      const textPart = part as { text?: string }
      if (textPart.text) {
        textParts.push(textPart.text)
      }
    }
  }
  
  return textParts.join('\n')
}

/**
 * Extract file paths mentioned in messages
 */
function extractFilePaths(messages: ChatMessageLike[]): string[] {
  const paths = new Set<string>()
  
  for (const message of messages) {
    for (const part of message.parts ?? []) {
      // Check for read/edit tool results
      if (part.type === 'data-readResult' || part.type === 'data-editResult') {
        const data = (part as { data?: { path?: string } }).data
        if (data?.path) paths.add(data.path)
      }
      
      // Check for grep results
      if (part.type === 'data-grepResult') {
        const data = (part as { data?: { args?: { path?: string } } }).data
        if (data?.args?.path) paths.add(data.args.path)
      }
      
      // Check for normalized agent events with file operations
      if (part.type === 'data-normalizedAgentEvent') {
        const event = (part as { data?: { toolName?: string; args?: { path?: string } } }).data
        if (event?.args?.path) paths.add(event.args.path)
      }
      
      // Look for paths in text (simple heuristic)
      if (part.type === 'text') {
        const text = (part as { text?: string }).text ?? ''
        // Match common path patterns
        const pathMatches = text.match(/(?:^|[\s"'`])([./~][a-zA-Z0-9_\-./]+\.[a-zA-Z]+)/g)
        if (pathMatches) {
          for (const match of pathMatches) {
            const cleanPath = match.trim().replace(/^["'`]|["'`]$/g, '')
            if (cleanPath.length > 2 && cleanPath.includes('.')) {
              paths.add(cleanPath)
            }
          }
        }
      }
    }
  }
  
  return Array.from(paths)
}

/**
 * Extract key decisions or outcomes from messages
 */
function extractKeyPoints(messages: ChatMessageLike[]): string[] {
  const points: string[] = []
  
  for (const message of messages) {
    if (message.role !== 'assistant') continue
    
    const text = extractMessageText(message)
    if (!text) continue
    
    // Look for decision-like phrases
    const decisionPatterns = [
      /I (?:will|have|am going to|decided to|recommend) ([^.!?]+[.!?])/gi,
      /(?:implemented|created|fixed|updated|added|removed|changed) ([^.!?]+[.!?])/gi,
      /The (?:solution|fix|approach|implementation) (?:is|was) ([^.!?]+[.!?])/gi,
    ]
    
    for (const pattern of decisionPatterns) {
      const matches = text.matchAll(pattern)
      for (const match of matches) {
        const point = match[0].trim()
        if (point.length > 20 && point.length < 200) {
          points.push(point)
        }
      }
    }
  }
  
  // Deduplicate and limit
  const uniquePoints = [...new Set(points)]
  return uniquePoints.slice(0, 10)
}

/**
 * Extract tool outcomes (successes/failures)
 */
function extractToolOutcomes(messages: ChatMessageLike[]): string[] {
  const outcomes: string[] = []
  
  for (const message of messages) {
    for (const part of message.parts ?? []) {
      // Check for edit results
      if (part.type === 'data-editResult') {
        const data = (part as {
          data?: {
            path?: string
            linesAdded?: number
            linesRemoved?: number
            newFile?: boolean
          }
        }).data
        
        if (data?.path) {
          if (data.newFile) {
            outcomes.push(`Created new file: ${data.path}`)
          } else if (data.linesAdded || data.linesRemoved) {
            outcomes.push(
              `Modified ${data.path} (+${data.linesAdded ?? 0}/-${data.linesRemoved ?? 0} lines)`
            )
          }
        }
      }
      
      // Check for normalized agent events with completed status
      if (part.type === 'data-normalizedAgentEvent') {
        const event = (part as {
          data?: {
            type?: string
            subtype?: string
            toolName?: string
            toolLabel?: string
          }
        }).data
        
        if (event?.type === 'tool_call' && event.subtype === 'completed') {
          if (event.toolName && !['grep', 'read', 'ls'].includes(event.toolName)) {
            outcomes.push(`Completed: ${event.toolLabel || event.toolName}`)
          }
        }
      }
    }
  }
  
  // Deduplicate and limit
  const uniqueOutcomes = [...new Set(outcomes)]
  return uniqueOutcomes.slice(0, 15)
}

// ============================================================================
// Local Summarizer (No Model Required)
// ============================================================================

/**
 * Generate a summary locally without calling a model
 * Good for shorter conversations or when model is unavailable
 */
function generateLocalSummary(
  messages: ChatMessageLike[],
  targetChars: number = TARGET_SUMMARY_CHARS
): string {
  const sections: string[] = []
  
  // Count exchanges
  const userMessages = messages.filter(m => m.role === 'user').length
  const assistantMessages = messages.filter(m => m.role === 'assistant').length
  sections.push(`Conversation with ${userMessages} user messages and ${assistantMessages} assistant responses.`)
  
  // Add file paths
  const filePaths = extractFilePaths(messages)
  if (filePaths.length > 0) {
    const pathsToShow = filePaths.slice(0, 10)
    sections.push(`\nFiles mentioned/modified:\n${pathsToShow.map(p => `- ${p}`).join('\n')}`)
    if (filePaths.length > 10) {
      sections.push(`  ... and ${filePaths.length - 10} more files`)
    }
  }
  
  // Add tool outcomes
  const outcomes = extractToolOutcomes(messages)
  if (outcomes.length > 0) {
    sections.push(`\nKey actions:\n${outcomes.map(o => `- ${o}`).join('\n')}`)
  }
  
  // Add key points
  const keyPoints = extractKeyPoints(messages)
  if (keyPoints.length > 0) {
    sections.push(`\nKey points:\n${keyPoints.slice(0, 5).map(p => `- ${p}`).join('\n')}`)
  }
  
  // Get first user message as context
  const firstUserMsg = messages.find(m => m.role === 'user')
  if (firstUserMsg) {
    const text = extractMessageText(firstUserMsg).slice(0, 200)
    if (text) {
      sections.push(`\nOriginal request: "${text}${text.length >= 200 ? '...' : ''}"`)
    }
  }
  
  let summary = sections.join('\n')
  
  // Truncate if too long
  if (summary.length > targetChars) {
    summary = summary.slice(0, targetChars - 3) + '...'
  }
  
  return summary
}

// ============================================================================
// Conversation Summarizer Service
// ============================================================================

class ConversationSummarizerImpl {
  /**
   * Generate a summary of messages
   * Uses local summarization for shorter conversations,
   * falls back to local for longer ones if no model callback is provided
   */
  async generateSummary(
    messages: ChatMessageLike[],
    options: SummarizationOptions,
    modelSummarize?: (prompt: string) => Promise<string>
  ): Promise<ConversationSummary> {
    if (messages.length === 0) {
      throw new Error('Cannot summarize empty message list')
    }
    
    const lastMessage = messages[messages.length - 1]
    const firstMessageAfterSummaryId =
      options.firstMessageAfterSummaryId ?? messages[0].id
    
    // Calculate total input size
    let totalChars = 0
    for (const msg of messages) {
      totalChars += extractMessageText(msg).length
    }
    
    let summary: string
    
    // Use local summarization for shorter conversations or when no model is available
    if (totalChars <= MAX_LOCAL_SUMMARY_INPUT_CHARS || !modelSummarize) {
      summary = generateLocalSummary(messages)
    } else {
      // Use model for longer conversations
      const prompt = this.buildSummarizationPrompt(messages)
      try {
        summary = await modelSummarize(prompt)
      } catch (error) {
        log.warn('[ConversationSummarizer] Model summarization failed, falling back to local:', error)
        summary = generateLocalSummary(messages)
      }
    }
    
    // Calculate token count for the summary
    const summaryTokenCount = estimateTokens(summary)
    
    return {
      summary,
      truncationLastBubbleIdInclusive: lastMessage.id,
      clientShouldStartSendingFromInclusiveBubbleId: firstMessageAfterSummaryId,
      includesToolResults: this.checkForToolResults(messages),
      createdAt: Date.now(),
      summaryTokenCount,
    }
  }

  /**
   * Build a prompt for model-based summarization
   */
  private buildSummarizationPrompt(messages: ChatMessageLike[]): string {
    const conversationText = messages
      .map(msg => {
        const role = msg.role === 'user' ? 'User' : 'Assistant'
        const text = extractMessageText(msg)
        return `${role}: ${text.slice(0, 1000)}${text.length > 1000 ? '...' : ''}`
      })
      .join('\n\n')
    
    return `Summarize this conversation concisely, preserving:
1. Key files mentioned or modified
2. Important decisions made
3. Actions taken and their outcomes
4. Any unresolved issues or next steps

Keep the summary under 500 words. Focus on what the user asked for and what was accomplished.

Conversation:
${conversationText}

Summary:`
  }

  /**
   * Check if messages contain tool results
   */
  private checkForToolResults(messages: ChatMessageLike[]): boolean {
    for (const message of messages) {
      for (const part of message.parts ?? []) {
        if (
          part.type === 'tool-result' ||
          part.type === 'data-readResult' ||
          part.type === 'data-editResult' ||
          part.type === 'data-grepResult' ||
          part.type === 'data-lsResult'
        ) {
          return true
        }
      }
    }
    return false
  }

  /**
   * Create a summary message to prepend to conversation
   */
  createSummaryMessage(summary: ConversationSummary): ChatMessageLike {
    return {
      id: `summary-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      role: 'system' as const,
      parts: [
        {
          type: 'text',
          text: `[Previous conversation summary]\n\n${summary.summary}`,
        },
      ],
      metadata: {
        createdAt: summary.createdAt,
      },
    }
  }

  /**
   * Merge an existing summary with new messages
   */
  async extendSummary(
    existingSummary: ConversationSummary,
    newMessages: ChatMessageLike[],
    options: SummarizationOptions,
    modelSummarize?: (prompt: string) => Promise<string>
  ): Promise<ConversationSummary> {
    if (newMessages.length === 0) {
      return existingSummary
    }
    
    // Generate summary for new messages
    const newSummary = await this.generateSummary(newMessages, options, modelSummarize)
    
    // Combine summaries
    const combinedText = `${existingSummary.summary}\n\n[Continued...]\n\n${newSummary.summary}`
    
    // If combined is too long, truncate the older part
    const maxChars = TARGET_SUMMARY_CHARS * 1.5
    let finalSummary = combinedText
    if (combinedText.length > maxChars) {
      // Keep more of the recent summary
      const oldPortion = existingSummary.summary.slice(0, Math.floor(maxChars * 0.3))
      const newPortion = newSummary.summary.slice(0, Math.floor(maxChars * 0.7))
      finalSummary = `${oldPortion}\n\n[...earlier context truncated...]\n\n${newPortion}`
    }
    
    return {
      summary: finalSummary,
      truncationLastBubbleIdInclusive: newSummary.truncationLastBubbleIdInclusive,
      clientShouldStartSendingFromInclusiveBubbleId: newSummary.clientShouldStartSendingFromInclusiveBubbleId,
      includesToolResults: existingSummary.includesToolResults || newSummary.includesToolResults,
      createdAt: Date.now(),
      summaryTokenCount: estimateTokens(finalSummary),
    }
  }
}

// ============================================================================
// Singleton Export
// ============================================================================

export const ConversationSummarizer = new ConversationSummarizerImpl()

// Export class for testing
export { ConversationSummarizerImpl }

// Export helpers for testing
export { extractFilePaths, extractKeyPoints, extractToolOutcomes, generateLocalSummary }
