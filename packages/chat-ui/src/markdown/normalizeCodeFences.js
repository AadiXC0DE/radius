export function normalizeCodeFences(text) {
    if (!text)
        return text;
    let normalized = text.replace(/```\n(\d+:\d+:[^\n`]+)\n/g, (_match, ref) => {
        return '```' + encodeCodeReferenceSpaces(ref) + '\n';
    });
    normalized = normalized.replace(/```(\d+:\d+:[^\n`]+)/g, (_match, ref) => {
        return '```' + encodeCodeReferenceSpaces(ref);
    });
    normalized = normalized.replace(/([^\n])(```(?:\d+:\d+:[^\n`]+|[a-zA-Z]*))/g, '$1\n$2');
    normalized = normalized.replace(/(\n```)([A-Z])/g, '$1\n$2');
    normalized = normalized.replace(/(```\n?)([A-Z][a-zA-Z]*\s)/g, (_match, fence, capturedText) => {
        if (fence.endsWith('\n'))
            return fence + '\n' + capturedText;
        return fence + '\n' + capturedText;
    });
    normalized = normalized.replace(/(```)\n([-*#]|\d+\.)/g, '$1\n\n$2');
    return normalized;
}
function encodeCodeReferenceSpaces(infoString) {
    const match = infoString.match(/^(\d+:\d+:)(.+)$/);
    if (!match)
        return infoString;
    return match[1] + match[2].replace(/ /g, '%20');
}
