import { Columns2 } from 'lucide-react'

type SplitTabIconProps = {
  className?: string
  size?: number
}

export function SplitTabIcon({ className, size = 14 }: SplitTabIconProps) {
  return (
    <Columns2
      aria-hidden="true"
      className={className}
      size={size}
      strokeWidth={1.8}
    />
  )
}
