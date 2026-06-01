import { describe, expect, it } from 'vitest'

import { preprocessThinkingText } from '../streamingTextUtils'

describe('preprocessThinkingText', () => {
  it('preserves consecutive bold thinking headings separated by paragraphs', () => {
    const input = [
      '**Evaluating course recommendations**',
      '',
      'I should compare recent Course Critique rows before recommending sections.',
      '',
      '**Listing recommended professors**',
      '',
      'I have gathered a list of professor signals.',
      '',
      '**Analyzing credit requirements**',
      '',
      'I need to check whether the extra course credits cover the shortfall.',
    ].join('\n')

    const output = preprocessThinkingText(input)

    expect(output).toContain('**Evaluating course recommendations**')
    expect(output).toContain('**Listing recommended professors**')
    expect(output).toContain('**Analyzing credit requirements**')
    expect(output).not.toContain('\n\nListing recommended professors**')
    expect(output).not.toContain('\n\nAnalyzing credit requirements**')
  })

  it('still separates single-line bold text from following inline content', () => {
    expect(preprocessThinkingText('**Heading**Next sentence.')).toBe('**Heading**\n\nNext sentence.')
  })

  it('does not repair bold markdown by matching across line breaks', () => {
    const input = [
      '**First heading**',
      '',
      '**Second heading**',
      'Body.',
    ].join('\n')

    expect(preprocessThinkingText(input)).toBe([
      '**First heading**',
      '',
      '**Second heading**',
      'Body.',
    ].join('\n'))
  })
})
