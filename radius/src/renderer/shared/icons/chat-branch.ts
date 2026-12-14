import { createLucideIcon } from 'lucide-react'

export const ChatBranch = createLucideIcon('chat-branch', [
  ['path', { d: 'M6 6.75v10.5M6 17.25c0-7.5 12-2.25 12-10.5', key: 'fork' }],
  ['circle', { cx: 6, cy: 4.5, r: 2.25, key: 'left-tip' }],
  ['circle', { cx: 6, cy: 19.5, r: 2.25, key: 'base' }],
  ['circle', { cx: 18, cy: 4.5, r: 2.25, key: 'right-tip' }],
])
