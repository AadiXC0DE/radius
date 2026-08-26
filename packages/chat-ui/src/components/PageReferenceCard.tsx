'use client'

import * as React from 'react'

import { AttachmentCard } from './AttachmentCard'

type PageReferenceCardProps = {
  title: string
  subtitle?: string
  icon?: React.ReactNode
  elevation?: 'subtle' | 'none'
  onRemove?: () => void
}

export function PageReferenceCard({
  title,
  subtitle,
  icon,
  elevation = 'subtle',
  onRemove,
}: PageReferenceCardProps) {
  return (
    <AttachmentCard
      title={title}
      subtitle={subtitle}
      subtitleAttribute={subtitle}
      leading={icon}
      elevation={elevation === 'none' ? 'default' : 'subtle'}
      onRemove={onRemove}
      removeLabel="Remove page reference"
    />
  )
}
