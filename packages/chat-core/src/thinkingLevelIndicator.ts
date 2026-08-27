export type ThinkingLevelIndicatorOption = {
  id: string
  disabled?: boolean
}

export type ThinkingLevelIndicatorState = {
  filledBars: number
  totalBars: number
}

export function isThinkingOffValue(value: string): boolean {
  const normalizedValue = value.trim().toLowerCase()
  return normalizedValue === 'off' || normalizedValue === 'minimal'
}

export function thinkingLevelIndicatorState(
  value: string,
  options: ReadonlyArray<ThinkingLevelIndicatorOption>,
): ThinkingLevelIndicatorState {
  const thinkingOptions = options.filter(
    (option) => !option.disabled && !isThinkingOffValue(option.id),
  )
  const totalBars = Math.max(1, thinkingOptions.length)

  if (isThinkingOffValue(value)) {
    return { filledBars: 0, totalBars }
  }

  const normalizedValue = value.trim().toLowerCase()
  const optionIndex = thinkingOptions.findIndex(
    (option) => option.id.trim().toLowerCase() === normalizedValue,
  )
  return {
    filledBars: optionIndex >= 0 ? optionIndex + 1 : 1,
    totalBars,
  }
}

const thinkingLevelIndicator = {
  isThinkingOffValue,
  thinkingLevelIndicatorState,
}

export default thinkingLevelIndicator
