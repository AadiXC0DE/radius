type PiPromptPart = {
  type: string
  text?: string
}

export type PiPromptRequest = {
  system: string
  parts: ReadonlyArray<PiPromptPart>
}

function textPromptFromParts(parts: ReadonlyArray<PiPromptPart>): string {
  return parts
    .filter(
      (part): part is { type: 'text'; text: string } =>
        part.type === 'text' && typeof part.text === 'string',
    )
    .map((part) => part.text)
    .join('\n\n')
}

export function buildPiPrompt(preparedRequest: PiPromptRequest, contextHint?: string): string {
  const userPrompt = textPromptFromParts(preparedRequest.parts)
  const parts = [
    preparedRequest.system,
    contextHint,
    userPrompt ? `[User Request]\n${userPrompt}` : undefined,
  ].filter((part): part is string => Boolean(part?.trim()))
  return parts.join('\n\n')
}
