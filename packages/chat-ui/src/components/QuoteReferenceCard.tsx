'use client'

import * as React from 'react'
import { LetterText as TextInitial } from 'lucide-react'

import { AttachmentCard } from './AttachmentCard'

type QuoteReferenceCardProps = {
  text: string
  onRemove?: () => void
}

const MAX_DISPLAY_TEXT_LENGTH = 20

export function middleTruncateText(text: string): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (normalized.length <= MAX_DISPLAY_TEXT_LENGTH) return normalized

  const words = normalized.split(' ')
  if (words.length === 1) return `${normalized.slice(0, 8)}…${normalized.slice(-8)}`

  const start = words.slice(0, Math.min(2, words.length - 1)).join(' ')
  return `${start}…${words.at(-1)}`
}

export function QuoteReferenceCard({ text, onRemove }: QuoteReferenceCardProps) {
  const displayText = middleTruncateText(text)

  return (
    <AttachmentCard
      title={displayText}
      titleAttribute={text}
      subtitle="Selected Text"
      leading={<TextInitial className="h-4 w-4" strokeWidth={1.6} />}
      leadingClassName="text-neutral-400 dark:text-neutral-500"
      onRemove={onRemove}
      removeLabel="Remove selected text"
    />
  )
}
