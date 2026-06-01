import { useCallback, useEffect, useRef, useState } from 'react'

interface UseDraggableNumberOptions {
  value: number
  min?: number
  max?: number
  sensitivity?: number
  onChange?: (value: number) => void
  onCommit?: (value: number) => void
}

interface UseDraggableNumberReturn {
  isDragging: boolean
  handleMouseDown: (event: React.MouseEvent) => void
}

export function useDraggableNumber({
  value,
  min = 0,
  max = 100,
  sensitivity = 1,
  onChange,
  onCommit,
}: UseDraggableNumberOptions): UseDraggableNumberReturn {
  const [isDragging, setIsDragging] = useState(false)
  const dragStartRef = useRef<{ x: number; startValue: number } | null>(null)
  const lastValueRef = useRef<number | null>(null)

  const handleMouseDown = useCallback((event: React.MouseEvent) => {
    event.preventDefault()
    setIsDragging(true)
    dragStartRef.current = { x: event.clientX, startValue: value }
  }, [value])

  useEffect(() => {
    if (!isDragging) return

    const handleMouseMove = (event: MouseEvent) => {
      if (!dragStartRef.current) return
      const deltaX = event.clientX - dragStartRef.current.x
      const newValue = Math.max(min, Math.min(max, dragStartRef.current.startValue + deltaX * sensitivity))
      const roundedValue = Math.round(newValue)
      onChange?.(roundedValue)
      lastValueRef.current = roundedValue
    }

    const handleMouseUp = () => {
      setIsDragging(false)
      if (lastValueRef.current !== null) {
        onCommit?.(lastValueRef.current)
      }
      dragStartRef.current = null
      lastValueRef.current = null
    }

    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)
    return () => {
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
    }
  }, [isDragging, min, max, sensitivity, onChange, onCommit])

  return { isDragging, handleMouseDown }
}
