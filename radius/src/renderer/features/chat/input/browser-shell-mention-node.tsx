import * as React from 'react'
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react'
import { Cuboid, Layers, LayoutGrid, X } from 'lucide-react'

import { BrowserShellFileIcon } from './browser-shell-file-icon'
import { BrowserShellTabFavicon } from './browser-shell-tab-favicon'
import { BROWSER_SHELL_MENTION_PATHS } from './browser-shell-mention-paths.ts'

type MentionAttrs = {
  label?: string
  path?: string
  id?: string
  commandId?: string
  favicon?: string
  url?: string
}

type MentionPresentation = {
  icon?: React.ReactNode
  className?: string
  text?: React.ReactNode
  removable?: boolean
}

const baseClassName = 'mention inline-flex items-center gap-1 px-1.5 py-0.5 my-0.25 rounded-md text-sm'
const inlineMentionClassName =
  'mention browser-shell-inline-mention inline-flex items-baseline gap-1 bg-transparent p-0 text-sm leading-5'
const mutedHoverBg =
  'hover:bg-[color-mix(in_srgb,var(--chat-browser-accent)_14%,var(--chat-surface-muted))]'
const mutedClassName = `${baseClassName} bg-[var(--chat-surface-muted)] ${mutedHoverBg} text-[var(--chat-message-text)]`
const skillClassName = `${inlineMentionClassName} browser-shell-skill-mention text-[var(--chat-browser-link)] max-w-[220px]`
const browserTabClassName = `${inlineMentionClassName} browser-shell-tab-mention text-[var(--chat-toolbar-icon)] max-w-[220px]`
const fileMentionClassName = `${inlineMentionClassName} browser-shell-file-mention text-[var(--chat-browser-link)] max-w-[220px]`
const groupedMentionClassName = `${baseClassName} bg-[var(--chat-surface-muted)] ${mutedHoverBg} text-[var(--chat-browser-link)] max-w-[220px]`

function BrowserShellMentionText({
  label,
  shimmer = false,
}: {
  label: string
  shimmer?: boolean
}) {
  const [isShimmering, setIsShimmering] = React.useState(shimmer)

  return (
    <span
      className={`browser-shell-mention-text${isShimmering ? ' browser-shell-mention-text-shimmer' : ''}`}
      title={label}
      onAnimationEnd={isShimmering ? () => setIsShimmering(false) : undefined}
    >
      {label}
    </span>
  )
}

function truncatedText(label: string, options: { shimmer?: boolean } = {}): React.ReactNode {
  return <BrowserShellMentionText label={label} shimmer={options.shimmer} />
}

function skillLabel(attrs: MentionAttrs): string {
  return (attrs.label ?? attrs.commandId ?? attrs.id ?? 'skill').replace(/^\/+/, '')
}

/**
 * Map mention `path` → presentation. Each entry returns the
 * chip presentation payload. Paths not present here render as inline
 * file-like mentions.
 */
const MENTION_PRESENTATION_BY_PATH: Record<string, (attrs: MentionAttrs) => MentionPresentation> = {
  [BROWSER_SHELL_MENTION_PATHS.skill]: (attrs) => ({
    icon: <Cuboid className="size-3.5" />,
    className: skillClassName,
    text: truncatedText(skillLabel(attrs)),
    removable: false,
  }),
  [BROWSER_SHELL_MENTION_PATHS.browserTab]: (attrs) => {
    const label = attrs.label ?? attrs.url ?? 'Tab'
    return {
      icon: (
        <BrowserShellTabFavicon
          favicon={attrs.favicon || undefined}
          imageClassName="size-4 rounded-sm"
          fallbackClassName="size-4 text-blue-500"
        />
      ),
      className: browserTabClassName,
      text: truncatedText(label, { shimmer: true }),
      removable: true,
    }
  },
  [BROWSER_SHELL_MENTION_PATHS.tabGroup]: (attrs) => ({
    icon: <Layers className="size-3.5" />,
    className: groupedMentionClassName,
    text: truncatedText(attrs.label ?? 'Tab group'),
    removable: true,
  }),
  [BROWSER_SHELL_MENTION_PATHS.allTabs]: (attrs) => ({
    icon: <LayoutGrid className="size-3.5" />,
    className: groupedMentionClassName,
    text: truncatedText(attrs.label ?? 'All open tabs'),
    removable: true,
  }),
}

function BrowserShellMentionChip({
  deleteNode,
  node,
  presentation,
}: {
  deleteNode: ReactNodeViewProps['deleteNode']
  node: ReactNodeViewProps['node']
  presentation: MentionPresentation
}) {
  const attrs = node.attrs as MentionAttrs
  const handleDelete = (event: React.MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    deleteNode()
  }

  return (
    <NodeViewWrapper
      as="span"
      className={`${presentation.className ?? mutedClassName} group cursor-pointer transition-colors duration-100`}
    >
      {presentation.icon || presentation.removable ? (
        <button
          type="button"
          onClick={presentation.removable ? handleDelete : undefined}
          className="relative flex h-3.5 w-3.5 shrink-0 cursor-pointer items-center justify-center text-current"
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
              className={`absolute inset-0 m-auto h-3.5 w-3.5 text-neutral-900 transition-opacity duration-100 dark:text-neutral-100 ${
                presentation.icon ? 'opacity-0 group-hover:opacity-100' : ''
              }`}
            />
          ) : null}
        </button>
      ) : null}
      <span className="browser-shell-mention-label min-w-0">
        {presentation.text ?? attrs.label ?? attrs.id}
      </span>
    </NodeViewWrapper>
  )
}

export const BrowserShellMentionNode: React.FC<ReactNodeViewProps> = (props) => {
  const attrs = props.node.attrs as MentionAttrs

  const presentationFn = attrs.path ? MENTION_PRESENTATION_BY_PATH[attrs.path] : undefined
  if (!presentationFn) {
    const label = attrs.label ?? attrs.path ?? attrs.id ?? 'file'
    return (
      <BrowserShellMentionChip
        deleteNode={props.deleteNode}
        node={props.node}
        presentation={{
          icon: <BrowserShellFileIcon path={attrs.path ?? attrs.id ?? label} />,
          className: fileMentionClassName,
          text: truncatedText(label, { shimmer: true }),
          removable: true,
        }}
      />
    )
  }

  return (
    <BrowserShellMentionChip
      deleteNode={props.deleteNode}
      node={props.node}
      presentation={presentationFn(attrs)}
    />
  )
}
