import { delimiter } from 'node:path'

export function prependExecutableDirectory(directory: string, currentPath = ''): string {
  const entries = currentPath.split(delimiter).filter(Boolean)
  return [directory, ...entries.filter((entry) => entry !== directory)].join(delimiter)
}
