'use client'

import * as React from 'react'
import { Box, Image, Move, GripVertical, AlertCircle, Type, X, Terminal } from 'lucide-react'
import { NodeViewWrapper } from '@tiptap/react'
import type { ReactNodeViewProps } from '@tiptap/react'

export type MentionNodeAttrs = {
  label: string
  path?: string
  id: string
  startLine?: number
  endLine?: number
  statusColor?: string
  commandId?: string
}

export type MentionNodePresentation = {
  icon?: React.ReactNode
  className?: string
  text?: React.ReactNode
  removable?: boolean
}

type MentionNodeViewProps = ReactNodeViewProps & {
  resolvePresentation?: (attrs: MentionNodeAttrs) => MentionNodePresentation | null
}

const baseClassName = 'mention inline-flex items-center gap-1 px-1.5 py-0.5 my-0.25 rounded-md text-sm'
const defaultClassName = `${baseClassName} bg-blue-100 hover:bg-blue-200 dark:bg-blue-900/50 dark:hover:bg-blue-800/70 text-neutral-900 dark:text-neutral-100`
const screenshotClassName = `${baseClassName} bg-purple-100 hover:bg-purple-200 dark:bg-purple-900/50 dark:hover:bg-purple-800/70 text-purple-900 dark:text-purple-100`
const errorClassName = `${baseClassName} bg-red-100 hover:bg-red-200 dark:bg-red-900/50 dark:hover:bg-red-800/70 text-red-900 dark:text-red-100`
const commandClassName = `${baseClassName} bg-[#F2E7CD] hover:bg-[#E8D6A8] dark:bg-[#493D2D] dark:hover:bg-[#5C4E3A] text-neutral-900 dark:text-neutral-100`

function defaultPresentation(attrs: MentionNodeAttrs): MentionNodePresentation {
  if (attrs.path === 'move-tool-changes') {
    return { icon: <Move className="h-4 w-4" />, className: defaultClassName, text: attrs.label, removable: false }
  }
  if (attrs.path === 'move-tool-reorder') {
    return { icon: <GripVertical className="h-4 w-4" />, className: defaultClassName, text: attrs.label, removable: false }
  }
  if (attrs.path === 'move-tool-text') {
    return { icon: <Type className="h-4 w-4" />, className: defaultClassName, text: attrs.label, removable: false }
  }
  if (attrs.path === 'dev-error-fix') {
    return { icon: <AlertCircle className="h-4 w-4" />, className: errorClassName, text: attrs.label, removable: true }
  }
  if (attrs.path === 'command') {
    return { className: commandClassName, text: attrs.label, removable: false }
  }
  if (attrs.path === 'screenshot') {
    return { icon: <Image className="h-4 w-4" />, className: `${screenshotClassName} max-w-[180px]`, text: 'Image', removable: true }
  }
  if (attrs.path === 'dom-element') {
    return { icon: <Box className="h-4 w-4" />, className: defaultClassName, text: attrs.label, removable: true }
  }
  return { icon: <Terminal className="h-4 w-4" />, className: defaultClassName, text: attrs.label, removable: true }
}

export function MentionNodeView({
  node,
  deleteNode,
  resolvePresentation,
}: MentionNodeViewProps) {
  const attrs = node.attrs as MentionNodeAttrs
  const presentation = resolvePresentation?.(attrs) ?? defaultPresentation(attrs)

  const handleDelete = (event: React.MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    deleteNode()
  }

  return (
    <NodeViewWrapper
      as="span"
      className={`${presentation.className ?? defaultClassName} group cursor-pointer transition-colors duration-100`}
    >
      {presentation.icon || presentation.removable ? (
        <button
          type="button"
          onClick={presentation.removable ? handleDelete : undefined}
          className="relative flex h-3.5 w-3.5 shrink-0 items-center justify-center cursor-pointer text-current"
          aria-label={presentation.removable ? 'Remove mention' : undefined}
        >
          {presentation.icon ? (
            <span
              className={`flex items-center justify-center ${
                presentation.removable
                  ? 'transition-opacity duration-100 group-hover:opacity-0'
                  : ''
              }`}
            >
              {presentation.icon}
            </span>
          ) : null}
          {presentation.removable ? (
            <X
              className={`absolute inset-0 m-auto h-3.5 w-3.5 transition-opacity duration-100 text-neutral-900 dark:text-neutral-100 ${
                presentation.icon ? 'opacity-0 group-hover:opacity-100' : ''
              }`}
            />
          ) : null}
        </button>
      ) : null}
      <span className="min-w-0">{presentation.text ?? attrs.label}</span>
    </NodeViewWrapper>
  )
}
