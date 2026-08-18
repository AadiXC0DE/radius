import { getSetiIconData } from '@inspector/chat-ui/agent-items/seti-file-icon'

export function BrowserShellFileIcon({
  path,
  className = 'size-3.5',
}: {
  path: string
  className?: string
}) {
  const { component: Icon, colorClass } = getSetiIconData(path)
  return <Icon className={`${className} ${colorClass}`} />
}
