export function titleCaseWords(value) {
    return value
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/[-_]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\b\w/g, (char) => char.toUpperCase());
}
export function getMcpDisplayName(displayName) {
    const rawName = displayName.includes(':')
        ? displayName.split(':').at(-1)
        : displayName;
    const cleaned = titleCaseWords(rawName || displayName || 'MCP');
    return cleaned || 'MCP';
}
