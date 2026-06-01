import * as React from 'react'

import { cn } from './cn'

export function ToolbarGroup({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'inline-flex items-center gap-1 rounded-lg border border-border/60 bg-card p-1',
        className
      )}
      {...props}
    />
  )
}
