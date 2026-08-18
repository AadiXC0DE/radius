export type FileNameExtensionParts = {
  stem: string
  extension: string
}

export function splitFileNameForExtensionTruncation(name: string): FileNameExtensionParts | null {
  const dotIndex = name.lastIndexOf('.')
  if (dotIndex <= 0 || dotIndex === name.length - 1) return null

  return {
    stem: name.slice(0, dotIndex + 1),
    extension: name.slice(dotIndex + 1),
  }
}
