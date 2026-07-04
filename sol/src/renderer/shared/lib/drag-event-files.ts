import type React from 'react'

export function dragEventContainsFiles(dataTransfer: DataTransfer | null): boolean {
  if (!dataTransfer) return false
  if (Array.from(dataTransfer.types).includes('Files')) return true
  if (Array.from(dataTransfer.items).some((item) => item.kind === 'file')) return true
  return dataTransfer.files.length > 0
}

export function isDragEventInsideCurrentTarget(event: React.DragEvent<HTMLElement>): boolean {
  const rect = event.currentTarget.getBoundingClientRect()
  return (
    event.clientX >= rect.left
    && event.clientX <= rect.right
    && event.clientY >= rect.top
    && event.clientY <= rect.bottom
  )
}
