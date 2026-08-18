export function truncateProfileSwitcherLabel(label: string, maxLength: number): string {
  if (maxLength <= 0) return ''
  if (label.length <= maxLength) return label
  if (maxLength <= 3) return '.'.repeat(maxLength)

  return `${label.slice(0, maxLength - 3).trimEnd()}...`
}
