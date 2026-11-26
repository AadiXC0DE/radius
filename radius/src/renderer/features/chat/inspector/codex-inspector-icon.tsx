import * as React from 'react'
import icons from '@shared/chat/codex-icons/icons.json'

type SvgNode = { tag: string; children?: SvgNode | SvgNode[]; [key: string]: unknown }
export type CodexInspectorIconName = keyof typeof icons
function renderNode(node: SvgNode, key?: number): React.ReactNode {
  const { tag, children, ...props } = node
  return React.createElement(tag, { ...props, key },
    children ? (Array.isArray(children) ? children : [children]).map(renderNode) : undefined)
}
/** Exact paths extracted from the installed Codex app; see the asset provenance. */
export function CodexInspectorIcon({ name, size = 16 }: { name: CodexInspectorIconName; size?: number }) {
  const { tag: _tag, children, ...props } = icons[name] as SvgNode
  return <svg {...props as React.SVGProps<SVGSVGElement>} width={size} height={size} aria-hidden="true" focusable="false">
    {children ? (Array.isArray(children) ? children : [children]).map(renderNode) : null}
  </svg>
}
