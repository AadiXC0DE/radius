import * as React from 'react'
import * as AvatarPrimitive from '@radix-ui/react-avatar'

import { cn } from './cn'

function initialsFromName(name?: string) {
  const parts = (name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
  return parts.map((part) => part[0]?.toUpperCase() ?? '').join('') || '?'
}

export interface AvatarProps extends React.ComponentProps<typeof AvatarPrimitive.Root> {
  name?: string
  src?: string
  alt?: string
}

export function Avatar({ className, name, src, alt, ...props }: AvatarProps) {
  return (
    <AvatarPrimitive.Root
      className={cn('relative inline-flex size-8 shrink-0 overflow-hidden rounded-full bg-muted', className)}
      {...props}
    >
      {src ? <AvatarPrimitive.Image className="size-full object-cover" src={src} alt={alt ?? name ?? 'Avatar'} /> : null}
      <AvatarPrimitive.Fallback className="flex size-full items-center justify-center text-xs font-medium text-muted-foreground">
        {initialsFromName(name)}
      </AvatarPrimitive.Fallback>
    </AvatarPrimitive.Root>
  )
}
