import { classifyNavigationInput } from '../../../../shared/navigation/intent.ts'

export function isDirectNavigationInput(value: string): boolean {
  return classifyNavigationInput(value).direct
}

export function buildNavigationUrl(value: string): string {
  return classifyNavigationInput(value).url
}
